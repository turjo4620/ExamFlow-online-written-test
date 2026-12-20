from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.core.dependencies import require_roles
from app.core.security import hash_password
from app.database.session import get_db
from app.models.models import (
    ActivityLog,
    Exam,
    ExamStatus,
    Result,
    StudentProfile,
    Submission,
    SubmissionStatus,
    TeacherProfile,
    User,
    UserRole,
)
from app.schemas.admin import (
    ActivityLogOut,
    AdminCreateUserRequest,
    AdminDashboardStats,
    AdminUpdateUserRequest,
    PaginatedUsersOut,
)
from app.schemas.auth import UserOut
from app.services.audit_service import log_activity

router = APIRouter(prefix="/admin", tags=["Super Admin"])

AdminOnly = Depends(require_roles(UserRole.SUPER_ADMIN))


@router.get("/dashboard", response_model=AdminDashboardStats)
def get_admin_dashboard(
    _admin: User = AdminOnly,
    db: Session = Depends(get_db),
):
    total_students = db.query(User).filter(User.role == UserRole.STUDENT).count()
    total_teachers = db.query(User).filter(User.role == UserRole.TEACHER).count()
    total_admins = db.query(User).filter(User.role == UserRole.SUPER_ADMIN).count()
    total_exams = db.query(Exam).count()
    active_exams = db.query(Exam).filter(Exam.status == ExamStatus.PUBLISHED).count()
    total_submissions = (
        db.query(Submission)
        .filter(Submission.status != SubmissionStatus.IN_PROGRESS)
        .count()
    )
    published_results = db.query(Result).filter(Result.is_published.is_(True)).count()
    pending_evaluations = (
        db.query(Submission)
        .filter(Submission.status.in_([SubmissionStatus.SUBMITTED, SubmissionStatus.EVALUATING]))
        .count()
    )
    return AdminDashboardStats(
        total_students=total_students,
        total_teachers=total_teachers,
        total_admins=total_admins,
        total_exams=total_exams,
        active_exams=active_exams,
        total_submissions=total_submissions,
        published_results=published_results,
        pending_evaluations=pending_evaluations,
    )


@router.get("/users", response_model=PaginatedUsersOut)
def list_users(
    role: Optional[UserRole] = Query(None),
    is_active: Optional[bool] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    _admin: User = AdminOnly,
    db: Session = Depends(get_db),
):
    query = db.query(User).options(
        joinedload(User.student_profile), joinedload(User.teacher_profile)
    )
    if role is not None:
        query = query.filter(User.role == role)
    if is_active is not None:
        query = query.filter(User.is_active == is_active)
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(User.full_name.ilike(term), User.email.ilike(term))
        )

    total = query.count()
    users = (
        query.order_by(User.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return PaginatedUsersOut(
        items=[UserOut.model_validate(u) for u in users],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: AdminCreateUserRequest,
    admin: User = AdminOnly,
    db: Session = Depends(get_db),
):
    """Create a teacher, super admin, or student account."""
    email_norm = payload.email.strip().lower()
    if db.query(User).filter(User.email == email_norm).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email already exists.",
        )

    user = User(
        full_name=payload.full_name.strip(),
        email=email_norm,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
    )
    db.add(user)
    db.flush()

    if payload.role == UserRole.TEACHER:
        db.add(
            TeacherProfile(
                user_id=user.id,
                designation=payload.designation.strip() if payload.designation else None,
                department=payload.department.strip() if payload.department else None,
                assigned_subjects=payload.assigned_subjects.strip()
                if payload.assigned_subjects
                else None,
            )
        )
    elif payload.role == UserRole.STUDENT:
        sid = (payload.student_id_number or f"STU-{user.id:05d}").strip()
        if db.query(StudentProfile).filter(StudentProfile.student_id_number == sid).first():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Student ID number already exists.",
            )
        db.add(
            StudentProfile(
                user_id=user.id,
                student_id_number=sid,
                phone=payload.phone,
                department=(payload.department or "General").strip(),
                institution=(payload.institution or "ExamFlow University").strip(),
                academic_year=(payload.academic_year or "2026").strip(),
                section=(payload.section or "A").strip(),
            )
        )

    log_activity(
        db,
        action="admin_created_user",
        user_id=admin.id,
        entity_type="user",
        entity_id=user.id,
        details=f"Created {user.role.value} account for {user.email}.",
    )
    db.commit()

    user_full = (
        db.query(User)
        .options(joinedload(User.student_profile), joinedload(User.teacher_profile))
        .filter(User.id == user.id)
        .first()
    )
    return UserOut.model_validate(user_full)


@router.patch("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    payload: AdminUpdateUserRequest,
    admin: User = AdminOnly,
    db: Session = Depends(get_db),
):
    user = (
        db.query(User)
        .options(joinedload(User.student_profile), joinedload(User.teacher_profile))
        .filter(User.id == user_id)
        .first()
    )
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user.id == admin.id and payload.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot deactivate your own administrator account.",
        )

    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.is_active is not None:
        user.is_active = payload.is_active
    if payload.role is not None and payload.role != user.role:
        user.role = payload.role
        if payload.role == UserRole.TEACHER and not user.teacher_profile:
            db.add(TeacherProfile(user_id=user.id))

    if user.role == UserRole.TEACHER:
        tp = user.teacher_profile
        if not tp:
            tp = TeacherProfile(user_id=user.id)
            db.add(tp)
        if payload.designation is not None:
            tp.designation = payload.designation.strip() or None
        if payload.department is not None:
            tp.department = payload.department.strip() or None
        if payload.assigned_subjects is not None:
            tp.assigned_subjects = payload.assigned_subjects.strip() or None

    log_activity(
        db,
        action="admin_updated_user",
        user_id=admin.id,
        entity_type="user",
        entity_id=user.id,
        details=f"Updated user {user.email} (active={user.is_active}, role={user.role.value}).",
    )
    db.commit()

    refreshed = (
        db.query(User)
        .options(joinedload(User.student_profile), joinedload(User.teacher_profile))
        .filter(User.id == user_id)
        .first()
    )
    return UserOut.model_validate(refreshed)


@router.get("/activity-logs", response_model=List[ActivityLogOut])
def list_activity_logs(
    limit: int = Query(50, ge=1, le=200),
    action: Optional[str] = Query(None),
    _admin: User = AdminOnly,
    db: Session = Depends(get_db),
):
    query = db.query(ActivityLog).options(joinedload(ActivityLog.user))
    if action:
        query = query.filter(ActivityLog.action.ilike(f"%{action.strip()}%"))
    logs = query.order_by(ActivityLog.created_at.desc()).limit(limit).all()
    return [
        ActivityLogOut(
            id=log.id,
            user_id=log.user_id,
            user_name=log.user.full_name if log.user else "System",
            user_email=log.user.email if log.user else None,
            action=log.action,
            entity_type=log.entity_type,
            entity_id=log.entity_id,
            details=log.details,
            ip_address=log.ip_address,
            created_at=log.created_at,
        )
        for log in logs
    ]
