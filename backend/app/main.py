from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.routers import admin, auth, evaluation, exams, notifications, results, submissions

app = FastAPI(
    title="ExamFlow API",
    description="Online Written Examination, Handwritten Answer Submission & Digital Evaluation Platform",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register API routers
api_prefix = settings.API_V1_PREFIX
app.include_router(auth.router, prefix=api_prefix)
app.include_router(admin.router, prefix=api_prefix)
app.include_router(exams.router, prefix=api_prefix)
app.include_router(submissions.router, prefix=api_prefix)
app.include_router(evaluation.router, prefix=api_prefix)
app.include_router(results.router, prefix=api_prefix)
app.include_router(notifications.router, prefix=api_prefix)


@app.get("/api/health", tags=["Health"])
def health_check():
    return {"status": "ok", "service": settings.APP_NAME, "env": settings.APP_ENV}


# Optional static frontend serving for single-process local development.
# Uploaded files are NEVER mounted publicly; they are served strictly via authenticated endpoints.
if settings.SERVE_FRONTEND:
    frontend_path = Path(settings.FRONTEND_DIR).resolve()
    if frontend_path.is_dir():
        app.mount("/", StaticFiles(directory=str(frontend_path), html=True), name="frontend")
