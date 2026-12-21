from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.dependencies import require_roles
from app.database.session import get_db
from app.models.models import (
    Exam,
    QuestionEvaluation,
    Result,
    Submission,
    User,
    UserRole,
)
from app.schemas.evaluation import (
    AnnotationOut,
    QuestionEvaluationOut,
    StudentResultDetailOut,
    StudentResultListItem,
)
from app.schemas.submission import AnswerImageOut

router = APIRouter(prefix="/student/results", tags=["Student Results"])

StudentOnly = Depends(require_roles(UserRole.STUDENT))


@router.get("", response_model=List[StudentResultListItem])
def list_student_results(
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """List only published results belonging to the authenticated student."""
    results = (
        db.query(Result)
        .join(Submission, Result.submission_id == Submission.id)
        .options(joinedload(Result.submission).joinedload(Submission.exam).joinedload(Exam.solution_paper))
        .filter(
            Submission.student_id == student.id,
            Result.is_published.is_(True),
        )
        .order_by(Result.published_at.desc().nullslast(), Result.id.desc())
        .all()
    )
    return [
        StudentResultListItem(
            result_id=r.id,
            submission_id=r.submission_id,
            exam_id=r.submission.exam_id,
            exam_title=r.submission.exam.title,
            subject=r.submission.exam.subject,
            exam_date=r.submission.exam.start_time,
            total_obtained_marks=r.total_obtained_marks,
            total_max_marks=r.total_max_marks,
            percentage=r.percentage,
            grade=r.grade,
            show_annotated_sheets=r.show_annotated_sheets,
            published_at=r.published_at,
            exam_type=r.submission.exam.exam_type or 'written',
            has_solution_paper=r.submission.exam.solution_paper is not None,
        )
        for r in results
    ]


@router.get("/{result_id}", response_model=StudentResultDetailOut)
def get_student_result_detail(
    result_id: int,
    student: User = StudentOnly,
    db: Session = Depends(get_db),
):
    """
    Return full published result breakdown for the owning student.
    Never exposes unpublished results or private teacher notes.
    """
    res = (
        db.query(Result)
        .options(
            joinedload(Result.submission).joinedload(Submission.exam).joinedload(Exam.solution_paper),
            joinedload(Result.submission).selectinload(Submission.images),
            joinedload(Result.submission).selectinload(Submission.annotations),
            joinedload(Result.submission)
            .selectinload(Submission.question_evaluations)
            .joinedload(QuestionEvaluation.exam_question),
        )
        .filter(Result.id == result_id)
        .first()
    )
    if not res or not res.is_published:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Published result not found.",
        )
    if res.submission.student_id != student.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to view this result.",
        )

    sub = res.submission
    q_evals = [
        QuestionEvaluationOut(
            id=qe.id,
            exam_question_id=qe.exam_question_id,
            question_number=qe.exam_question.question_number,
            label=qe.exam_question.label,
            max_marks=qe.exam_question.max_marks,
            awarded_marks=qe.awarded_marks,
            comment=qe.comment,
        )
        for qe in sorted([x for x in sub.question_evaluations if x.exam_question is not None], key=lambda x: x.exam_question.question_number)
    ]

    images = [AnswerImageOut.model_validate(i) for i in sub.images] if res.show_annotated_sheets else []
    annotations = (
        [AnnotationOut.model_validate(a) for a in sub.annotations]
        if res.show_annotated_sheets
        else []
    )

    return StudentResultDetailOut(
        result_id=res.id,
        submission_id=res.submission_id,
        exam_id=sub.exam_id,
        exam_title=sub.exam.title,
        subject=sub.exam.subject,
        exam_date=sub.exam.start_time,
        total_obtained_marks=res.total_obtained_marks,
        total_max_marks=res.total_max_marks,
        percentage=res.percentage,
        grade=res.grade,
        show_annotated_sheets=res.show_annotated_sheets,
        published_at=res.published_at,
        exam_type=sub.exam.exam_type or 'written',
        has_solution_paper=sub.exam.solution_paper is not None,
        overall_comments=res.overall_comments,
        strengths=res.strengths,
        areas_for_improvement=res.areas_for_improvement,
        suggestions=res.suggestions,
        question_evaluations=q_evals,
        images=images,
        annotations=annotations,
    )
