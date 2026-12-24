"""Security hardening regression tests for ExamFlow."""
from io import BytesIO
from pathlib import Path
import pytest
from fastapi import HTTPException
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas as pdf_canvas

from app.core.config import Settings
from app.core.rate_limit import SlidingWindowRateLimiter
from app.services.file_service import _safe_resolve_path, _validate_pdf_bytes


def _make_clean_pdf_bytes() -> bytes:
    buf = BytesIO()
    c = pdf_canvas.Canvas(buf, pagesize=A4)
    c.drawString(72, 750, "1. Clean Exam Question [10]")
    c.showPage()
    c.save()
    return buf.getvalue()


def test_security_headers_and_csp_present(test_env):
    client = test_env
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.headers.get("X-Content-Type-Options") == "nosniff"
    assert res.headers.get("X-Frame-Options") == "SAMEORIGIN"
    assert res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert "default-src 'self'" in (res.headers.get("Content-Security-Policy") or "")
    assert "frame-ancestors 'self'" in (res.headers.get("Content-Security-Policy") or "")
    assert res.headers.get("X-Robots-Tag") == "noindex, nofollow"
    # Health endpoint should not leak APP_ENV
    assert "env" not in res.json()


def test_forgot_password_never_exposes_dev_reset_token_by_default(test_env):
    client = test_env
    res = client.post("/api/auth/forgot-password", json={"email": "teacher@test.edu"})
    assert res.status_code == 200
    body = res.json()
    assert "dev_reset_token" not in body


def test_production_config_rejects_weak_secret_and_debug():
    with pytest.raises(ValueError, match="SECRET_KEY"):
        Settings(APP_ENV="production", DEBUG=False, SECRET_KEY="change-this-in-production-use-a-long-random-hex-secret-key")
    with pytest.raises(ValueError, match="SECRET_KEY"):
        Settings(APP_ENV="production", DEBUG=False, SECRET_KEY="short-key")
    with pytest.raises(ValueError, match="DEBUG"):
        Settings(APP_ENV="production", DEBUG=True, SECRET_KEY="a" * 48)
    with pytest.raises(ValueError, match="EXPOSE_DEV_RESET_TOKEN"):
        Settings(APP_ENV="production", DEBUG=False, SECRET_KEY="a" * 48, EXPOSE_DEV_RESET_TOKEN=True)
    # Valid strong production config must succeed
    valid = Settings(APP_ENV="production", DEBUG=False, SECRET_KEY="9f8e7d6c5b4a3210fedcba9876543210abcd1234ef567890")
    assert valid.is_production is True


def test_rate_limiter_enforces_429_and_retry_after():
    limiter = SlidingWindowRateLimiter()
    for _ in range(3):
        limiter.check("test:127.0.0.1", max_requests=3, window_seconds=60)
    with pytest.raises(HTTPException) as exc:
        limiter.check("test:127.0.0.1", max_requests=3, window_seconds=60)
    assert exc.value.status_code == 429
    assert "Retry-After" in (exc.value.headers or {})


def test_path_traversal_sibling_prefix_rejected():
    with pytest.raises(HTTPException) as exc:
        _safe_resolve_path("../uploads_evil/escape.pdf")
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc2:
        _safe_resolve_path("../../etc/passwd")
    assert exc2.value.status_code == 400


def test_pdf_validation_rejects_embedded_javascript_and_accepts_clean_pdf():
    clean = _make_clean_pdf_bytes()
    _validate_pdf_bytes(clean)  # Must not raise

    malicious_js = clean + b"\n/JavaScript (app.alert('xss'))\n"
    with pytest.raises(HTTPException) as exc:
        _validate_pdf_bytes(malicious_js)
    assert exc.value.status_code == 400
    assert "JavaScript" in exc.value.detail

    malicious_launch = clean + b"\n/Launch /F (cmd.exe)\n"
    with pytest.raises(HTTPException) as exc2:
        _validate_pdf_bytes(malicious_launch)
    assert exc2.value.status_code == 400


def test_unauthenticated_endpoints_blocked(test_env):
    client = test_env
    assert client.get("/api/mcq/template.xlsx").status_code == 401
    assert client.get("/api/exams").status_code == 401
    assert client.get("/api/admin/dashboard").status_code == 401


def test_google_verification_meta_tag_and_pages_preserved():
    frontend_root = Path(__file__).resolve().parents[2] / "frontend"
    index_html = (frontend_root / "index.html").read_text(encoding="utf-8")
    assert (
        '<meta name="google-site-verification" content="anUwszmDifuT7u5zDMy4LECKYZiwbG2UBCcmysv0agM" />'
        in index_html
    )
    assert (frontend_root / "pages" / "index.html").is_file()
    assert (frontend_root / "pages" / "privacy.html").is_file()
