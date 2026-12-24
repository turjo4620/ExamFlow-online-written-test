from datetime import datetime, timedelta, timezone
from typing import Tuple

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.dependencies import get_current_user, get_current_user_and_jti
from app.core.rate_limit import enforce_rate_limit
from app.core.security import (
    create_access_token,
    generate_reset_token,
    hash_password,
    verify_password,
)
from app.database.session import get_db
from app.models.models import (
    PasswordResetToken,
    RevokedToken,
    StudentProfile,
    User,
    UserRole,
)
from app.schemas.auth import (
    ForgotPasswordRequest,
    LoginRequest,
    PasswordChangeRequest,
    ProfileUpdateRequest,
    ResetPasswordRequest,
    StudentRegisterRequest,
    TokenResponse,
    UserOut,
)
from app.services.audit_service import log_activity
from app.utils.helpers import ensure_utc, utc_now

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _load_user_full(db: Session, user_id: int) -> User:
    return (
        db.query(User)
        .options(joinedload(User.student_profile), joinedload(User.teacher_profile))
        .filter(User.id == user_id)
        .first()
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register_student(
    payload: StudentRegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    """Self-registration endpoint exclusively for Students."""
    enforce_rate_limit(request, "auth_register", max_requests=10, window_seconds=900)
    email_norm = payload.email.strip().lower()
    if db.query(User).filter(User.email == email_norm).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    if (
        db.query(StudentProfile)
        .filter(StudentProfile.student_id_number == payload.student_id_number.strip())
        .first()
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Student ID is already registered.",
        )

    user = User(
        full_name=payload.full_name.strip(),
        email=email_norm,
        password_hash=hash_password(payload.password),
        role=UserRole.STUDENT,
        is_active=True,
    )
    db.add(user)
    db.flush()

    profile = StudentProfile(
        user_id=user.id,
        student_id_number=payload.student_id_number.strip(),
        phone=payload.phone.strip() if payload.phone else None,
        department=payload.department.strip(),
        institution=payload.institution.strip(),
        academic_year=payload.academic_year.strip(),
        section=payload.section.strip(),
    )
    db.add(profile)
    log_activity(
        db,
        action="student_registered",
        user_id=user.id,
        entity_type="user",
        entity_id=user.id,
        details=f"Student {user.email} ({profile.student_id_number}) registered.",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    user_full = _load_user_full(db, user.id)
    token_data = create_access_token(subject=str(user.id), role=user.role.value)
    return TokenResponse(
        access_token=token_data["token"],
        expires_at=token_data["expires_at"],
        user=UserOut.model_validate(user_full),
    )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    enforce_rate_limit(request, "auth_login", max_requests=15, window_seconds=300)
    email_norm = payload.email.strip().lower()
    user = (
        db.query(User)
        .options(joinedload(User.student_profile), joinedload(User.teacher_profile))
        .filter(User.email == email_norm)
        .first()
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been deactivated. Please contact an administrator.",
        )

    token_data = create_access_token(subject=str(user.id), role=user.role.value)
    log_activity(
        db,
        action="user_login",
        user_id=user.id,
        entity_type="user",
        entity_id=user.id,
        details=f"{user.role.value} logged in.",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    return TokenResponse(
        access_token=token_data["token"],
        expires_at=token_data["expires_at"],
        user=UserOut.model_validate(user),
    )


@router.post("/logout")
def logout(
    auth_data: Tuple[User, str, int] = Depends(get_current_user_and_jti),
    db: Session = Depends(get_db),
):
    user, jti, exp = auth_data
    if jti and not db.query(RevokedToken).filter(RevokedToken.jti == jti).first():
        db.add(
            RevokedToken(
                jti=jti,
                expires_at=datetime.fromtimestamp(exp, tz=timezone.utc) if exp else utc_now(),
            )
        )
    log_activity(db, action="user_logout", user_id=user.id, entity_type="user", entity_id=user.id)
    db.commit()
    return {"message": "Successfully logged out."}


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user_full = _load_user_full(db, current_user.id)
    return UserOut.model_validate(user_full)


@router.patch("/me", response_model=UserOut)
def update_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user = _load_user_full(db, current_user.id)
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()

    if user.role == UserRole.STUDENT and user.student_profile:
        sp = user.student_profile
        if payload.phone is not None:
            sp.phone = payload.phone.strip() or None
        if payload.department is not None:
            sp.department = payload.department.strip()
        if payload.institution is not None:
            sp.institution = payload.institution.strip()
        if payload.academic_year is not None:
            sp.academic_year = payload.academic_year.strip()
        if payload.section is not None:
            sp.section = payload.section.strip()
    elif user.role == UserRole.TEACHER and user.teacher_profile:
        tp = user.teacher_profile
        if payload.designation is not None:
            tp.designation = payload.designation.strip() or None
        if payload.department is not None:
            tp.department = payload.department.strip() or None
        if payload.assigned_subjects is not None:
            tp.assigned_subjects = payload.assigned_subjects.strip() or None

    log_activity(db, action="profile_updated", user_id=user.id, entity_type="user", entity_id=user.id)
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(_load_user_full(db, user.id))


@router.post("/change-password")
def change_password(
    payload: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    current_user.password_hash = hash_password(payload.new_password)
    log_activity(
        db, action="password_changed", user_id=current_user.id, entity_type="user", entity_id=current_user.id
    )
    db.commit()
    return {"message": "Password updated successfully."}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    """Initiate a password reset workflow. Never exposes reset tokens in production."""
    enforce_rate_limit(request, "auth_forgot", max_requests=5, window_seconds=900)
    email_norm = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email_norm, User.is_active.is_(True)).first()
    reset_token_str = None
    if user:
        reset_token_str = generate_reset_token()
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token=reset_token_str,
                expires_at=utc_now() + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
            )
        )
        log_activity(
            db, action="password_reset_requested", user_id=user.id, entity_type="user", entity_id=user.id
        )
        db.commit()

    response = {
        "message": "If an active account exists for that email, a password reset token has been generated."
    }
    if settings.EXPOSE_DEV_RESET_TOKEN and not settings.is_production and reset_token_str:
        response["dev_reset_token"] = reset_token_str
    return response


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    enforce_rate_limit(request, "auth_reset", max_requests=10, window_seconds=900)
    record = (
        db.query(PasswordResetToken)
        .filter(PasswordResetToken.token == payload.token, PasswordResetToken.used.is_(False))
        .first()
    )
    if not record or ensure_utc(record.expires_at) < utc_now():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset token is invalid or has expired.",
        )
    user = db.query(User).filter(User.id == record.user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")

    user.password_hash = hash_password(payload.new_password)
    record.used = True
    log_activity(db, action="password_reset_completed", user_id=user.id, entity_type="user", entity_id=user.id)
    db.commit()
    return {"message": "Password has been reset successfully. You may now log in."}
