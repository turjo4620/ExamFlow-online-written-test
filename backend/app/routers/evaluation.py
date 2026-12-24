from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.dependencies import require_roles
from app.database.session import get_db
from app.models.models import (
    Annotation,
    AnswerImage,
    Exam,
    ExamQuestion,
    NotificationType,
    QuestionEvaluation,
    Result,
    Submission,
    SubmissionStatus,
    User,
    UserRole,
)
from app.schemas.evaluation import (
    AnnotationOut,
    AnnotationSaveRequest,
    EvaluationSaveRequest,
    EvaluationWorkspaceOut,
    PublishResultRequest,
    QuestionEvaluationOut,
)
from app.schemas.exam import ExamQuestionOut
from app.schemas.submission import AnswerImageOut, SubmissionOut
from app.services.audit_service import log_activity
from app.services.grading_service import compute_score_summary
from app.services.notification_service import create_notification
from app.utils.helpers import utc_now

router = APIRouter(tags=["Digital Evaluation"])

TeacherOrAdmin = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN))


def _load_submission_for_eval(db: Session, submission_id: int, teacher: User) -> Submission:
    sub = (
        db.query(Submission)
        .options(
            joinedload(Submission.exam).selectinload(Exam.questions),
            joinedload(Submission.exam).selectinload(Exam.mcq_questions),
            joinedload(Submission.student).joinedload(User.student_profile),
            selectinload(Submission.images),
            selectinload(Submission.mcq_responses),
            selectinload(Submission.question_evaluations).joinedload(QuestionEvaluation.exam_question),
            selectinload(Submission.annotations),
            joinedload(Submission.result),
        )
        .filter(Submission.id == submission_id)
        .first()
    )
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")
    if teacher.role == UserRole.TEACHER and sub.exam.teacher_id != teacher.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to evaluate this examination.",
        )
    if sub.status == SubmissionStatus.IN_PROGRESS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Student has not finalized this submission yet.",
        )
    return sub


def _build_workspace_out(sub: Submission) -> EvaluationWorkspaceOut:
    exam = sub.exam
    q_evals = []
    obtained = 0.0
    for qe in sorted([x for x in sub.question_evaluations if x.exam_question is not None], key=lambda x: x.exam_question.question_number):
        obtained += qe.awarded_marks
        q_evals.append(
            QuestionEvaluationOut(
                id=qe.id,
                exam_question_id=qe.exam_question_id,
                question_number=qe.exam_question.question_number,
                label=qe.exam_question.label,
                max_marks=qe.exam_question.max_marks,
                awarded_marks=qe.awarded_marks,
                comment=qe.comment,
            )
        )

    res = sub.result
    if (exam.exam_type or "written") == "mcq":
        if res is not None:
            total_obt = res.total_obtained_marks
            max_marks_ws = res.total_max_marks
            pct = res.percentage
            grade = res.grade or "F"
        else:
            raw_mcq = sum(r.marks_awarded for r in sub.mcq_responses)
            max_marks_ws = round(sum(q.marks for q in exam.mcq_questions), 2) or exam.total_marks
            total_obt, pct, grade = compute_score_summary(max(0.0, round(raw_mcq, 2)), max_marks_ws)
    else:
        max_marks_ws = exam.total_marks
        total_obt, pct, grade = compute_score_summary(obtained, max_marks_ws)

    return EvaluationWorkspaceOut(
        submission_id=sub.id,
        exam_id=exam.id,
        exam_title=exam.title,
        exam_subject=exam.subject,
        exam_type=exam.exam_type or "written",
        exam_total_marks=exam.total_marks,
        student_id=sub.student_id,
        student_name=sub.student.full_name if sub.student else "Unknown",
        student_id_number=sub.student.student_profile.student_id_number
        if sub.student and sub.student.student_profile
        else None,
        student_phone=sub.student.student_profile.phone
        if sub.student and sub.student.student_profile
        else None,
        result_id=res.id if res else None,
        status=sub.status,
        submitted_at=sub.submitted_at,
        images=[AnswerImageOut.model_validate(i) for i in sub.images],
        questions=[ExamQuestionOut.model_validate(q) for q in exam.questions],
        question_evaluations=q_evals,
        annotations=[AnnotationOut.model_validate(a) for a in sub.annotations],
        total_obtained_marks=total_obt,
        total_max_marks=max_marks_ws,
        percentage=pct,
        grade=res.grade if res and res.grade else grade,
        overall_comments=res.overall_comments if res else None,
        strengths=res.strengths if res else None,
        areas_for_improvement=res.areas_for_improvement if res else None,
        suggestions=res.suggestions if res else None,
        private_notes=res.private_notes if res else None,
        show_annotated_sheets=res.show_annotated_sheets if res else True,
        is_published=res.is_published if res else False,
        published_at=res.published_at if res else None,
    )


@router.get("/teacher/submissions", response_model=List[SubmissionOut])
def list_teacher_submissions(
    exam_id: Optional[int] = Query(None),
    status_filter: Optional[SubmissionStatus] = Query(None, alias="status"),
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    query = (
        db.query(Submission)
        .join(Exam, Submission.exam_id == Exam.id)
        .options(
            joinedload(Submission.exam),
            joinedload(Submission.student).joinedload(User.student_profile),
            selectinload(Submission.images),
            joinedload(Submission.result),
        )
        .filter(Submission.status != SubmissionStatus.IN_PROGRESS)
    )
    if teacher.role == UserRole.TEACHER:
        query = query.filter(Exam.teacher_id == teacher.id)
    if exam_id is not None:
        query = query.filter(Submission.exam_id == exam_id)
    if status_filter is not None:
        query = query.filter(Submission.status == status_filter)

    subs = query.order_by(Submission.submitted_at.desc()).all()
    return [
        SubmissionOut(
            id=s.id,
            exam_id=s.exam_id,
            exam_title=s.exam.title,
            exam_subject=s.exam.subject,
            exam_total_marks=s.exam.total_marks,
            student_id=s.student_id,
            student_name=s.student.full_name,
            student_email=s.student.email,
            student_id_number=s.student.student_profile.student_id_number
            if s.student.student_profile
            else None,
            status=s.status,
            started_at=s.started_at,
            submitted_at=s.submitted_at,
            reopened_until=s.reopened_until,
            image_count=len(s.images),
            images=[],
            obtained_marks=s.result.total_obtained_marks if s.result else None,
            percentage=s.result.percentage if s.result else None,
            grade=s.result.grade if s.result else None,
            is_published=s.result.is_published if s.result else False,
            result_id=s.result.id if s.result else None,
        )
        for s in subs
    ]


@router.get("/submissions/{submission_id}/evaluation", response_model=EvaluationWorkspaceOut)
def get_evaluation_workspace(
    submission_id: int,
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    sub = _load_submission_for_eval(db, submission_id, teacher)
    return _build_workspace_out(sub)


@router.put("/submissions/{submission_id}/evaluation", response_model=EvaluationWorkspaceOut)
def save_evaluation(
    submission_id: int,
    payload: EvaluationSaveRequest,
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    """Save question-wise marks, comments, and overall feedback (draft or evaluated)."""
    sub = _load_submission_for_eval(db, submission_id, teacher)
    exam = sub.exam

    questions_map = {q.id: q for q in exam.questions}
    existing_evals = {qe.exam_question_id: qe for qe in sub.question_evaluations}

    for item in payload.question_marks:
        q = questions_map.get(item.exam_question_id)
        if not q:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Question ID {item.exam_question_id} does not belong to this examination.",
            )
        if item.awarded_marks > q.max_marks + 1e-6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Awarded marks ({item.awarded_marks:g}) for '{q.label}' cannot exceed maximum marks ({q.max_marks:g}).",
            )
        if item.exam_question_id in existing_evals:
            qe = existing_evals[item.exam_question_id]
            qe.awarded_marks = item.awarded_marks
            qe.comment = item.comment.strip() if item.comment else None
            qe.evaluated_by_id = teacher.id
        else:
            qe = QuestionEvaluation(
                submission_id=sub.id,
                exam_question_id=q.id,
                awarded_marks=item.awarded_marks,
                comment=item.comment.strip() if item.comment else None,
                evaluated_by_id=teacher.id,
            )
            db.add(qe)
            existing_evals[q.id] = qe

    total_awarded = sum(qe.awarded_marks for qe in existing_evals.values())
    if total_awarded > exam.total_marks + 1e-6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Total awarded marks ({total_awarded:g}) cannot exceed examination maximum marks ({exam.total_marks:g}).",
        )

    total_obt, pct, grade = compute_score_summary(total_awarded, exam.total_marks)

    res = sub.result
    if not res:
        res = Result(
            submission_id=sub.id,
            evaluated_by_id=teacher.id,
            total_obtained_marks=total_obt,
            total_max_marks=exam.total_marks,
            percentage=pct,
            grade=grade,
        )
        db.add(res)
    else:
        res.evaluated_by_id = teacher.id
        res.total_obtained_marks = total_obt
        res.total_max_marks = exam.total_marks
        res.percentage = pct
        res.grade = grade

    res.overall_comments = payload.overall_comments.strip() if payload.overall_comments else None
    res.strengths = payload.strengths.strip() if payload.strengths else None
    res.areas_for_improvement = (
        payload.areas_for_improvement.strip() if payload.areas_for_improvement else None
    )
    res.suggestions = payload.suggestions.strip() if payload.suggestions else None
    res.private_notes = payload.private_notes.strip() if payload.private_notes else None
    res.show_annotated_sheets = payload.show_annotated_sheets

    if not res.is_published:
        sub.status = (
            SubmissionStatus.EVALUATED if payload.mark_as_evaluated else SubmissionStatus.EVALUATING
        )

    if payload.mark_as_evaluated and not res.is_published:
        create_notification(
            db,
            user_id=sub.student_id,
            notif_type=NotificationType.EVALUATION_COMPLETED,
            title=f"Evaluation Completed: {exam.title}",
            message="Your answer sheet has been evaluated. Results will be visible once published.",
            link="/pages/student-dashboard.html",
        )

    log_activity(
        db,
        action="evaluation_saved",
        user_id=teacher.id,
        entity_type="submission",
        entity_id=sub.id,
        details=f"Saved evaluation ({total_obt:g}/{exam.total_marks:g}, status={sub.status.value}).",
    )
    db.commit()
    return _build_workspace_out(_load_submission_for_eval(db, submission_id, teacher))


@router.get("/submissions/{submission_id}/annotations", response_model=List[AnnotationOut])
def get_annotations(
    submission_id: int,
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    sub = _load_submission_for_eval(db, submission_id, teacher)
    return [AnnotationOut.model_validate(a) for a in sub.annotations]


@router.put("/submissions/{submission_id}/annotations", response_model=AnnotationOut)
def save_annotation(
    submission_id: int,
    payload: AnnotationSaveRequest,
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    """Persist non-destructive Canvas annotation JSON for a specific answer-sheet page."""
    sub = _load_submission_for_eval(db, submission_id, teacher)
    img = (
        db.query(AnswerImage)
        .filter(
            AnswerImage.id == payload.answer_image_id,
            AnswerImage.submission_id == sub.id,
        )
        .first()
    )
    if not img:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Answer image does not belong to this submission.",
        )

    ann = (
        db.query(Annotation)
        .filter(
            Annotation.submission_id == sub.id,
            Annotation.answer_image_id == img.id,
        )
        .first()
    )
    if ann:
        ann.canvas_data = payload.canvas_data
        ann.updated_by_id = teacher.id
        ann.updated_at = utc_now()
    else:
        ann = Annotation(
            submission_id=sub.id,
            answer_image_id=img.id,
            canvas_data=payload.canvas_data,
            updated_by_id=teacher.id,
        )
        db.add(ann)

    if sub.status == SubmissionStatus.SUBMITTED:
        sub.status = SubmissionStatus.EVALUATING

    db.commit()
    db.refresh(ann)
    return AnnotationOut.model_validate(ann)


@router.post("/submissions/{submission_id}/publish-result", response_model=EvaluationWorkspaceOut)
def publish_result(
    submission_id: int,
    payload: Optional[PublishResultRequest] = None,
    teacher: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    """Publish the evaluated result to the student inside a database transaction."""
    sub = _load_submission_for_eval(db, submission_id, teacher)
    exam = sub.exam

    if (exam.exam_type or "written") == "mcq":
        raw_mcq = sum(r.marks_awarded for r in sub.mcq_responses)
        max_marks = round(sum(q.marks for q in exam.mcq_questions), 2) or exam.total_marks
        total_obt, pct, grade = compute_score_summary(max(0.0, round(raw_mcq, 2)), max_marks)
    else:
        total_awarded = sum(qe.awarded_marks for qe in sub.question_evaluations)
        max_marks = exam.total_marks
        if total_awarded > max_marks + 1e-6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Total awarded marks exceed examination maximum marks.",
            )
        total_obt, pct, grade = compute_score_summary(total_awarded, max_marks)

    res = sub.result
    if not res:
        res = Result(
            submission_id=sub.id,
            evaluated_by_id=teacher.id,
            total_obtained_marks=total_obt,
            total_max_marks=max_marks,
            percentage=pct,
            grade=grade,
            show_annotated_sheets=(exam.exam_type or "written") != "mcq",
        )
        db.add(res)
    else:
        res.evaluated_by_id = teacher.id
        res.total_obtained_marks = total_obt
        res.total_max_marks = max_marks
        res.percentage = pct
        res.grade = grade

    if (exam.exam_type or "written") == "mcq":
        res.show_annotated_sheets = False
    elif payload and payload.show_annotated_sheets is not None:
        res.show_annotated_sheets = payload.show_annotated_sheets

    res.is_published = True
    res.published_at = utc_now()
    sub.status = SubmissionStatus.PUBLISHED
    db.flush()

    create_notification(
        db,
        user_id=sub.student_id,
        notif_type=NotificationType.RESULT_PUBLISHED,
        title=f"Result Published: {exam.title}",
        message=f"You scored {total_obt:g} / {max_marks:g} ({pct:g}%, Grade {grade}).",
        link=f"/pages/student-results.html?result_id={res.id}",
        user_email=sub.student.email if sub.student else None,
    )
    if res.overall_comments or res.strengths or res.suggestions:
        create_notification(
            db,
            user_id=sub.student_id,
            notif_type=NotificationType.TEACHER_FEEDBACK,
            title=f"Teacher Feedback Available: {exam.title}",
            message="Your examiner has added detailed feedback on your answer sheet.",
            link=f"/pages/student-results.html?result_id={res.id}",
        )

    log_activity(
        db,
        action="result_published",
        user_id=teacher.id,
        entity_type="result",
        entity_id=res.id,
        details=f"Published result for submission #{sub.id} ({total_obt:g}/{exam.total_marks:g}).",
    )
    db.commit()
    return _build_workspace_out(_load_submission_for_eval(db, submission_id, teacher))

