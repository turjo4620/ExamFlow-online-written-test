from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "ExamFlow"
    APP_ENV: str = "development"
    DEBUG: bool = False
    API_V1_PREFIX: str = "/api"

    # Database
    DATABASE_URL: str = "postgresql+psycopg2://examflow:examflow_pass@localhost:5432/examflow_db"

    # Security / JWT
    SECRET_KEY: str = "change-this-in-production-use-a-long-random-hex-secret-key"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30

    # CORS
    CORS_ORIGINS: str = "http://localhost:3000,http://localhost:8080,http://127.0.0.1:8080,http://localhost:8000,http://127.0.0.1:8000"

    # File Storage
    UPLOAD_DIR: str = "./uploads"
    MAX_QUESTION_PAPER_SIZE_MB: int = 20
    MAX_ANSWER_IMAGE_SIZE_MB: int = 10
    MAX_IMAGES_PER_SUBMISSION: int = 40
    IMAGE_MAX_DIMENSION: int = 2400
    IMAGE_JPEG_QUALITY: int = 85

    # Optional Email Notifications
    EMAIL_NOTIFICATIONS_ENABLED: bool = False
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "noreply@examflow.local"

    # Optional static frontend serving in single-container dev mode
    SERVE_FRONTEND: bool = False
    FRONTEND_DIR: str = "../frontend"

    @property
    def cors_origins_list(self) -> List[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def upload_path(self) -> Path:
        path = Path(self.UPLOAD_DIR).resolve()
        path.mkdir(parents=True, exist_ok=True)
        return path


settings = Settings()
