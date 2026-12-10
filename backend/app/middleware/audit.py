import logging
from contextvars import ContextVar
from typing import Iterable, Optional, Tuple

from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..models.application import AuditLog

logger = logging.getLogger("audit")

# Set once per request by the middleware in main.py so every log_action call
# records the client IP without each route having to pass it.
_request_ip: ContextVar[Optional[str]] = ContextVar("request_ip", default=None)


def set_request_ip(ip: Optional[str]) -> None:
    _request_ip.set(ip)


def _clip(value: Optional[str], n: int) -> Optional[str]:
    if value is None:
        return None
    # strip control characters to prevent log forging
    value = "".join(ch for ch in str(value) if ch.isprintable())
    return value[:n]


def log_action(user: str, action: str, record: str = None, detail: str = None, ip: str = None):
    """Write an audit entry using its own DB session. Never raises into the caller.
    Do NOT pass national IDs, phone numbers, passwords or tokens in `detail`."""
    db: Session = SessionLocal()
    try:
        db.add(AuditLog(user=_clip(user, 100), action=_clip(action, 200),
                        record=_clip(record, 100), detail=_clip(detail, 500),
                        ip_address=_clip(ip or _request_ip.get(), 64)))
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to write audit log entry: %s", action)
    finally:
        db.close()


def log_actions(user: str, entries: Iterable[Tuple[str, Optional[str], Optional[str]]],
                ip: str = None):
    """Write MANY audit entries (action, record, detail) in ONE session and ONE commit.
    Used by bulk actions so 500 audit rows don't need 500 separate connections.
    Never raises into the caller."""
    db: Session = SessionLocal()
    try:
        ip_val = _clip(ip or _request_ip.get(), 64)
        rows = [AuditLog(user=_clip(user, 100), action=_clip(action, 200),
                         record=_clip(record, 100), detail=_clip(detail, 500),
                         ip_address=ip_val)
                for action, record, detail in entries]
        if rows:
            db.add_all(rows)
            db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to write bulk audit log entries")
    finally:
        db.close()