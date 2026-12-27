"""The REST API the extension (and later the website) uses. Every route is scoped to the signed-in user's account."""
import logging
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from .auth import current_user
from .crypto import decrypt
from .db import get_db
from .models import Analysis, Email, GmailAccount, ScanJob, Session, User
from .scanner import _utc, enqueue

log = logging.getLogger(__name__)
router = APIRouter()

RiskClass = Literal["SAFE", "LOW", "MEDIUM", "HIGH", "CRITICAL"]
GmailId = Annotated[str, Path(pattern=r"^[0-9a-f]{10,24}$")]
PAGE = 25


def account(user: User = Depends(current_user), db: DB = Depends(get_db)) -> GmailAccount:
    return db.query(GmailAccount).filter_by(user_id=user.id).one()


def _me(a: GmailAccount) -> dict:
    return {"email": a.email, "connected": a.connected, "auto_scan": a.auto_scan, "scan_new": a.scan_new}


def _email(e: Email) -> dict:
    return {"gmail_id": e.gmail_id, "from_name": e.from_name, "from_addr": e.from_addr, "subject": e.subject,
            "sent_at": _utc(e.sent_at).isoformat() if e.sent_at else None}


def _item(e: Email, an: Analysis) -> dict:
    return {**_email(e), "score": an.score, "risk_class": an.risk_class, "about": (an.summary or {}).get("about")}


def _analysis(an: Analysis) -> dict:
    return {"score": an.score, "risk_class": an.risk_class, "evidence": an.evidence, "auth": an.auth,
            "summary": an.summary, "recommended_action": an.recommended_action,
            "analysed_at": an.created_at.isoformat() if an.created_at else None}


@router.get("/me")
def me(a: GmailAccount = Depends(account)):
    return _me(a)


class SettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    auto_scan: bool | None = None
    scan_new: bool | None = None


@router.patch("/settings")
def update_settings(body: SettingsIn, a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(a, k, v)
    db.commit()
    return _me(a)


def _job(db: DB, a: GmailAccount) -> ScanJob | None:
    return db.query(ScanJob).filter_by(account_id=a.id).one_or_none()


def _job_out(j: ScanJob | None) -> dict | None:
    return None if not j else {"listed": j.listed, "total_estimate": j.total_estimate, "paused": j.paused, "finished": j.finished}


@router.post("/scan/backfill/{action}")
def backfill(action: Literal["start", "pause", "resume"], a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    j = _job(db, a)
    if action == "start":
        if not j:
            j = ScanJob(account_id=a.id)
            db.add(j)
        j.paused = False
    elif not j:
        raise HTTPException(404, "No mailbox scan has been started")
    else:
        j.paused = action == "pause"
    db.commit()
    return _job_out(j)


@router.get("/scan/status")
def scan_status(a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    by_status = dict(db.execute(select(Email.status, func.count()).filter_by(account_id=a.id).group_by(Email.status)).all())
    by_class = dict(db.execute(select(Analysis.risk_class, func.count()).join(Email, Email.id == Analysis.email_id)
                               .where(Email.account_id == a.id, Email.status == "done").group_by(Analysis.risk_class)).all())
    return {
        "total": sum(by_status.values()),
        **{s: by_status.get(s, 0) for s in ("queued", "scanning", "done", "failed")},
        "high": by_class.get("HIGH", 0),
        "critical": by_class.get("CRITICAL", 0),
        "last_sync_at": a.last_sync_at.isoformat() if a.last_sync_at else None,
        "backfill": _job_out(_job(db, a)),
    }


def _done(db: DB, a: GmailAccount):
    return (select(Email, Analysis).join(Analysis, Analysis.email_id == Email.id)
            .where(Email.account_id == a.id, Email.status == "done")
            .order_by(Email.sent_at.desc().nulls_last(), Email.id.desc()))


@router.get("/emails")
def list_emails(risk: RiskClass | None = None, page: int = Query(1, ge=1, le=1000),
                a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    q = _done(db, a)
    if risk:
        q = q.where(Analysis.risk_class == risk)
    rows = db.execute(q.offset((page - 1) * PAGE).limit(PAGE + 1)).all()
    return {"items": [_item(e, an) for e, an in rows[:PAGE]], "page": page, "has_more": len(rows) > PAGE}


@router.get("/emails/latest")
def latest(a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    row = db.execute(_done(db, a).limit(1)).first()
    return _item(*row) if row else None


def _detail(db: DB, e: Email, a: GmailAccount) -> dict:
    an = db.query(Analysis).filter_by(email_id=e.id).one_or_none() if e.status == "done" else None
    return {"status": e.status, "error": e.error, "email": _email(e) if e.status == "done" else None,
            "analysis": _analysis(an) if an else None, "connected": a.connected}


@router.get("/emails/by-gmail-id/{gmail_id}")
def email_by_gmail_id(gmail_id: GmailId, a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    e = db.query(Email).filter_by(account_id=a.id, gmail_id=gmail_id).one_or_none()
    if not e:
        # The scanner's Gmail fetch is what proves the id belongs to this mailbox.
        enqueue(db, a.id, [gmail_id])
        e = db.query(Email).filter_by(account_id=a.id, gmail_id=gmail_id).one()
    return _detail(db, e, a)


class ThreadsIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    thread_ids: list[Annotated[str, Field(pattern=r"^[0-9a-f]{10,24}$")]] = Field(max_length=100)


@router.post("/emails/by-thread-ids")
def by_thread_ids(body: ThreadsIn, a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    """Inbox badges: for each scanned thread, its riskiest email. Unscanned threads are left out."""
    out: dict[str, dict] = {}
    rows = db.execute(_done(db, a).where(Email.thread_id.in_(set(body.thread_ids)))).all()
    for e, an in rows:
        if e.thread_id not in out or an.score > out[e.thread_id]["score"]:
            top = sorted(an.evidence or [], key=lambda f: -f.get("weight", 0))[:3]
            out[e.thread_id] = {"score": an.score, "risk_class": an.risk_class, "reasons": [f["title"] for f in top]}
    return out


@router.post("/emails/by-gmail-id/{gmail_id}/rescan")
def rescan(gmail_id: GmailId, a: GmailAccount = Depends(account), db: DB = Depends(get_db)):
    e = db.query(Email).filter_by(account_id=a.id, gmail_id=gmail_id).one_or_none()
    if not e:
        enqueue(db, a.id, [gmail_id])
        e = db.query(Email).filter_by(account_id=a.id, gmail_id=gmail_id).one()
    e.status, e.attempts, e.error = "queued", 0, None
    db.commit()
    return _detail(db, e, a)


@router.delete("/account", status_code=204)
def delete_account(user: User = Depends(current_user), db: DB = Depends(get_db)):
    a = db.query(GmailAccount).filter_by(user_id=user.id).one_or_none()
    if a:
        try:
            httpx.post("https://oauth2.googleapis.com/revoke", data={"token": decrypt(a.refresh_token_enc)}, timeout=10)
        except Exception as exc:  # deletion must not depend on Google being reachable
            log.warning("token revoke failed: %s", exc)
        email_ids = select(Email.id).where(Email.account_id == a.id)
        db.query(Analysis).filter(Analysis.email_id.in_(email_ids)).delete(synchronize_session=False)
        db.query(Email).filter_by(account_id=a.id).delete()
        db.query(ScanJob).filter_by(account_id=a.id).delete()
        db.delete(a)
    db.query(Session).filter_by(user_id=user.id).delete()
    db.delete(user)
    db.commit()
    return Response(status_code=204)
