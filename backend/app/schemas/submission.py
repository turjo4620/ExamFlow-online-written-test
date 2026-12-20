from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models.models import SubmissionStatus


class AnswerImageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    submission_id: int
    exam_question_id: Optional[int] = None
    page_number: int
    original_filename: str
    content_type: str
    file_size_bytes: int
    width: int
    height: int
    uploaded_at: datetime


class ReorderImagesRequest(BaseModel):
    image_ids: List[int] = Field(..., min_length=1)


class ReopenSubmissionRequest(BaseModel):
    extend_minutes: int = Field(default=60, ge=5, le=10080)


class SubmissionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    exam_id: int
    exam_title: Optional[str] = None
    exam_subject: Optional[str] = None
    exam_total_marks: Optional[float] = None
    student_id: int
    student_name: Optional[str] = None
    student_email: Optional[str] = None
    student_id_number: Optional[str] = None
    status: SubmissionStatus
    started_at: datetime
    submitted_at: Optional[datetime] = None
    reopened_until: Optional[datetime] = None
    image_count: int = 0
    images: List[AnswerImageOut] = []
    obtained_marks: Optional[float] = None
    percentage: Optional[float] = None
    grade: Optional[str] = None
    is_published: bool = False
    result_id: Optional[int] = None
