from datetime import datetime, timezone
import re
from typing import Optional
from urllib.parse import quote


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    """Ensure a datetime is timezone-aware in UTC (SQLite returns naive datetimes)."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def content_disposition_header(filename: str, disposition: str = "inline") -> str:
    """Build an RFC 5987 Latin-1-safe Content-Disposition header for Unicode filenames."""
    raw = (filename or "file").replace("\r", "").replace("\n", "").replace('"', "'")
    ascii_fallback = raw.encode("ascii", "ignore").decode("ascii")
    stem, dot, ext = raw.rpartition(".")
    if not dot or not re.fullmatch(r"[A-Za-z0-9]{1,8}", ext):
        stem, dot, ext = raw, "", ""
    ascii_stem = re.sub(r"[^\w\- ]+", "_", stem.encode("ascii", "ignore").decode("ascii")).strip(" ._")
    if not ascii_stem:
        ascii_stem = "file"
    ascii_fallback = f"{ascii_stem}.{ext}" if ext else ascii_stem
    encoded = quote(raw, safe="")
    return f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded}'
