from datetime import timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import settings
from app.core.dependencies import get_current_user, require_roles
from app.database.session import get_db
from app.models.models import (
    AnswerImage,
    Exam,
    ExamStatus,
    NotificationType,
    Submission,
    SubmissionStatus,
    User,
    UserRole,
)
from app.schemas.submission import (
    AnswerImageOut,
    ReopenSubmissionRequest,
    ReorderImagesRequest,
    SubmissionOut,
)
from app.services.audit_service import log_activity
from app.services.file_service import (
    delete_stored_file,
    get_verified_file_path,
    save_answer_sheet_image,
)
from app.services.notification_service import create_notification
from app.utils.helpers import content_disposition_header, ensure_utc, utc_now

router = APIRouter(tags=["Submissions & Answer Sheets"])


def _serialize_submission(s: Submission, include_images: bool = True) -> SubmissionOut:
    return SubmissionOut(
        id=s.id,
        exam_id=s.exam_id,
        exam_title=s.exam.title if s.exam else None,
        exam_subject=s.exam.subject if s.exam else None,
        exam_total_marks=s.exam.total_marks if s.exam else None,
        student_id=s.student_id,
        student_name=s.student.full_name if s.student else None,
        student_email=s.student.email if s.student else None,
        student_id_number=s.student.student_profile.student_id_number
        if s.student and s.student.student_profile
        else None,
        status=s.status,
        started_at=s.started_at,
        submitted_at=s.submitted_at,
        reopened_until=s.reopened_until,
        image_count=len(s.images),
        images=[AnswerImageOut.model_validate(img) for img in s.images] if include_images else [],
        obtained_marks=s.result.total_obtained_marks
        if s.result and s.result.is_published
        else None,
        percentage=s.result.percentage if s.result and s.result.is_published else None,
        grade=s.result.grade if s.result and s.result.is_published else None,
        is_published=s.result.is_published if s.result else False,
        result_id=s.result.id if s.result and s.result.is_published else None,
    )


def _get_submission_full(db: Session, submission_id: int) -> Submission:
    sub = (
        db.query(Submission)
        .options(
            joinedload(Submission.exam),
            joinedload(Submission.student).joinedload(User.student_profile),
            selectinload(Submission.images),
            joinedload(Submission.result),
        )
        .filter(Submission.id == submission_id)
        .first()
    )
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")
    return sub


def _assert_student_can_modify(sub: Submission, student: User) -> None:
    if sub.student_id != student.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access this submission.",
        )
    if sub.status != SubmissionStatus.IN_PROGRESS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Submission has already been finalized and cannot be modified unless reopened by a teacher.",
        )
    now = utc_now()
    exam = sub.exam
    effective_deadline = ensure_utc(exam.end_time)
    if sub.reopened_until and ensure_utc(sub.reopened_until) > effective_deadline:
        effective_deadline = ensure_utc(sub.reopened_until)
    if exam.status == ExamStatus.CLOSED and not (
        sub.reopened_until and ensure_utc(sub.reopened_until) >= now
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This examination is closed.",
        )
    if now > effective_deadline:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Examination submission deadline has passed.",
        )


@router.post(
    "/exams/{exam_id}/submissions",
    response_model=SubmissionOut,
    status_code=status.HTTP_201_CREATED,
)
def start_or_resume_submission(
    exam_id: int,
    student: User = Depends(require_roles(UserRole.STUDENT)),
    db: Session = Depends(get_db),
):
    """Start an examination attempt or return an existing in-progress submission. Prevents duplicates."""
    exam = db.query(Exam).filter(Exam.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Examination not found.")
    if exam.status != ExamStatus.PUBLISHED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This examination is not currently accepting submissions.",
        )

    now = utc_now()
    if now < ensure_utc(exam.start_time):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Examination has not started yet.",
        )

    existing = (
        db.query(Submission)
        .filter(Submission.exam_id == exam_id, Submission.student_id == student.id)
        .first()
    )
    if existing:
        if existing.status != SubmissionStatus.IN_PROGRESS:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You have already submitted this examination. Duplicate submissions are not permitted.",
            )
        return _serialize_submission(_get_submission_full(db, existing.id))

    if now > ensure_utc(exam.end_time):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Examination submission deadline has passed.",
        )

    sub = Submission(
        exam_id=exam.id,
        student_id=student.id,
        status=SubmissionStatus.IN_PROGRESS,
    )
    db.add(sub)
    log_activity(
        db,
        action="exam_started",
        user_id=student.id,
        entity_type="exam",
        entity_id=exam.id,
        details=f"Started exam '{exam.title}'.",
    )
    db.commit()
    return _serialize_submission(_get_submission_full(db, sub.id))


@router.get("/student/submissions", response_model=List[SubmissionOut])
def list_my_submissions(
    student: User = Depends(require_roles(UserRole.STUDENT)),
    db: Session = Depends(get_db),
):
    subs = (
        db.query(Submission)
        .options(
            joinedload(Submission.exam),
            joinedload(Submission.student).joinedload(User.student_profile),
            selectinload(Submission.images),
            joinedload(Submission.result),
        )
        .filter(Submission.student_id == student.id)
        .order_by(Submission.started_at.desc())
        .all()
    )
    return [_serialize_submission(s, include_images=False) for s in subs]


@router.get("/submissions/{submission_id}", response_model=SubmissionOut)
def get_submission(
    submission_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sub = _get_submission_full(db, submission_id)
    if current_user.role == UserRole.STUDENT and sub.student_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    if current_user.role == UserRole.TEACHER and sub.exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    return _serialize_submission(sub, include_images=True)


@router.post(
    "/submissions/{submission_id}/images",
    response_model=List[AnswerImageOut],
    status_code=status.HTTP_201_CREATED,
)
async def upload_answer_images(
    submission_id: int,
    files: List[UploadFile] = File(...),
    exam_question_id: Optional[int] = Form(None),
    student: User = Depends(require_roles(UserRole.STUDENT)),
    db: Session = Depends(get_db),
):
    """Upload one or multiple handwritten answer-sheet photographs."""
    sub = _get_submission_full(db, submission_id)
    _assert_student_can_modify(sub, student)

    if not files:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No image files provided.")

    current_count = len(sub.images)
    if current_count + len(files) > settings.MAX_IMAGES_PER_SUBMISSION:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maximum {settings.MAX_IMAGES_PER_SUBMISSION} pages allowed per submission.",
        )

    next_page = max((img.page_number for img in sub.images), default=0) + 1
    saved_records = []
    saved_paths = []
    try:
        for file in files:
            meta = await save_answer_sheet_image(sub.id, file)
            saved_paths.append(meta["file_path"])
            img_rec = AnswerImage(
                submission_id=sub.id,
                exam_question_id=exam_question_id,
                page_number=next_page,
                **meta,
            )
            db.add(img_rec)
            saved_records.append(img_rec)
            next_page += 1

        db.commit()
        for rec in saved_records:
            db.refresh(rec)
    except Exception:
        db.rollback()
        for path in saved_paths:
            delete_stored_file(path)
        raise

    return [AnswerImageOut.model_validate(r) for r in saved_records]


@router.put("/submissions/{submission_id}/images/reorder", response_model=List[AnswerImageOut])
def reorder_answer_images(
    submission_id: int,
    payload: ReorderImagesRequest,
    student: User = Depends(require_roles(UserRole.STUDENT)),
    db: Session = Depends(get_db),
):
    """Reorder uploaded answer-sheet pages."""
    sub = _get_submission_full(db, submission_id)
    _assert_student_can_modify(sub, student)

    existing_map = {img.id: img for img in sub.images}
    if set(payload.image_ids) != set(existing_map.keys()) or len(payload.image_ids) != len(existing_map):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="image_ids must contain every image ID of this submission exactly once.",
        )

    for idx, img_id in enumerate(payload.image_ids, start=1):
        existing_map[img_id].page_number = idx

    db.commit()
    refreshed = (
        db.query(AnswerImage)
        .filter(AnswerImage.submission_id == sub.id)
        .order_by(AnswerImage.page_number)
        .all()
    )
    return [AnswerImageOut.model_validate(i) for i in refreshed]


@router.delete("/submissions/{submission_id}/images/{image_id}")
def delete_answer_image(
    submission_id: int,
    image_id: int,
    student: User = Depends(require_roles(UserRole.STUDENT)),
    db: Session = Depends(get_db),
):
    sub = _get_submission_full(db, submission_id)
    _assert_student_can_modify(sub, student)

    target = next((img for img in sub.images if img.id == image_id), None)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Answer image not found.")

    delete_stored_file(target.file_path)
    db.delete(target)
    db.flush()

    # Re-sequence remaining page numbers cleanly
    remaining = (
        db.query(AnswerImage)
        .filter(AnswerImage.submission_id == sub.id)
        .order_by(AnswerImage.page_number)
        .all()
    )
    for idx, img in enumerate(remaining, start=1):
        img.page_number = idx

    db.commit()
    return {"message": "Page removed.", "remaining_pages": len(remaining)}


@router.post("/submissions/{submission_id}/submit", response_model=SubmissionOut)
def finalize_submission(
    submission_id: int,
    student: User = Depends(require_roles(UserRole.STUDENT)),
    db: Session = Depends(get_db),
):
    """Finalize and lock the handwritten answer submission inside a transaction."""
    sub = _get_submission_full(db, submission_id)
    _assert_student_can_modify(sub, student)

    if not sub.images:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please upload at least one handwritten answer-sheet photograph before submitting.",
        )

    sub.status = SubmissionStatus.SUBMITTED
    sub.submitted_at = utc_now()

    create_notification(
        db,
        user_id=student.id,
        notif_type=NotificationType.SUBMISSION_SUCCESS,
        title=f"Answer Sheet Submitted: {sub.exam.title}",
        message=f"Your submission ({len(sub.images)} pages) was received and is awaiting evaluation.",
        link="/pages/student-dashboard.html",
        user_email=student.email,
    )
    log_activity(
        db,
        action="submission_finalized",
        user_id=student.id,
        entity_type="submission",
        entity_id=sub.id,
        details=f"Submitted {len(sub.images)} pages for exam '{sub.exam.title}'.",
    )
    db.commit()
    return _serialize_submission(_get_submission_full(db, sub.id))


@router.post("/submissions/{submission_id}/reopen", response_model=SubmissionOut)
def reopen_submission(
    submission_id: int,
    payload: ReopenSubmissionRequest,
    teacher: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    """Allow an authorized teacher/admin to reopen a student's submission."""
    sub = _get_submission_full(db, submission_id)
    if teacher.role == UserRole.TEACHER and sub.exam.teacher_id != teacher.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")
    if sub.result and sub.result.is_published:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot reopen a submission whose result has already been published.",
        )

    sub.status = SubmissionStatus.IN_PROGRESS
    sub.reopened_by_id = teacher.id
    sub.reopened_until = utc_now() + timedelta(minutes=payload.extend_minutes)

    create_notification(
        db,
        user_id=sub.student_id,
        notif_type=NotificationType.SYSTEM,
        title=f"Submission Reopened: {sub.exam.title}",
        message=f"Your teacher reopened your submission for {payload.extend_minutes} minutes.",
        link=f"/pages/student-exam.html?exam_id={sub.exam_id}",
    )
    log_activity(
        db,
        action="submission_reopened",
        user_id=teacher.id,
        entity_type="submission",
        entity_id=sub.id,
        details=f"Reopened submission #{sub.id} for {payload.extend_minutes} minutes.",
    )
    db.commit()
    return _serialize_submission(_get_submission_full(db, sub.id))


@router.get("/submissions/{submission_id}/images/{image_id}/file")
def get_answer_image_file(
    submission_id: int,
    image_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Restricted endpoint for streaming answer-sheet photographs with strict ownership checks."""
    sub = _get_submission_full(db, submission_id)
    if current_user.role == UserRole.STUDENT and sub.student_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot access another student's answer sheet.",
        )
    if current_user.role == UserRole.TEACHER and sub.exam.teacher_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to view this examination's answer sheets.",
        )

    img = next((i for i in sub.images if i.id == image_id), None)
    if not img:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found.")

    if img.file_data:
        return Response(
            content=img.file_data,
            media_type=img.content_type,
            headers={"Content-Disposition": content_disposition_header(f"page_{img.page_number}_{img.original_filename}", "inline")},
        )
    file_path = get_verified_file_path(img.file_path)
    return FileResponse(
        path=str(file_path),
        media_type=img.content_type,
        filename=f"page_{img.page_number}_{img.original_filename}",
    )
