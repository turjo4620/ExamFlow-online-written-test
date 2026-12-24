from collections import defaultdict
from typing import Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.dependencies import require_roles
from app.database.session import get_db
from app.models.models import (
    Exam,
    PracticeAttempt,
    Submission,
    SubmissionStatus,
    User,
    UserRole,
)
from app.schemas.mcq import McqQuestionStudentOut, McqReviewItem, McqSubmitRequest
from app.schemas.practice import (
    PracticeAttemptOut,
    PracticeExamItem,
    PracticeMcqSubmitResultOut,
    PracticeStudentExamSummary,
    PracticeTeacherAnalyticsOut,
    PracticeWrittenCompleteRequest,
)
from app.services.grading_service import compute_score_summary
from app.utils.helpers import utc_now

router = APIRouter(tags=["Practice Exams & Analytics"])

StudentOnly = Depends(require_roles(UserRole.STUDENT))
TeacherOrAdmin = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN))


def _get_finalized_submission(db: Session, student_id: int, exam_id: int) -> Submission:
    """Verify student already completed the official live exam before allowing practice retakes."""
    sub = (
        db.query(Submission)
        .options(joinedload(Submission.result))
        .filter(
            Submission.student_id == student_id,
            Submission.exam_id == exam_id,
            Submission.status == SubmissionStatus.PUBLISHED,
        )
        .first()
    )
    if not sub or not (sub.result and sub.result.is_published):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Practice mode unlocks once your teacher publishes your official exam result.",
        )
    return sub


@router.get("/student/practice/exams", response_model=List[PracticeExamItem])
def list_student_practice_exams(
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """List all exams the student has finalized — automatically available for unlimited practice."""
    subs = (
        db.query(Submission)
        .options(
            joinedload(Submission.exam).joinedload(Exam.question_paper),
            joinedload(Submission.exam).joinedload(Exam.solution_paper),
            joinedload(Submission.exam).selectinload(Exam.questions),
            joinedload(Submission.exam).selectinload(Exam.mcq_questions),
            joinedload(Submission.result),
        )
        .filter(
            Submission.student_id == student.id,
            Submission.status == SubmissionStatus.PUBLISHED,
        )
        .order_by(Submission.submitted_at.desc().nullslast(), Submission.id.desc())
        .all()
    )

    attempts = (
        db.query(PracticeAttempt)
        .filter(PracticeAttempt.student_id == student.id)
        .order_by(PracticeAttempt.submitted_at.asc(), PracticeAttempt.id.asc())
        .all()
    )
    by_exam: Dict[int, List[PracticeAttempt]] = defaultdict(list)
    for a in attempts:
        by_exam[a.exam_id].append(a)

    items: List[PracticeExamItem] = []
    for s in subs:
        if not (s.result and s.result.is_published):
            continue
        exam = s.exam
        p_list = by_exam.get(exam.id, [])
        best = max(p_list, key=lambda x: (x.total_obtained_marks, x.id)) if p_list else None
        latest = p_list[-1] if p_list else None
        res = s.result
        q_count = len(exam.mcq_questions) if exam.exam_type == "mcq" else len(exam.questions)

        items.append(
            PracticeExamItem(
                exam_id=exam.id,
                exam_title=exam.title,
                subject=exam.subject,
                exam_type=exam.exam_type or "written",
                total_marks=exam.total_marks,
                question_count=q_count,
                has_question_paper=exam.question_paper is not None,
                has_solution_paper=exam.solution_paper is not None,
                official_submitted_at=s.submitted_at,
                official_obtained_marks=res.total_obtained_marks if res and res.is_published else None,
                official_percentage=res.percentage if res and res.is_published else None,
                official_grade=res.grade if res and res.is_published else None,
                practice_attempt_count=len(p_list),
                best_practice_marks=best.total_obtained_marks if best else None,
                best_practice_percentage=best.percentage if best else None,
                latest_practice_marks=latest.total_obtained_marks if latest else None,
                latest_practice_at=latest.submitted_at if latest else None,
            )
        )
    return items


@router.get("/student/practice/exams/{exam_id}/mcq/questions", response_model=List[McqQuestionStudentOut])
def get_practice_mcq_questions(
    exam_id: int,
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """Fetch MCQ questions (without answers) for a new practice attempt."""
    _get_finalized_submission(db, student.id, exam_id)
    exam = (
        db.query(Exam)
        .options(selectinload(Exam.mcq_questions))
        .filter(Exam.id == exam_id)
        .first()
    )
    if not exam or exam.exam_type != "mcq":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCQ exam not found.")
    return [McqQuestionStudentOut.model_validate(q) for q in exam.mcq_questions]


@router.post("/student/practice/exams/{exam_id}/mcq/submit", response_model=PracticeMcqSubmitResultOut)
def submit_practice_mcq_attempt(
    exam_id: int,
    payload: McqSubmitRequest,
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """Grade & store an unlimited MCQ practice attempt without affecting official exam marks."""
    _get_finalized_submission(db, student.id, exam_id)
    exam = (
        db.query(Exam)
        .options(
            selectinload(Exam.mcq_questions),
            joinedload(Exam.solution_paper),
        )
        .filter(Exam.id == exam_id)
        .first()
    )
    if not exam or exam.exam_type != "mcq" or not exam.mcq_questions:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCQ questions not found.")

    prev_count = (
        db.query(PracticeAttempt)
        .filter(PracticeAttempt.student_id == student.id, PracticeAttempt.exam_id == exam.id)
        .count()
    )
    ans_map = {
        a.mcq_question_id: (a.selected_option.upper() if a.selected_option else None)
        for a in payload.answers
    }

    raw_score = 0.0
    correct_cnt = 0
    wrong_cnt = 0
    unanswered_cnt = 0
    max_marks = round(sum(q.marks for q in exam.mcq_questions), 2) or exam.total_marks
    review: List[McqReviewItem] = []

    for q in sorted(exam.mcq_questions, key=lambda x: x.question_number):
        sel = ans_map.get(q.id)
        if sel is None:
            is_corr = False
            awarded = 0.0
            unanswered_cnt += 1
        elif sel == q.correct_option.upper():
            is_corr = True
            awarded = round(float(q.marks), 2)
            correct_cnt += 1
        else:
            is_corr = False
            awarded = round(-float(q.negative_marks), 2)
            wrong_cnt += 1
        raw_score += awarded
        review.append(
            McqReviewItem(
                mcq_question_id=q.id,
                question_number=q.question_number,
                question_text=q.question_text,
                option_a=q.option_a,
                option_b=q.option_b,
                option_c=q.option_c,
                option_d=q.option_d,
                selected_option=sel,
                correct_option=q.correct_option,
                is_correct=is_corr,
                marks=q.marks,
                negative_marks=q.negative_marks,
                marks_awarded=awarded,
                explanation=q.explanation,
            )
        )

    final_score = max(0.0, round(raw_score, 2))
    total_obt, pct, grade = compute_score_summary(final_score, max_marks)
    now = utc_now()

    attempt = PracticeAttempt(
        exam_id=exam.id,
        student_id=student.id,
        attempt_number=prev_count + 1,
        exam_type="mcq",
        total_questions=len(exam.mcq_questions),
        correct_count=correct_cnt,
        wrong_count=wrong_cnt,
        unanswered_count=unanswered_cnt,
        total_obtained_marks=total_obt,
        total_max_marks=max_marks,
        percentage=pct,
        grade=grade,
        submitted_at=now,
    )
    db.add(attempt)
    db.commit()
    db.refresh(attempt)

    return PracticeMcqSubmitResultOut(
        attempt_id=attempt.id,
        attempt_number=attempt.attempt_number,
        exam_id=exam.id,
        exam_title=exam.title,
        total_questions=attempt.total_questions,
        correct_count=correct_cnt,
        wrong_count=wrong_cnt,
        unanswered_count=unanswered_cnt,
        total_obtained_marks=total_obt,
        total_max_marks=max_marks,
        percentage=pct,
        grade=grade,
        submitted_at=now,
        has_solution_paper=exam.solution_paper is not None,
        review=review,
    )


@router.post("/student/practice/exams/{exam_id}/written/complete", response_model=PracticeAttemptOut)
def log_written_practice_attempt(
    exam_id: int,
    payload: PracticeWrittenCompleteRequest,
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """Record a written exam practice attempt (with optional self-checked marks)."""
    _get_finalized_submission(db, student.id, exam_id)
    exam = db.query(Exam).options(selectinload(Exam.questions)).filter(Exam.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Examination not found.")

    if payload.self_marks is not None and payload.self_marks > exam.total_marks + 1e-6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Self-assessed marks cannot exceed exam total marks ({exam.total_marks:g}).",
        )

    prev_count = (
        db.query(PracticeAttempt)
        .filter(PracticeAttempt.student_id == student.id, PracticeAttempt.exam_id == exam.id)
        .count()
    )
    obt = float(payload.self_marks) if payload.self_marks is not None else 0.0
    total_obt, pct, grade = compute_score_summary(obt, exam.total_marks)
    now = utc_now()

    attempt = PracticeAttempt(
        exam_id=exam.id,
        student_id=student.id,
        attempt_number=prev_count + 1,
        exam_type=exam.exam_type or "written",
        total_questions=len(exam.questions),
        total_obtained_marks=total_obt,
        total_max_marks=exam.total_marks,
        percentage=pct,
        grade=grade if payload.self_marks is not None else "—",
        notes=payload.notes.strip() if payload.notes else None,
        submitted_at=now,
    )
    db.add(attempt)
    db.commit()
    db.refresh(attempt)

    return PracticeAttemptOut(
        id=attempt.id,
        exam_id=exam.id,
        exam_title=exam.title,
        subject=exam.subject,
        exam_type=attempt.exam_type,
        student_id=student.id,
        student_name=student.full_name,
        student_id_number=student.student_profile.student_id_number if student.student_profile else None,
        attempt_number=attempt.attempt_number,
        total_questions=attempt.total_questions,
        correct_count=0,
        wrong_count=0,
        unanswered_count=0,
        total_obtained_marks=attempt.total_obtained_marks,
        total_max_marks=attempt.total_max_marks,
        percentage=attempt.percentage,
        grade=attempt.grade,
        notes=attempt.notes,
        submitted_at=attempt.submitted_at,
    )


@router.get("/student/practice/attempts", response_model=List[PracticeAttemptOut])
def list_student_practice_attempts(
    exam_id: Optional[int] = Query(None),
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    q = (
        db.query(PracticeAttempt)
        .options(
            joinedload(PracticeAttempt.exam),
            joinedload(PracticeAttempt.student).joinedload(User.student_profile),
        )
        .filter(PracticeAttempt.student_id == student.id)
    )
    if exam_id is not None:
        q = q.filter(PracticeAttempt.exam_id == exam_id)
    rows = q.order_by(PracticeAttempt.submitted_at.desc(), PracticeAttempt.id.desc()).all()
    return [
        PracticeAttemptOut(
            id=a.id,
            exam_id=a.exam_id,
            exam_title=a.exam.title,
            subject=a.exam.subject,
            exam_type=a.exam_type,
            student_id=a.student_id,
            student_name=a.student.full_name if a.student else "Student",
            student_id_number=a.student.student_profile.student_id_number
            if a.student and a.student.student_profile
            else None,
            attempt_number=a.attempt_number,
            total_questions=a.total_questions,
            correct_count=a.correct_count,
            wrong_count=a.wrong_count,
            unanswered_count=a.unanswered_count,
            total_obtained_marks=a.total_obtained_marks,
            total_max_marks=a.total_max_marks,
            percentage=a.percentage,
            grade=a.grade,
            notes=a.notes,
            submitted_at=a.submitted_at,
        )
        for a in rows
    ]


@router.get("/teacher/practice/analytics", response_model=PracticeTeacherAnalyticsOut)
def get_teacher_practice_analytics(
    exam_id: Optional[int] = Query(None),
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    """Full practice analytics for teachers: which student practiced what, how many times, and every score."""
    q = (
        db.query(PracticeAttempt)
        .join(Exam, PracticeAttempt.exam_id == Exam.id)
        .options(
            joinedload(PracticeAttempt.exam),
            joinedload(PracticeAttempt.student).joinedload(User.student_profile),
        )
    )
    if teacher.role == UserRole.TEACHER:
        q = q.filter(Exam.teacher_id == teacher.id)
    if exam_id is not None:
        q = q.filter(PracticeAttempt.exam_id == exam_id)

    rows = q.order_by(PracticeAttempt.submitted_at.desc(), PracticeAttempt.id.desc()).all()

    # Load official marks for comparison
    official_subs = (
        db.query(Submission)
        .options(joinedload(Submission.result))
        .filter(Submission.status != SubmissionStatus.IN_PROGRESS)
        .all()
    )
    official_map: Dict[Tuple[int, int], Optional[float]] = {
        (s.student_id, s.exam_id): (s.result.total_obtained_marks if s.result else None)
        for s in official_subs
    }

    grouped: Dict[Tuple[int, int], List[PracticeAttempt]] = defaultdict(list)
    attempt_outs: List[PracticeAttemptOut] = []
    for a in rows:
        grouped[(a.student_id, a.exam_id)].append(a)
        attempt_outs.append(
            PracticeAttemptOut(
                id=a.id,
                exam_id=a.exam_id,
                exam_title=a.exam.title,
                subject=a.exam.subject,
                exam_type=a.exam_type,
                student_id=a.student_id,
                student_name=a.student.full_name if a.student else "Student",
                student_id_number=a.student.student_profile.student_id_number
                if a.student and a.student.student_profile
                else None,
                attempt_number=a.attempt_number,
                total_questions=a.total_questions,
                correct_count=a.correct_count,
                wrong_count=a.wrong_count,
                unanswered_count=a.unanswered_count,
                total_obtained_marks=a.total_obtained_marks,
                total_max_marks=a.total_max_marks,
                percentage=a.percentage,
                grade=a.grade,
                notes=a.notes,
                submitted_at=a.submitted_at,
            )
        )

    summaries: List[PracticeStudentExamSummary] = []
    for (sid, eid), glist in grouped.items():
        latest = glist[0]  # ordered desc
        best = max(glist, key=lambda x: (x.total_obtained_marks, x.id))
        avg_marks = round(sum(x.total_obtained_marks for x in glist) / len(glist), 2)
        summaries.append(
            PracticeStudentExamSummary(
                student_id=sid,
                student_name=latest.student.full_name if latest.student else "Student",
                student_id_number=latest.student.student_profile.student_id_number
                if latest.student and latest.student.student_profile
                else None,
                exam_id=eid,
                exam_title=latest.exam.title,
                subject=latest.exam.subject,
                exam_type=latest.exam_type,
                total_max_marks=latest.total_max_marks,
                official_marks=official_map.get((sid, eid)),
                attempt_count=len(glist),
                best_marks=best.total_obtained_marks,
                latest_marks=latest.total_obtained_marks,
                average_marks=avg_marks,
                best_percentage=best.percentage,
                latest_attempt_at=latest.submitted_at,
            )
        )
    summaries.sort(key=lambda x: x.latest_attempt_at, reverse=True)

    avg_pct = (
        round(sum(a.percentage for a in rows) / len(rows), 2) if rows else 0.0
    )
    return PracticeTeacherAnalyticsOut(
        total_practice_attempts=len(rows),
        unique_students_practicing=len({a.student_id for a in rows}),
        unique_exams_practiced=len({a.exam_id for a in rows}),
        average_practice_percentage=avg_pct,
        summaries=summaries,
        attempts=attempt_outs,
    )
