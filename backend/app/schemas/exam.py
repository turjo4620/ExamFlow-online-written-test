from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models.models import ExamStatus


class ExamQuestionInput(BaseModel):
    question_number: int = Field(..., ge=1)
    label: str = Field(..., min_length=1, max_length=120)
    question_text: Optional[str] = None
    model_answer: Optional[str] = None
    marking_rubric: Optional[str] = None
    max_marks: float = Field(..., gt=0)


class ExamQuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exam_id: int
    question_number: int
    label: str
    question_text: Optional[str] = None
    model_answer: Optional[str] = None
    marking_rubric: Optional[str] = None
    max_marks: float


class QuestionPaperOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exam_id: int
    original_filename: str
    content_type: str
    file_size_bytes: int
    uploaded_at: datetime


class ExamCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    subject: str = Field(..., min_length=2, max_length=120)
    description: Optional[str] = None
    academic_year: str = Field(..., min_length=1, max_length=32)
    department: str = Field(..., min_length=2, max_length=120)
    section: Optional[str] = Field(None, max_length=32)
    total_marks: float = Field(..., gt=0)
    duration_minutes: int = Field(..., ge=5, le=1440)
    start_time: datetime
    end_time: datetime
    instructions: Optional[str] = None
    exam_type: str = Field(default='written', pattern='^(written|mcq)$')
    default_negative_marks: float = Field(default=0.0, ge=0)
    status: ExamStatus = ExamStatus.DRAFT
    questions: Optional[List[ExamQuestionInput]] = None

    @model_validator(mode="after")
    def validate_times_and_questions(self):
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be after start_time")
        if self.questions:
            q_sum = sum(q.max_marks for q in self.questions)
            if q_sum > self.total_marks + 1e-6:
                raise ValueError(
                    f"Sum of question max marks ({q_sum}) cannot exceed exam total marks ({self.total_marks})"
                )
        return self


class ExamUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=200)
    subject: Optional[str] = Field(None, min_length=2, max_length=120)
    description: Optional[str] = None
    academic_year: Optional[str] = Field(None, min_length=1, max_length=32)
    department: Optional[str] = Field(None, min_length=2, max_length=120)
    section: Optional[str] = Field(None, max_length=32)
    total_marks: Optional[float] = Field(None, gt=0)
    duration_minutes: Optional[int] = Field(None, ge=5, le=1440)
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    instructions: Optional[str] = None
    exam_type: Optional[str] = Field(None, pattern='^(written|mcq)$')
    default_negative_marks: Optional[float] = Field(None, ge=0)
    status: Optional[ExamStatus] = None


class ExamQuestionsBatchRequest(BaseModel):
    questions: List[ExamQuestionInput] = Field(..., min_length=1)


class ExamOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    teacher_id: int
    teacher_name: Optional[str] = None
    title: str
    subject: str
    description: Optional[str] = None
    academic_year: str
    department: str
    section: Optional[str] = None
    total_marks: float
    duration_minutes: int
    start_time: datetime
    end_time: datetime
    instructions: Optional[str] = None
    status: ExamStatus
    time_phase: str = "upcoming"  # upcoming | active | completed
    exam_type: str = 'written'
    default_negative_marks: float = 0.0
    has_question_paper: bool = False
    question_paper: Optional[QuestionPaperOut] = None
    has_solution_paper: bool = False
    solution_paper: Optional[QuestionPaperOut] = None
    mcq_count: int = 0
    questions: List[ExamQuestionOut] = []
    submission_count: int = 0
    my_submission_id: Optional[int] = None
    my_submission_status: Optional[str] = None
    created_at: datetime
    updated_at: datetime
