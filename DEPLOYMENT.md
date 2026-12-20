# ExamFlow Production Deployment Guide

This guide covers deploying **ExamFlow** to a production Linux server using Docker Compose, PostgreSQL, Nginx, persistent upload storage, HTTPS, and regular backups.

## 1. Environment Preparation

1. Extract `ExamFlow_Complete_Project.zip` on your server and enter the `ExamFlow/` directory.
2. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
3. Generate a strong cryptographic `SECRET_KEY`:
   ```bash
   python3 -c "import secrets; print(secrets.token_hex(48))"
   ```
4. Edit `.env` for production:
   - Set `APP_ENV=production` and `DEBUG=false`
   - Set strong `POSTGRES_PASSWORD` and matching `DATABASE_URL`
   - Set `SECRET_KEY` to your generated value
   - Set `CORS_ORIGINS` to your exact HTTPS domain(s), e.g., `https://exams.yourdomain.edu`
   - Never use demo passwords in production

## 2. Starting the Stack (Docker Compose)

```bash
docker compose up -d --build
```

The backend container automatically runs `alembic upgrade head` on startup before launching Uvicorn with multiple workers.

Verify service health:
```bash
docker compose ps
curl http://localhost:8080/api/health
```

## 3. Running Database Migrations Manually

```bash
docker compose exec backend alembic upgrade head
```

To roll back one revision if needed:
```bash
docker compose exec backend alembic downgrade -1
```

## 4. Creating Your First Production Super Admin

Do not seed demo accounts in production. Create a real Super Admin directly inside the backend container:
```bash
docker compose exec backend python -c "
from app.database.session import SessionLocal
from app.models.models import User, UserRole
from app.core.security import hash_password
db = SessionLocal()
db.add(User(full_name='Platform Admin', email='admin@yourdomain.edu', password_hash=hash_password('CHANGE_TO_STRONG_PASS'), role=UserRole.SUPER_ADMIN, is_active=True))
db.commit()
print('Super Admin created.')
"
```

## 5. HTTPS / TLS Termination

Place Caddy, Traefik, or a host Nginx + Certbot reverse proxy in front of `APP_PORT` (default `8080`) with `client_max_body_size 50M;` so multi-page handwritten answer uploads succeed over HTTPS.

## 6. Persistent Upload Storage

Uploaded question papers and handwritten answer-sheet images are stored in the named Docker volume `examflow_uploads` (mounted at `/app/uploads`). Files are never exposed publicly; every download passes through FastAPI JWT + ownership authorization.

## 7. Backup & Restore

### Backup PostgreSQL + Uploads
```bash
mkdir -p backups
# Database dump
docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > backups/examflow_db_$(date +%F).sql.gz
# Uploads archive
docker run --rm -v examflow_examflow_uploads:/data -v "$(pwd)/backups":/backup alpine tar czf /backup/examflow_uploads_$(date +%F).tar.gz -C /data .
```

### Restore PostgreSQL
```bash
gunzip -c backups/examflow_db_YYYY-MM-DD.sql.gz | docker compose exec -T db psql -U "$POSTGRES_USER" "$POSTGRES_DB"
```
