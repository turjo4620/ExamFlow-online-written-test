import os
from io import BytesIO
from pathlib import Path

# Ensure pytest works cleanly even without PostgreSQL/psycopg2 installed locally
os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.security import hash_password
from app.database.session import Base, get_db
from app.main import app
from app.models.models import User, UserRole


@pytest.fixture(scope="function")
def test_env(tmp_path: Path):
    """Provide an isolated SQLite DB and isolated upload directory per test."""
    db_file = tmp_path / "test_examflow.db"
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    settings.UPLOAD_DIR = str(upload_dir)
    settings.APP_ENV = "test"

    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    # Seed initial Super Admin
    db = TestingSessionLocal()
    admin = User(
        full_name="Test Super Admin",
        email="superadmin@test.com",
        password_hash=hash_password("SuperAdmin123!"),
        role=UserRole.SUPER_ADMIN,
        is_active=True,
    )
    db.add(admin)
    db.commit()
    db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    engine.dispose()


def make_png_bytes(width: int = 400, height: int = 500, color=(240, 240, 245)) -> bytes:
    buf = BytesIO()
    img = Image.new("RGB", (width, height), color=color)
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_pdf_bytes() -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas as pdf_canvas
    from io import BytesIO
    buf = BytesIO()
    c = pdf_canvas.Canvas(buf, pagesize=A4)
    c.drawString(72, 750, "1. Sample Test Exam Question [10]")
    c.showPage()
    c.save()
    return buf.getvalue()


def auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}
