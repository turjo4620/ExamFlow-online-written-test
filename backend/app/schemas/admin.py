from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models.models import UserRole
from app.schemas.auth import UserOut


class AdminDashboardStats(BaseModel):
    total_students: int
    total_teachers: int
    total_admins: int
    total_exams: int
    active_exams: int
    total_submissions: int
    published_results: int
    pending_evaluations: int


class AdminCreateUserRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=150)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    role: UserRole = UserRole.TEACHER
    designation: Optional[str] = Field(None, max_length=120)
    department: Optional[str] = Field(None, max_length=120)
    assigned_subjects: Optional[str] = None
    # Optional student fields if admin creates a student directly
    student_id_number: Optional[str] = Field(None, max_length=64)
    institution: Optional[str] = Field(None, max_length=180)
    academic_year: Optional[str] = Field(None, max_length=32)
    section: Optional[str] = Field(None, max_length=32)
    phone: Optional[str] = Field(None, max_length=32)


class AdminUpdateUserRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=150)
    role: Optional[UserRole] = None
    is_active: Optional[bool] = None
    designation: Optional[str] = Field(None, max_length=120)
    department: Optional[str] = Field(None, max_length=120)
    assigned_subjects: Optional[str] = None


class PaginatedUsersOut(BaseModel):
    items: List[UserOut]
    total: int
    page: int
    page_size: int


class ActivityLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: Optional[int] = None
    user_name: Optional[str] = None
    user_email: Optional[str] = None
    action: str
    entity_type: Optional[str] = None
    entity_id: Optional[int] = None
    details: Optional[str] = None
    ip_address: Optional[str] = None
    created_at: datetime
