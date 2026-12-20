import logging
import smtplib
from email.message import EmailMessage
from typing import Iterable, Optional

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.models import Notification, NotificationType, User

logger = logging.getLogger(__name__)


def _send_email_if_enabled(to_email: str, subject: str, body: str) -> None:
    if not settings.EMAIL_NOTIFICATIONS_ENABLED or not settings.SMTP_HOST:
        return
    try:
        msg = EmailMessage()
        msg["Subject"] = f"[ExamFlow] {subject}"
        msg["From"] = settings.SMTP_FROM_EMAIL
        msg["To"] = to_email
        msg.set_content(body)
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
            server.starttls()
            if settings.SMTP_USER and settings.SMTP_PASSWORD:
                server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)
    except Exception as exc:
        logger.warning("Optional SMTP email notification failed: %s", exc)


def create_notification(
    db: Session,
    user_id: int,
    notif_type: NotificationType,
    title: str,
    message: str,
    link: Optional[str] = None,
    user_email: Optional[str] = None,
) -> Notification:
    notif = Notification(
        user_id=user_id,
        type=notif_type,
        title=(title or "")[:180],
        message=message or "",
        link=link[:255] if link else None,
    )
    db.add(notif)
    if user_email:
        _send_email_if_enabled(user_email, title, message)
    return notif


def notify_users(
    db: Session,
    users: Iterable[User],
    notif_type: NotificationType,
    title: str,
    message: str,
    link: Optional[str] = None,
) -> None:
    for user in users:
        create_notification(
            db=db,
            user_id=user.id,
            notif_type=notif_type,
            title=title,
            message=message,
            link=link,
            user_email=user.email,
        )
