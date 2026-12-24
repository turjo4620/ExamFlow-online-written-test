from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models.models import NotificationType, SubmissionStatus
from app.schemas.exam import ExamQuestionOut
from app.schemas.submission import AnswerImageOut


class QuestionEvaluationInput(BaseModel):
    exam_question_id: int
    awarded_marks: float = Field(..., ge=0)
    comment: Optional[str] = None


class QuestionEvaluationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exam_question_id: int
    question_number: int
    label: str
    max_marks: float
    awarded_marks: float
    comment: Optional[str] = None


class EvaluationSaveRequest(BaseModel):
    question_marks: List[QuestionEvaluationInput] = []
    overall_comments: Optional[str] = None
    strengths: Optional[str] = None
    areas_for_improvement: Optional[str] = None
    suggestions: Optional[str] = None
    private_notes: Optional[str] = None
    show_annotated_sheets: bool = True
    mark_as_evaluated: bool = False


class AnnotationSaveRequest(BaseModel):
    answer_image_id: int
    canvas_data: Dict[str, Any] = Field(default_factory=dict)


class AnnotationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    submission_id: int
    answer_image_id: int
    canvas_data: Dict[str, Any]
    updated_at: datetime


class EvaluationWorkspaceOut(BaseModel):
    submission_id: int
    exam_id: int
    exam_title: str
    exam_subject: str
    exam_type: str = "written"
    exam_total_marks: float
    student_id: int
    student_name: str
    student_id_number: Optional[str] = None
    student_phone: Optional[str] = None
    result_id: Optional[int] = None
    status: SubmissionStatus
    submitted_at: Optional[datetime] = None
    images: List[AnswerImageOut]
    questions: List[ExamQuestionOut]
    question_evaluations: List[QuestionEvaluationOut]
    annotations: List[AnnotationOut]
    total_obtained_marks: float
    total_max_marks: float
    percentage: float
    grade: str
    overall_comments: Optional[str] = None
    strengths: Optional[str] = None
    areas_for_improvement: Optional[str] = None
    suggestions: Optional[str] = None
    private_notes: Optional[str] = None
    show_annotated_sheets: bool = True
    is_published: bool = False
    published_at: Optional[datetime] = None


class PublishResultRequest(BaseModel):
    show_annotated_sheets: Optional[bool] = None


class StudentResultListItem(BaseModel):
    result_id: int
    submission_id: int
    exam_id: int
    exam_title: str
    subject: str
    exam_date: datetime
    total_obtained_marks: float
    total_max_marks: float
    percentage: float
    grade: Optional[str] = None
    show_annotated_sheets: bool
    published_at: Optional[datetime] = None
    exam_type: str = 'written'
    has_solution_paper: bool = False


class StudentResultDetailOut(StudentResultListItem):
    overall_comments: Optional[str] = None
    strengths: Optional[str] = None
    areas_for_improvement: Optional[str] = None
    suggestions: Optional[str] = None
    question_evaluations: List[QuestionEvaluationOut] = []
    images: List[AnswerImageOut] = []
    annotations: List[AnnotationOut] = []


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    type: NotificationType
    title: str
    message: str
    link: Optional[str] = None
    is_read: bool
    created_at: datetime

