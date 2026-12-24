import re
from io import BytesIO
from pathlib import Path
from typing import Tuple
import uuid

from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError
from pypdf import PdfReader

from app.core.config import settings

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png"}
ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png"}
ALLOWED_QUESTION_PAPER_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png"}
ALLOWED_QUESTION_PAPER_MIMES = {"application/pdf", "image/jpeg", "image/png"}



_DANGEROUS_PDF_TOKENS = (b"/JavaScript", b"/JS", b"/Launch")


def _sanitize_original_filename(filename: str, fallback: str) -> str:
    base_name = Path(filename or fallback).name
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", base_name).strip()
    return (cleaned or fallback)[:180]


def _validate_pdf_bytes(content: bytes) -> None:
    if not content.startswith(b"%PDF"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF file header.",
        )
    for token in _DANGEROUS_PDF_TOKENS:
        if token in content:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PDF files containing embedded JavaScript or executable actions are not permitted.",
            )
    try:
        reader = PdfReader(BytesIO(content))
        if len(reader.pages) == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded PDF contains no pages.",
            )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Corrupted or unreadable PDF file.",
        )


def _safe_resolve_path(relative_subpath: str) -> Path:
    """Resolve a path inside UPLOAD_DIR and prevent path traversal."""
    base = settings.upload_path
    target = (base / relative_subpath).resolve()
    if not target.is_relative_to(base):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file path",
        )
    return target


def get_verified_file_path(stored_relative_path: str) -> Path:
    """Return an existing verified file path inside the upload root."""
    path = _safe_resolve_path(stored_relative_path)
    if not path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Stored file not found",
        )
    return path


def delete_stored_file(stored_relative_path: str) -> None:
    """Safely delete a stored file if it exists."""
    try:
        path = _safe_resolve_path(stored_relative_path)
        if path.is_file():
            path.unlink()
    except Exception:
        pass


async def save_question_paper_file(exam_id: int, file: UploadFile) -> dict:
    """Validate and save a PDF or image question paper with randomized filename."""
    original_name = _sanitize_original_filename(file.filename or "", "question_paper.pdf")
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_QUESTION_PAPER_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported question paper format. Allowed: PDF, JPG, JPEG, PNG.",
        )

    content = await file.read()
    max_bytes = settings.MAX_QUESTION_PAPER_SIZE_MB * 1024 * 1024
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Question paper exceeds {settings.MAX_QUESTION_PAPER_SIZE_MB}MB limit.",
        )

    if ext == ".pdf":
        _validate_pdf_bytes(content)
        content_type = "application/pdf"
        out_ext = ".pdf"
        out_bytes = content
    else:
        out_bytes, content_type, out_ext, _, _ = _process_and_validate_image(content, ext)

    stored_name = f"qp_{exam_id}_{uuid.uuid4().hex}{out_ext}"
    rel_path = f"question_papers/{stored_name}"
    dest = _safe_resolve_path(rel_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(out_bytes)

    return {
        "original_filename": original_name,
        "stored_filename": stored_name,
        "file_path": rel_path,
        "content_type": content_type,
        "file_size_bytes": len(out_bytes),
        "file_data": out_bytes,
    }


def _process_and_validate_image(raw_bytes: bytes, ext: str) -> Tuple[bytes, str, str, int, int]:
    """
    Validate image integrity via Pillow, apply EXIF orientation, and compress large images
    while preserving clear handwriting readability.
    """
    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            img.verify()
        with Image.open(BytesIO(raw_bytes)) as img:
            fmt = (img.format or "").upper()
            if fmt not in {"JPEG", "PNG"}:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Only valid JPEG and PNG images are accepted.",
                )

            img = ImageOps.exif_transpose(img)
            max_dim = settings.IMAGE_MAX_DIMENSION
            w, h = img.size
            resized = False
            if max(w, h) > max_dim:
                img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
                w, h = img.size
                resized = True

            # Compress if large (> 1.5MB) or resized, preserving sharp handwriting
            needs_reencode = resized or len(raw_bytes) > 1_500_000
            if needs_reencode:
                buf = BytesIO()
                if fmt == "PNG" and img.mode in ("RGBA", "LA", "P") and len(raw_bytes) <= 3_000_000:
                    img.save(buf, format="PNG", optimize=True)
                    return buf.getvalue(), "image/png", ".png", w, h
                rgb = img.convert("RGB")
                rgb.save(buf, format="JPEG", quality=settings.IMAGE_JPEG_QUALITY, optimize=True)
                return buf.getvalue(), "image/jpeg", ".jpg", w, h

            content_type = "image/png" if fmt == "PNG" else "image/jpeg"
            out_ext = ".png" if fmt == "PNG" else ".jpg"
            return raw_bytes, content_type, out_ext, w, h

    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Corrupted or invalid image file. Please upload a valid JPG or PNG photograph.",
        )


async def save_answer_sheet_image(submission_id: int, file: UploadFile) -> dict:
    """Validate, optimize, and store a handwritten answer-sheet photograph."""
    original_name = _sanitize_original_filename(file.filename or "", "answer_page.jpg")
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file '{original_name}'. Only JPG, JPEG, and PNG images are allowed.",
        )

    content = await file.read()
    max_bytes = settings.MAX_ANSWER_IMAGE_SIZE_MB * 1024 * 1024
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty image file uploaded.")
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Image '{original_name}' exceeds {settings.MAX_ANSWER_IMAGE_SIZE_MB}MB size limit.",
        )

    out_bytes, content_type, out_ext, width, height = _process_and_validate_image(content, ext)
    stored_name = f"sub_{submission_id}_{uuid.uuid4().hex}{out_ext}"
    rel_path = f"answer_sheets/submission_{submission_id}/{stored_name}"
    dest = _safe_resolve_path(rel_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(out_bytes)

    return {
        "original_filename": original_name,
        "stored_filename": stored_name,
        "file_path": rel_path,
        "content_type": content_type,
        "file_size_bytes": len(out_bytes),
        "width": width,
        "height": height,
        "file_data": out_bytes,
    }
