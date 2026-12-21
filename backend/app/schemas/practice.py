from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field

from app.schemas.mcq import McqReviewItem


class PracticeExamItem(BaseModel):
    exam_id: int
    exam_title: str
    subject: str
    exam_type: str
    total_marks: float
    question_count: int
    has_question_paper: bool = False
    has_solution_paper: bool = False
    official_submitted_at: Optional[datetime] = None
    official_obtained_marks: Optional[float] = None
    official_percentage: Optional[float] = None
    official_grade: Optional[str] = None
    practice_attempt_count: int = 0
    best_practice_marks: Optional[float] = None
    best_practice_percentage: Optional[float] = None
    latest_practice_marks: Optional[float] = None
    latest_practice_at: Optional[datetime] = None


class PracticeAttemptOut(BaseModel):
    id: int
    exam_id: int
    exam_title: str
    subject: str
    exam_type: str
    student_id: int
    student_name: str
    student_id_number: Optional[str] = None
    attempt_number: int
    total_questions: int
    correct_count: int
    wrong_count: int
    unanswered_count: int
    total_obtained_marks: float
    total_max_marks: float
    percentage: float
    grade: Optional[str] = None
    notes: Optional[str] = None
    submitted_at: datetime


class PracticeWrittenCompleteRequest(BaseModel):
    self_marks: Optional[float] = Field(None, ge=0)
    notes: Optional[str] = Field(None, max_length=500)


class PracticeMcqSubmitResultOut(BaseModel):
    attempt_id: int
    attempt_number: int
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
    submitted_at: datetime
    has_solution_paper: bool = False
    review: List[McqReviewItem] = []


class PracticeStudentExamSummary(BaseModel):
    student_id: int
    student_name: str
    student_id_number: Optional[str] = None
    exam_id: int
    exam_title: str
    subject: str
    exam_type: str
    total_max_marks: float
    official_marks: Optional[float] = None
    attempt_count: int
    best_marks: float
    latest_marks: float
    average_marks: float
    best_percentage: float
    latest_attempt_at: datetime


class PracticeTeacherAnalyticsOut(BaseModel):
    total_practice_attempts: int
    unique_students_practicing: int
    unique_exams_practiced: int
    average_practice_percentage: float
    summaries: List[PracticeStudentExamSummary] = []
    attempts: List[PracticeAttemptOut] = []
