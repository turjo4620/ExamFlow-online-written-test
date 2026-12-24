import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.routers import admin, auth, evaluation, exams, mcq, notifications, practice, results, submissions

logger = logging.getLogger(__name__)

_expose_docs = not settings.is_production or settings.DEBUG

app = FastAPI(
    title="ExamFlow API",
    description="Online Written Examination, Handwritten Answer Submission & Digital Evaluation Platform",
    version="1.0.0",
    docs_url="/api/docs" if _expose_docs else None,
    redoc_url="/api/redoc" if _expose_docs else None,
    openapi_url="/api/openapi.json" if _expose_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)

_CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; "
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
    "font-src 'self' https://cdn.jsdelivr.net data:; "
    "img-src 'self' data: blob:; "
    "connect-src 'self'; "
    "worker-src 'self' blob: https://cdnjs.cloudflare.com; "
    "frame-src 'self' blob:; "
    "object-src 'self' blob:; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'self';"
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
    response.headers.setdefault("Content-Security-Policy", _CSP_POLICY)
    if request.url.path.startswith(settings.API_V1_PREFIX):
        response.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
    if request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled server error on %s %s", request.method, request.url.path)
    detail = (
        f"Server error ({type(exc).__name__}): {exc}"
        if (settings.DEBUG and not settings.is_production)
        else "An unexpected internal server error occurred. Please try again later."
    )
    return JSONResponse(
        status_code=500,
        content={"detail": detail},
    )


# Register API routers
api_prefix = settings.API_V1_PREFIX
app.include_router(auth.router, prefix=api_prefix)
app.include_router(admin.router, prefix=api_prefix)
app.include_router(exams.router, prefix=api_prefix)
app.include_router(mcq.router, prefix=api_prefix)
app.include_router(practice.router, prefix=api_prefix)
app.include_router(submissions.router, prefix=api_prefix)
app.include_router(evaluation.router, prefix=api_prefix)
app.include_router(results.router, prefix=api_prefix)
app.include_router(notifications.router, prefix=api_prefix)


@app.get("/api/health", tags=["Health"])
def health_check():
    return {"status": "ok", "service": settings.APP_NAME}


@app.get("/robots.txt", include_in_schema=False)
def robots_txt():
    return PlainTextResponse("User-agent: *\nDisallow: /api/\n")


# Optional static frontend serving for single-process deployment.
# Uploaded files are NEVER mounted publicly; they are served strictly via authenticated endpoints.
if settings.SERVE_FRONTEND:
    frontend_path = Path(settings.FRONTEND_DIR).resolve()
    if frontend_path.is_dir():
        app.mount("/", StaticFiles(directory=str(frontend_path), html=True), name="frontend")
