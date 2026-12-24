from typing import List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.dependencies import get_current_user, require_roles
from app.database.session import get_db
from app.models.models import (
    Exam,
    ExamQuestion,
    ExamStatus,
    NotificationType,
    QuestionPaper,
    SolutionPaper,
    Submission,
    SubmissionStatus,
    User,
    UserRole,
)
from app.schemas.exam import (
    ExamCreateRequest,
    ExamOut,
    ExamQuestionOut,
    ExamQuestionsBatchRequest,
    ExamUpdateRequest,
    QuestionPaperOut,
)
from app.schemas.submission import SubmissionOut
from app.services.audit_service import log_activity
from app.services.file_service import (
    delete_stored_file,
    get_verified_file_path,
    save_question_paper_file,
)
from app.services.notification_service import notify_users
from app.services.pdf_parser_service import extract_questions_from_pdf
from app.utils.helpers import content_disposition_header, ensure_utc, utc_now

router = APIRouter(prefix="/exams", tags=["Examinations"])


def _compute_time_phase(exam: Exam) -> str:
    now = utc_now()
    start = ensure_utc(exam.start_time)
    end = ensure_utc(exam.end_time)
    if exam.status == ExamStatus.CLOSED or now > end:
        return "completed"
    if now < start:
        return "upcoming"
    return "active"


def _serialize_exam(exam: Exam, current_user: User, db: Session) -> ExamOut:
    sub_count = (
        db.query(Submission)
        .filter(
            Submission.exam_id == exam.id,
            Submission.status != SubmissionStatus.IN_PROGRESS,
        )
        .count()
    )
    my_sub = None
    if current_user.role == UserRole.STUDENT:
        my_sub = (
            db.query(Submission)
            .filter(
                Submission.exam_id == exam.id,
                Submission.student_id == current_user.id,
            )
            .first()
        )

    return ExamOut(
        id=exam.id,
        teacher_id=exam.teacher_id,
        teacher_name=exam.teacher.full_name if exam.teacher else None,
        title=exam.title,
        subject=exam.subject,
        description=exam.description,
        academic_year=exam.academic_year,
        department=exam.department,
        section=exam.section,
        total_marks=exam.total_marks,
        duration_minutes=exam.duration_minutes,
        start_time=exam.start_time,
        end_time=exam.end_time,
        instructions=exam.instructions,
        status=exam.status,
        time_phase=_compute_time_phase(exam),
        exam_type=exam.exam_type or "written",
        default_negative_marks=exam.default_negative_marks or 0.0,
        has_question_paper=exam.question_paper is not None,
        question_paper=QuestionPaperOut.model_validate(exam.question_paper)
        if exam.question_paper
        else None,
        has_solution_paper=exam.solution_paper is not None,
        solution_paper=QuestionPaperOut.model_validate(exam.solution_paper)
        if exam.solution_paper
        else None,
        mcq_count=len(exam.mcq_questions) if exam.mcq_questions is not None else 0,
        questions=[
            ExamQuestionOut.model_validate(q).model_copy(update={"model_answer": None, "marking_rubric": None})
            if current_user.role == UserRole.STUDENT
            else ExamQuestionOut.model_validate(q)
            for q in exam.questions
        ],
        submission_count=sub_count,
        my_submission_id=my_sub.id if my_sub else None,
        my_submission_status=my_sub.status.value if my_sub else None,
        created_at=exam.created_at,
        updated_at=exam.updated_at,
    )


def _get_exam_or_404(db: Session, exam_id: int) -> Exam:
    exam = (
        db.query(Exam)
        .options(
            joinedload(Exam.teacher),
            joinedload(Exam.question_paper),
            joinedload(Exam.solution_paper),
            selectinload(Exam.questions),
            selectinload(Exam.mcq_questions),
        )
        .filter(Exam.id == exam_id)
        .first()
    )
    if not exam:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Examination not found.")
    return exam


def _assert_exam_owner_or_admin(exam: Exam, user: User) -> None:
    if user.role == UserRole.SUPER_ADMIN:
        return
    if user.role == UserRole.TEACHER and exam.teacher_id == user.id:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="You do not have permission to manage this examination.",
    )


@router.post("", response_model=ExamOut, status_code=status.HTTP_201_CREATED)
def create_exam(
    payload: ExamCreateRequest,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = Exam(
        teacher_id=current_user.id,
        title=payload.title.strip(),
        subject=payload.subject.strip(),
        description=payload.description.strip() if payload.description else None,
        academic_year=payload.academic_year.strip(),
        department=payload.department.strip(),
        section=payload.section.strip() if payload.section else None,
        total_marks=payload.total_marks,
        duration_minutes=payload.duration_minutes,
        start_time=ensure_utc(payload.start_time),
        end_time=ensure_utc(payload.end_time),
        instructions=payload.instructions.strip() if payload.instructions else None,
        exam_type=payload.exam_type,
        default_negative_marks=payload.default_negative_marks,
        status=payload.status,
    )
    db.add(exam)
    db.flush()

    if payload.questions:
        for q in payload.questions:
            db.add(
                ExamQuestion(
                    exam_id=exam.id,
                    question_number=q.question_number,
                    label=q.label.strip(),
                    question_text=q.question_text.strip() if q.question_text else None,
                    model_answer=q.model_answer.strip() if q.model_answer else None,
                    marking_rubric=q.marking_rubric.strip() if q.marking_rubric else None,
                    max_marks=q.max_marks,
                )
            )
    else:
        # Create a sensible single default question if teacher hasn't split yet; editable anytime
        db.add(
            ExamQuestion(
                exam_id=exam.id,
                question_number=1,
                label="Question 1",
                max_marks=payload.total_marks,
            )
        )

    log_activity(
        db,
        action="exam_created",
        user_id=current_user.id,
        entity_type="exam",
        entity_id=exam.id,
        details=f"Created exam '{exam.title}' ({exam.status.value}).",
    )

    if exam.status == ExamStatus.PUBLISHED:
        students = (
            db.query(User)
            .filter(User.role == UserRole.STUDENT, User.is_active.is_(True))
            .all()
        )
        notify_users(
            db,
            students,
            NotificationType.EXAM_PUBLISHED,
            title=f"New Examination Published: {exam.title}",
            message=f"{exam.subject} ({exam.total_marks:g} marks) is now scheduled.",
            link=f"/pages/student-exam.html?exam_id={exam.id}",
        )

    db.commit()
    return _serialize_exam(_get_exam_or_404(db, exam.id), current_user, db)


@router.get("", response_model=List[ExamOut])
def list_exams(
    status_filter: Optional[ExamStatus] = Query(None, alias="status"),
    subject: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(Exam).options(
        joinedload(Exam.teacher),
        joinedload(Exam.question_paper),
        selectinload(Exam.questions),
    )

    if current_user.role == UserRole.TEACHER:
        query = query.filter(Exam.teacher_id == current_user.id)
    elif current_user.role == UserRole.STUDENT:
        query = query.filter(Exam.status.in_([ExamStatus.PUBLISHED, ExamStatus.CLOSED]))

    if status_filter is not None:
        query = query.filter(Exam.status == status_filter)
    if subject:
        query = query.filter(Exam.subject.ilike(f"%{subject.strip()}%"))
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(Exam.title.ilike(term), Exam.subject.ilike(term), Exam.department.ilike(term))
        )

    exams = query.order_by(Exam.start_time.desc()).all()
    return [_serialize_exam(e, current_user, db) for e in exams]


@router.get("/{exam_id}", response_model=ExamOut)
def get_exam(
    exam_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    if current_user.role == UserRole.STUDENT and exam.status == ExamStatus.DRAFT:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Examination is not published.")
    if current_user.role == UserRole.TEACHER and exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized for this exam.")
    return _serialize_exam(exam, current_user, db)


@router.patch("/{exam_id}", response_model=ExamOut)
def update_exam(
    exam_id: int,
    payload: ExamUpdateRequest,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)

    prev_status = exam.status
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        if field in ("start_time", "end_time") and value is not None:
            value = ensure_utc(value)
        setattr(exam, field, value)

    if ensure_utc(exam.end_time) <= ensure_utc(exam.start_time):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="End time must be after start time.",
        )

    if prev_status != ExamStatus.PUBLISHED and exam.status == ExamStatus.PUBLISHED:
        students = (
            db.query(User)
            .filter(User.role == UserRole.STUDENT, User.is_active.is_(True))
            .all()
        )
        notify_users(
            db,
            students,
            NotificationType.EXAM_PUBLISHED,
            title=f"Examination Published: {exam.title}",
            message=f"{exam.subject} ({exam.total_marks:g} marks) has been published.",
            link=f"/pages/student-exam.html?exam_id={exam.id}",
        )

    log_activity(
        db,
        action="exam_updated",
        user_id=current_user.id,
        entity_type="exam",
        entity_id=exam.id,
        details=f"Updated exam '{exam.title}' (status={exam.status.value}).",
    )
    db.commit()
    return _serialize_exam(_get_exam_or_404(db, exam.id), current_user, db)


@router.delete("/{exam_id}")
def delete_exam(
    exam_id: int,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)

    submitted_count = (
        db.query(Submission)
        .filter(
            Submission.exam_id == exam.id,
            Submission.status != SubmissionStatus.IN_PROGRESS,
        )
        .count()
    )
    if submitted_count > 0 and current_user.role != UserRole.SUPER_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete an examination that already has student submissions. Close it instead.",
        )

    if exam.question_paper:
        delete_stored_file(exam.question_paper.file_path)

    title = exam.title
    db.delete(exam)
    log_activity(
        db,
        action="exam_deleted",
        user_id=current_user.id,
        entity_type="exam",
        entity_id=exam_id,
        details=f"Deleted examination '{title}'.",
    )
    db.commit()
    return {"message": f"Examination '{title}' deleted."}


@router.put("/{exam_id}/questions", response_model=List[ExamQuestionOut])
def replace_exam_questions(
    exam_id: int,
    payload: ExamQuestionsBatchRequest,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    """Replace or update the question-wise marking scheme for an exam."""
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)

    total_q_marks = sum(q.max_marks for q in payload.questions)
    if total_q_marks > exam.total_marks + 1e-6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Sum of question max marks ({total_q_marks:g}) exceeds exam total marks ({exam.total_marks:g}).",
        )

    seen_nums = set()
    for q in payload.questions:
        if q.question_number in seen_nums:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Duplicate question number: {q.question_number}.",
            )
        seen_nums.add(q.question_number)

    existing_by_num = {q.question_number: q for q in exam.questions}
    incoming_nums = {q.question_number for q in payload.questions}

    # Remove deleted questions
    for num, q_obj in existing_by_num.items():
        if num not in incoming_nums:
            db.delete(q_obj)

    # Upsert incoming questions preserving existing IDs/evaluations when possible
    for q in payload.questions:
        if q.question_number in existing_by_num:
            q_obj = existing_by_num[q.question_number]
            q_obj.label = q.label.strip()
            q_obj.question_text = q.question_text.strip() if q.question_text else None
            q_obj.model_answer = q.model_answer.strip() if q.model_answer else None
            q_obj.marking_rubric = q.marking_rubric.strip() if q.marking_rubric else None
            q_obj.max_marks = q.max_marks
        else:
            db.add(
                ExamQuestion(
                    exam_id=exam.id,
                    question_number=q.question_number,
                    label=q.label.strip(),
                    question_text=q.question_text.strip() if q.question_text else None,
                    model_answer=q.model_answer.strip() if q.model_answer else None,
                    marking_rubric=q.marking_rubric.strip() if q.marking_rubric else None,
                    max_marks=q.max_marks,
                )
            )

    db.commit()
    updated = (
        db.query(ExamQuestion)
        .filter(ExamQuestion.exam_id == exam.id)
        .order_by(ExamQuestion.question_number)
        .all()
    )
    return [ExamQuestionOut.model_validate(q) for q in updated]


@router.post("/{exam_id}/question-paper", response_model=QuestionPaperOut, status_code=status.HTTP_201_CREATED)
async def upload_question_paper(
    exam_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)

    meta = await save_question_paper_file(exam.id, file)

    if exam.question_paper:
        delete_stored_file(exam.question_paper.file_path)
        qp = exam.question_paper
        qp.original_filename = meta["original_filename"]
        qp.stored_filename = meta["stored_filename"]
        qp.file_path = meta["file_path"]
        qp.content_type = meta["content_type"]
        qp.file_size_bytes = meta["file_size_bytes"]
        qp.file_data = meta["file_data"]
        qp.uploaded_at = utc_now()
    else:
        qp = QuestionPaper(exam_id=exam.id, **meta)
        db.add(qp)

    log_activity(
        db,
        action="question_paper_uploaded",
        user_id=current_user.id,
        entity_type="exam",
        entity_id=exam.id,
        details=f"Uploaded question paper '{meta['original_filename']}'.",
    )
    db.commit()
    db.refresh(qp)
    return QuestionPaperOut.model_validate(qp)


@router.get("/{exam_id}/question-paper", response_model=QuestionPaperOut)
def get_question_paper_metadata(
    exam_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    if current_user.role == UserRole.STUDENT:
        if exam.status == ExamStatus.DRAFT:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Examination is not published.")
        if utc_now() < ensure_utc(exam.start_time):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Question paper is only available once the examination starts.",
            )
    elif current_user.role == UserRole.TEACHER and exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")

    if not exam.question_paper:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No question paper uploaded.")
    return QuestionPaperOut.model_validate(exam.question_paper)


@router.get("/{exam_id}/question-paper/file")
def download_question_paper_file(
    exam_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Protected endpoint to stream question paper PDF/Image only to authorized users."""
    exam = _get_exam_or_404(db, exam_id)
    if current_user.role == UserRole.STUDENT:
        if exam.status == ExamStatus.DRAFT:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Examination is not published.")
        if utc_now() < ensure_utc(exam.start_time):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Question paper cannot be accessed before the examination start time.",
            )
    elif current_user.role == UserRole.TEACHER and exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")

    if not exam.question_paper:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No question paper uploaded.")

    if exam.question_paper.file_data:
        return Response(
            content=exam.question_paper.file_data,
            media_type=exam.question_paper.content_type,
            headers={"Content-Disposition": content_disposition_header(exam.question_paper.original_filename, "inline")},
        )
    file_path = get_verified_file_path(exam.question_paper.file_path)
    return FileResponse(
        path=str(file_path),
        media_type=exam.question_paper.content_type,
        filename=exam.question_paper.original_filename,
    )




@router.post("/{exam_id}/question-paper/extract-questions", response_model=List[ExamQuestionOut])
def auto_extract_questions_from_paper(
    exam_id: int,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    """Automatically parse numbered questions from an uploaded PDF question paper."""
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)
    if not exam.question_paper:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Please upload a PDF question paper first.",
        )
    if exam.question_paper.content_type != "application/pdf":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Auto-extraction works on text-based PDFs. For image papers, use Quick Generate Slots.",
        )

    pdf_source = exam.question_paper.file_data if exam.question_paper.file_data else get_verified_file_path(exam.question_paper.file_path)
    extracted = extract_questions_from_pdf(pdf_source, exam.total_marks)
    if not extracted:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Could not detect selectable numbered questions in this PDF (it may be a scanned image PDF). Use 'Quick Generate Slots' instead.",
        )

    for existing_q in list(exam.questions):
        db.delete(existing_q)
    db.flush()

    for q in extracted:
        db.add(
            ExamQuestion(
                exam_id=exam.id,
                question_number=q["question_number"],
                label=q["label"],
                question_text=q["question_text"],
                max_marks=q["max_marks"],
            )
        )
    db.commit()
    updated = (
        db.query(ExamQuestion)
        .filter(ExamQuestion.exam_id == exam.id)
        .order_by(ExamQuestion.question_number)
        .all()
    )
    return [ExamQuestionOut.model_validate(q) for q in updated]


@router.delete("/{exam_id}/question-paper")
def delete_question_paper(
    exam_id: int,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)
    if not exam.question_paper:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No question paper to remove.")
    delete_stored_file(exam.question_paper.file_path)
    db.delete(exam.question_paper)
    db.commit()
    return {"message": "Question paper removed."}


@router.post("/{exam_id}/solution-paper", response_model=QuestionPaperOut)
async def upload_solution_paper(
    exam_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    """Upload or replace the official solution PDF/image (unlocked for students right after submission)."""
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)
    meta = await save_question_paper_file(exam.id, file)

    if exam.solution_paper:
        delete_stored_file(exam.solution_paper.file_path)
        sp = exam.solution_paper
        sp.original_filename = meta["original_filename"]
        sp.stored_filename = meta["stored_filename"]
        sp.file_path = meta["file_path"]
        sp.content_type = meta["content_type"]
        sp.file_size_bytes = meta["file_size_bytes"]
        sp.file_data = meta["file_data"]
        sp.uploaded_at = utc_now()
    else:
        sp = SolutionPaper(exam_id=exam.id, **meta)
        db.add(sp)

    log_activity(
        db,
        action="solution_paper_uploaded",
        user_id=current_user.id,
        entity_type="exam",
        entity_id=exam.id,
        details=f"Uploaded solution paper '{meta['original_filename']}'.",
    )
    db.commit()
    db.refresh(sp)
    return QuestionPaperOut.model_validate(sp)


@router.get("/{exam_id}/solution-paper/file")
def download_solution_paper_file(
    exam_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Stream official solution PDF/Image. Strictly locked for students until their result is published by the teacher."""
    exam = _get_exam_or_404(db, exam_id)
    if current_user.role == UserRole.STUDENT:
        sub = (
            db.query(Submission)
            .options(joinedload(Submission.result))
            .filter(
                Submission.exam_id == exam.id,
                Submission.student_id == current_user.id,
            )
            .first()
        )
        if not sub or sub.status != SubmissionStatus.PUBLISHED or not (sub.result and sub.result.is_published):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solution paper is locked until your teacher publishes your result.",
            )
    elif current_user.role == UserRole.TEACHER and exam.teacher_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")

    if not exam.solution_paper:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No solution paper uploaded.")

    if exam.solution_paper.file_data:
        return Response(
            content=exam.solution_paper.file_data,
            media_type=exam.solution_paper.content_type,
            headers={"Content-Disposition": content_disposition_header(exam.solution_paper.original_filename, "inline")},
        )
    file_path = get_verified_file_path(exam.solution_paper.file_path)
    return FileResponse(
        path=str(file_path),
        media_type=exam.solution_paper.content_type,
        filename=exam.solution_paper.original_filename,
    )


@router.delete("/{exam_id}/solution-paper")
def delete_solution_paper(
    exam_id: int,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)
    if not exam.solution_paper:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No solution paper to remove.")
    delete_stored_file(exam.solution_paper.file_path)
    db.delete(exam.solution_paper)
    db.commit()
    return {"message": "Solution paper removed."}


@router.get("/{exam_id}/participants", response_model=List[SubmissionOut])
def list_exam_participants(
    exam_id: int,
    current_user: User = Depends(require_roles(UserRole.TEACHER, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    exam = _get_exam_or_404(db, exam_id)
    _assert_exam_owner_or_admin(exam, current_user)

    subs = (
        db.query(Submission)
        .options(
            joinedload(Submission.student).joinedload(User.student_profile),
            joinedload(Submission.images),
            joinedload(Submission.result),
        )
        .filter(Submission.exam_id == exam.id)
        .order_by(Submission.started_at.desc())
        .all()
    )
    results = []
    for s in subs:
        results.append(
            SubmissionOut(
                id=s.id,
                exam_id=exam.id,
                exam_title=exam.title,
                exam_subject=exam.subject,
                exam_total_marks=exam.total_marks,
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
                images=[],
                obtained_marks=s.result.total_obtained_marks if s.result else None,
                percentage=s.result.percentage if s.result else None,
                grade=s.result.grade if s.result else None,
                is_published=s.result.is_published if s.result else False,
                result_id=s.result.id if s.result else None,
            )
        )
    return results
