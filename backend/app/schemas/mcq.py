from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class McqQuestionStudentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exam_id: int
    question_number: int
    question_text: str
    option_a: str
    option_b: str
    option_c: str
    option_d: str
    marks: float
    negative_marks: float


class McqQuestionTeacherOut(McqQuestionStudentOut):
    correct_option: str
    explanation: Optional[str] = None


class McqAnswerItem(BaseModel):
    mcq_question_id: int
    selected_option: Optional[str] = Field(None, pattern="^[A-Da-d]$")


class McqSubmitRequest(BaseModel):
    answers: List[McqAnswerItem] = []


class McqReviewItem(BaseModel):
    mcq_question_id: int
    question_number: int
    question_text: str
    option_a: str
    option_b: str
    option_c: str
    option_d: str
    selected_option: Optional[str] = None
    correct_option: str
    is_correct: bool
    marks: float
    negative_marks: float
    marks_awarded: float
    explanation: Optional[str] = None


class McqSubmitResultOut(BaseModel):
    result_id: int
    submission_id: int
    exam_id: int
    exam_title: str
    total_questions: int
    correct_count: int
    wrong_count: int
    unanswered_count: int
    total_obtained_marks: float
    total_max_marks: float
    percentage: float
    grade: str
    published_at: Optional[datetime] = None
    has_solution_paper: bool = False
    review: List[McqReviewItem] = []


class McqSubmitPendingOut(BaseModel):
    submission_id: int
    exam_id: int
    exam_title: str
    status: str = "submitted"
    is_published: bool = False
    total_questions: int
    answered_count: int
    unanswered_count: int
    submitted_at: datetime
    message: str = "Your MCQ submission has been received. Your result is pending and you will be notified once your teacher publishes it."
