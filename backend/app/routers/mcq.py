import csv
import io
from typing import Dict, List, Optional, Union

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import Response
from openpyxl import Workbook, load_workbook
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import settings
from app.core.dependencies import get_current_user, require_roles
from app.database.session import get_db
from app.models.models import (
    Exam,
    ExamStatus,
    McqQuestion,
    McqResponse,
    NotificationType,
    Result,
    Submission,
    SubmissionStatus,
    User,
    UserRole,
)
from app.schemas.mcq import (
    McqQuestionStudentOut,
    McqQuestionTeacherOut,
    McqReviewItem,
    McqSubmitRequest,
    McqSubmitPendingOut,
    McqSubmitResultOut,
)
from app.services.audit_service import log_activity
from app.services.grading_service import compute_score_summary
from app.services.notification_service import create_notification
from app.utils.helpers import ensure_utc, utc_now

router = APIRouter(tags=["MCQ Examinations"])

TeacherOrAdmin = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN))
StudentOnly = Depends(require_roles(UserRole.STUDENT))

OPTION_ALIAS = {
    "A": "A", "1": "A", "ক": "A", "OPTION_A": "A",
    "B": "B", "2": "B", "খ": "B", "OPTION_B": "B",
    "C": "C", "3": "C", "গ": "C", "OPTION_C": "C",
    "D": "D", "4": "D", "ঘ": "D", "OPTION_D": "D",
}


def _normalize_header(h: object) -> str:
    return str(h or "").strip().lower().replace(" ", "_").replace("-", "_")


def _pick(row_dict: Dict[str, str], keys: List[str]) -> str:
    for k in keys:
        if k in row_dict and row_dict[k] is not None and str(row_dict[k]).strip() != "":
            return str(row_dict[k]).strip()
    return ""


def _parse_mcq_rows(filename: str, raw_bytes: bytes, default_neg: float) -> List[dict]:
    ext = (filename or "").lower().rsplit(".", 1)[-1] if "." in (filename or "") else ""
    raw_rows: List[Dict[str, str]] = []

    if ext == "xlsx":
        try:
            wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
            ws = wb.active
            rows_iter = ws.iter_rows(values_only=True)
            headers = [_normalize_header(c) for c in next(rows_iter, ())]
            for r in rows_iter:
                if not r or all(c is None or str(c).strip() == "" for c in r):
                    continue
                raw_rows.append(
                    {headers[i]: ("" if r[i] is None else str(r[i]).strip()) for i in range(min(len(headers), len(r)))}
                )
            wb.close()
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Could not read Excel (.xlsx) file: {exc}",
            )
    elif ext == "csv":
        try:
            text = raw_bytes.decode("utf-8-sig")
            reader = csv.DictReader(io.StringIO(text))
            for r in reader:
                if not r or all((v is None or str(v).strip() == "") for v in r.values()):
                    continue
                raw_rows.append({_normalize_header(k): (v or "").strip() for k, v in r.items() if k})
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Could not read CSV file: {exc}",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported file type. Please upload an Excel (.xlsx) or CSV (.csv) file.",
        )

    if not raw_rows:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file contains no MCQ rows.",
        )

    parsed: List[dict] = []
    for idx, r in enumerate(raw_rows, start=1):
        q_text = _pick(r, ["question", "question_text", "q", "prompt"])
        opt_a = _pick(r, ["option_a", "a", "opt_a", "optiona"])
        opt_b = _pick(r, ["option_b", "b", "opt_b", "optionb"])
        opt_c = _pick(r, ["option_c", "c", "opt_c", "optionc"])
        opt_d = _pick(r, ["option_d", "d", "opt_d", "optiond"])
        corr_raw = _pick(r, ["correct_option", "correct", "answer", "ans", "correct_answer"]).upper()
        corr = OPTION_ALIAS.get(corr_raw)

        if not q_text or not opt_a or not opt_b or not opt_c or not opt_d:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Row {idx} is missing question text or one of options A–D.",
            )
        if not corr:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Row {idx} has invalid correct_option '{corr_raw}'. Use A, B, C, or D.",
            )

        marks_str = _pick(r, ["marks", "mark", "points"])
        neg_str = _pick(r, ["negative_marks", "neg_marks", "negative", "penalty"])
        try:
            marks_val = float(marks_str) if marks_str else 1.0
            neg_val = float(neg_str) if neg_str != "" else float(default_neg or 0.0)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Row {idx} has non-numeric marks or negative_marks.",
            )
        if marks_val <= 0 or neg_val < 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Row {idx}: marks must be > 0 and negative_marks must be >= 0.",
            )

        parsed.append(
            {
                "question_number": idx,
                "question_text": q_text,
                "option_a": opt_a,
                "option_b": opt_b,
                "option_c": opt_c,
                "option_d": opt_d,
                "correct_option": corr,
                "marks": marks_val,
                "negative_marks": neg_val,
                "explanation": _pick(r, ["explanation", "solution", "note", "reason"]) or None,
            }
        )
    return parsed


@router.get("/mcq/template.xlsx")
def download_mcq_template(teacher: User = TeacherOrAdmin):
    """Download a ready-to-fill Excel (.xlsx) template for bulk MCQ import."""
    wb = Workbook()
    ws = wb.active
    ws.title = "MCQ_Questions"
    ws.append(
        [
            "question",
            "option_a",
            "option_b",
            "option_c",
            "option_d",
            "correct_option",
            "marks",
            "negative_marks",
            "explanation",
        ]
    )
    ws.append(
        [
            "What is the SI unit of force?",
            "Joule",
            "Newton",
            "Watt",
            "Pascal",
            "B",
            1,
            0.25,
            "Force = mass x acceleration, measured in Newtons (N).",
        ]
    )
    ws.append(
        [
            "If $f(x) = x^2$, what is $f'(3)$?",
            "3",
            "6",
            "9",
            "12",
            "B",
            1,
            0.25,
            "The derivative is $f'(x) = 2x$, so $f'(3) = 6$.",
        ]
    )
    buf = io.BytesIO()
    wb.save(buf)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="ExamFlow_MCQ_Template.xlsx"'},
    )


@router.post("/exams/{exam_id}/mcq/import", response_model=List[McqQuestionTeacherOut])
async def import_mcq_questions(
    exam_id: int,
    file: UploadFile = File(...),
    current_user: User = TeacherOrAdmin,
    db: Session = Depends(get_db),
):
    """Bulk-import MCQ questions from an Excel (.xlsx) or CSV (.csv) file."""
    exam = (
        db.query(Exam)
        .options(selectinload(Exam.mcq_questions))
        .filter(Exam.id == exam_id)
        .first()
    )
    if not exam:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Examination not found.")
    if current_user.role == UserRole.TEACHER and exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")

    raw_bytes = await file.read()
    max_bytes = settings.MAX_MCQ_IMPORT_SIZE_MB * 1024 * 1024
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")
    if len(raw_bytes) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"MCQ import file exceeds {settings.MAX_MCQ_IMPORT_SIZE_MB}MB limit.",
        )
    parsed = _parse_mcq_rows(file.filename or "", raw_bytes, exam.default_negative_marks)
    if len(parsed) > 500:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A single MCQ import cannot exceed 500 questions.",
        )

    for existing in list(exam.mcq_questions):
        db.delete(existing)
    db.flush()

    created: List[McqQuestion] = []
    for item in parsed:
        q = McqQuestion(exam_id=exam.id, **item)
        db.add(q)
        created.append(q)

    exam.exam_type = "mcq"
    exam.total_marks = round(sum(item["marks"] for item in parsed), 2)

    log_activity(
        db,
        action="mcq_imported",
        user_id=current_user.id,
        entity_type="exam",
        entity_id=exam.id,
        details=f"Imported {len(parsed)} MCQ questions from '{file.filename}' (total_marks={exam.total_marks:g}).",
    )
    db.commit()
    for q in created:
        db.refresh(q)
    return [McqQuestionTeacherOut.model_validate(q) for q in created]


@router.get(
    "/exams/{exam_id}/mcq/questions",
    response_model=Union[List[McqQuestionTeacherOut], List[McqQuestionStudentOut]],
)
def list_mcq_questions(
    exam_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return MCQ questions. Students NEVER receive correct_option or explanation before submitting."""
    exam = (
        db.query(Exam)
        .options(selectinload(Exam.mcq_questions))
        .filter(Exam.id == exam_id)
        .first()
    )
    if not exam:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Examination not found.")

    if current_user.role == UserRole.STUDENT:
        if exam.status == ExamStatus.DRAFT:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Examination is not published.")
        if utc_now() < ensure_utc(exam.start_time):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Questions are only available once the examination starts.",
            )
        return [McqQuestionStudentOut.model_validate(q) for q in exam.mcq_questions]

    if current_user.role == UserRole.TEACHER and exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")
    return [McqQuestionTeacherOut.model_validate(q) for q in exam.mcq_questions]


def _build_mcq_review_out(sub: Submission, exam: Exam, res: Result) -> McqSubmitResultOut:
    resp_map = {r.mcq_question_id: r for r in sub.mcq_responses}
    review: List[McqReviewItem] = []
    correct_cnt = 0
    wrong_cnt = 0
    unanswered_cnt = 0

    for q in sorted(exam.mcq_questions, key=lambda x: x.question_number):
        resp = resp_map.get(q.id)
        sel = resp.selected_option if resp else None
        is_corr = bool(resp.is_correct) if resp else False
        awarded = float(resp.marks_awarded) if resp else 0.0
        if sel is None:
            unanswered_cnt += 1
        elif is_corr:
            correct_cnt += 1
        else:
            wrong_cnt += 1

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

    return McqSubmitResultOut(
        result_id=res.id,
        submission_id=sub.id,
        exam_id=exam.id,
        exam_title=exam.title,
        total_questions=len(exam.mcq_questions),
        correct_count=correct_cnt,
        wrong_count=wrong_cnt,
        unanswered_count=unanswered_cnt,
        total_obtained_marks=res.total_obtained_marks,
        total_max_marks=res.total_max_marks,
        percentage=res.percentage,
        grade=res.grade or "F",
        published_at=res.published_at,
        has_solution_paper=exam.solution_paper is not None,
        review=review,
    )


@router.post("/submissions/{submission_id}/mcq/submit", response_model=McqSubmitPendingOut)
def submit_mcq_answers(
    submission_id: int,
    payload: McqSubmitRequest,
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """Submit MCQ answers and auto-grade privately. Result stays pending until the teacher publishes it."""
    sub = (
        db.query(Submission)
        .options(
            joinedload(Submission.exam).selectinload(Exam.mcq_questions),
            joinedload(Submission.exam).joinedload(Exam.solution_paper),
            selectinload(Submission.mcq_responses),
            joinedload(Submission.result),
        )
        .filter(Submission.id == submission_id)
        .first()
    )
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")
    if sub.student_id != student.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")
    if sub.status != SubmissionStatus.IN_PROGRESS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This MCQ examination has already been submitted.",
        )

    exam = sub.exam
    if exam.exam_type != "mcq":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This examination is not an MCQ examination.",
        )
    if not exam.mcq_questions:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No MCQ questions are configured for this examination.",
        )

    now = utc_now()
    effective_deadline = ensure_utc(exam.end_time)
    if sub.reopened_until and ensure_utc(sub.reopened_until) > effective_deadline:
        effective_deadline = ensure_utc(sub.reopened_until)
    if now > effective_deadline:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Examination submission deadline has passed.",
        )

    ans_map = {
        a.mcq_question_id: (a.selected_option.upper() if a.selected_option else None)
        for a in payload.answers
    }

    for existing_r in list(sub.mcq_responses):
        db.delete(existing_r)
    db.flush()

    raw_score = 0.0
    max_marks = round(sum(q.marks for q in exam.mcq_questions), 2) or exam.total_marks
    new_responses: List[McqResponse] = []

    for q in exam.mcq_questions:
        sel = ans_map.get(q.id)
        if sel is None:
            is_corr = False
            awarded = 0.0
        elif sel == q.correct_option.upper():
            is_corr = True
            awarded = round(float(q.marks), 2)
        else:
            is_corr = False
            awarded = round(-float(q.negative_marks), 2)
        raw_score += awarded
        resp = McqResponse(
            submission_id=sub.id,
            mcq_question_id=q.id,
            selected_option=sel,
            is_correct=is_corr,
            marks_awarded=awarded,
        )
        db.add(resp)
        new_responses.append(resp)

    final_score = max(0.0, round(raw_score, 2))
    total_obt, pct, grade = compute_score_summary(final_score, max_marks)

    sub.status = SubmissionStatus.SUBMITTED
    sub.submitted_at = now

    res = sub.result
    if not res:
        res = Result(
            submission_id=sub.id,
            total_obtained_marks=total_obt,
            total_max_marks=max_marks,
            percentage=pct,
            grade=grade,
            show_annotated_sheets=False,
            is_published=False,
            published_at=None,
        )
        db.add(res)
    else:
        res.total_obtained_marks = total_obt
        res.total_max_marks = max_marks
        res.percentage = pct
        res.grade = grade
        res.show_annotated_sheets = False
        res.is_published = False
        res.published_at = None

    db.flush()

    answered_cnt = sum(1 for r in new_responses if r.selected_option is not None)
    unanswered_cnt = len(exam.mcq_questions) - answered_cnt

    create_notification(
        db,
        user_id=student.id,
        notif_type=NotificationType.SUBMISSION_SUCCESS,
        title=f"MCQ Submitted: {exam.title}",
        message="Your answers were received. Your result is pending and you will be notified once your teacher publishes it.",
        link="/pages/student-dashboard.html",
        user_email=student.email,
    )
    log_activity(
        db,
        action="mcq_submitted",
        user_id=student.id,
        entity_type="submission",
        entity_id=sub.id,
        details=f"Auto-graded MCQ submission #{sub.id} ({total_obt:g}/{max_marks:g}, {pct:g}%) — awaiting teacher publication.",
    )
    db.commit()

    return McqSubmitPendingOut(
        submission_id=sub.id,
        exam_id=exam.id,
        exam_title=exam.title,
        status=sub.status.value,
        is_published=False,
        total_questions=len(exam.mcq_questions),
        answered_count=answered_cnt,
        unanswered_count=unanswered_cnt,
        submitted_at=now,
    )


@router.get("/submissions/{submission_id}/mcq/review", response_model=McqSubmitResultOut)
def get_mcq_review(
    submission_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return full MCQ answer review with correct options and explanations (locked until submitted)."""
    sub = (
        db.query(Submission)
        .options(
            joinedload(Submission.exam).selectinload(Exam.mcq_questions),
            joinedload(Submission.exam).joinedload(Exam.solution_paper),
            selectinload(Submission.mcq_responses),
            joinedload(Submission.result),
        )
        .filter(Submission.id == submission_id)
        .first()
    )
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")
    if current_user.role == UserRole.STUDENT:
        if sub.student_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")
        if sub.status != SubmissionStatus.PUBLISHED or not (sub.result and sub.result.is_published):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your MCQ result is pending. Detailed answers and score will unlock once your teacher publishes the result.",
            )
    elif current_user.role == UserRole.TEACHER and sub.exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")

    if not sub.result:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCQ result not found.")
    return _build_mcq_review_out(sub, sub.exam, sub.result)
