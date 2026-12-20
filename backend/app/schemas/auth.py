from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models.models import UserRole


class StudentProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    student_id_number: str
    phone: Optional[str] = None
    department: str
    institution: str
    academic_year: str
    section: str


class TeacherProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    designation: Optional[str] = None
    department: Optional[str] = None
    assigned_subjects: Optional[str] = None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    email: EmailStr
    role: UserRole
    is_active: bool
    created_at: datetime
    student_profile: Optional[StudentProfileOut] = None
    teacher_profile: Optional[TeacherProfileOut] = None


class StudentRegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=150)
    student_id_number: str = Field(..., min_length=2, max_length=64)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    phone: Optional[str] = Field(None, max_length=32)
    department: str = Field(..., min_length=2, max_length=120)
    institution: str = Field(..., min_length=2, max_length=180)
    academic_year: str = Field(..., min_length=1, max_length=32)
    section: str = Field(..., min_length=1, max_length=32)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: UserOut


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=8, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=10)
    new_password: str = Field(..., min_length=8, max_length=128)


class ProfileUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=150)
    phone: Optional[str] = Field(None, max_length=32)
    department: Optional[str] = Field(None, max_length=120)
    institution: Optional[str] = Field(None, max_length=180)
    academic_year: Optional[str] = Field(None, max_length=32)
    section: Optional[str] = Field(None, max_length=32)
    designation: Optional[str] = Field(None, max_length=120)
    assigned_subjects: Optional[str] = None
