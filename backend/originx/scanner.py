"""Background mailbox scanning: backfill, new-mail polling and the analysis queue."""
import asyncio
import contextlib
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert  # shortcut: SQLite-only upsert; switch to the postgresql dialect if the DB moves
from sqlalchemy.orm import Session as DB

from .ai import summarize
from .crypto import decrypt
from .engine import analyze
from .gmail import GmailAuthRevoked, GmailClient, GmailNotFound, GmailRateLimited, HistoryExpired
from .models import Analysis, Email, GmailAccount, ScanJob
from .parsing import parse_message

log = logging.getLogger(__name__)

BACKFILL_QUERY = "-in:sent -in:drafts -in:chats"
BATCH = 10
MAX_ATTEMPTS = 3
POLL_EVERY = timedelta(seconds=60)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _utc(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=timezone.utc) if dt and not dt.tzinfo else dt


def enqueue(db: DB, account_id: int, ids: list[str]) -> None:
    """Insert queued rows, silently skipping ids already known for this account."""
    if ids:
        db.execute(insert(Email).values([{"account_id": account_id, "gmail_id": i, "status": "queued"} for i in ids])
                   .on_conflict_do_nothing(index_elements=["account_id", "gmail_id"]))
    db.commit()


def backfill_step(db: DB, account: GmailAccount, client) -> None:
    job = db.query(ScanJob).filter_by(account_id=account.id).one_or_none()
    if not job or job.paused or job.finished:
        return
    ids, nxt, estimate = client.list_ids(job.page_token, q=BACKFILL_QUERY)
    enqueue(db, account.id, ids)
    job.listed += len(ids)
    job.total_estimate = max(estimate, job.listed)
    job.page_token = nxt
    job.finished = nxt is None
    db.commit()


def process_queue(db: DB, account: GmailAccount, client, limit: int = BATCH, ai=summarize) -> int:
    emails = db.scalars(select(Email).filter_by(account_id=account.id, status="queued")
                        .order_by(Email.id.desc()).limit(limit)).all()
    for e in emails:
        e.status = "scanning"
        db.commit()
        try:
            p = parse_message(client.get(e.gmail_id))
            result = analyze(p, ai=ai)
        except (GmailAuthRevoked, GmailRateLimited):
            e.status = "queued"
            db.commit()
            raise
        except GmailNotFound:
            e.status, e.error = "failed", "Not found in your mailbox"
            db.commit()
            continue
        except Exception as exc:  # one bad email must not stop the queue
            log.exception("analysis failed for %s", e.gmail_id)
            e.attempts += 1
            e.error = str(exc)[:500]
            e.status = "failed" if e.attempts >= MAX_ATTEMPTS else "queued"
            db.commit()
            continue
        e.thread_id, e.from_name, e.from_addr, e.reply_to = p.thread_id, p.from_name, p.from_addr, p.reply_to
        e.subject, e.sent_at, e.snippet = p.subject, p.sent_at, p.snippet
        db.query(Analysis).filter_by(email_id=e.id).delete()
        db.add(Analysis(email_id=e.id, score=result.score, risk_class=result.risk_class, evidence=result.evidence,
                        auth=result.auth, summary=result.summary, recommended_action=result.recommended_action,
                        engine_version=result.engine_version))
        e.status, e.error = "done", None
        db.commit()
    return len(emails)


def poll_new(db: DB, account: GmailAccount, client) -> None:
    if not account.scan_new:
        return
    if account.history_id is None:
        account.history_id = client.profile_history_id()
    else:
        try:
            ids, account.history_id = client.history(account.history_id)
        except HistoryExpired:
            ids, _, _ = client.list_ids(None, q="newer_than:7d")
            account.history_id = client.profile_history_id()
        enqueue(db, account.id, ids)
    account.last_sync_at = _now()
    db.commit()


def reset_stuck(db: DB) -> None:
    db.query(Email).filter_by(status="scanning").update({"status": "queued"})
    db.commit()


def _client_for(account: GmailAccount) -> GmailClient:
    return GmailClient(decrypt(account.refresh_token_enc))


def tick(db_factory, client_factory=_client_for, ai=summarize) -> int:
    processed = 0
    with contextlib.closing(db_factory()) as db:
        for account in db.query(GmailAccount).filter_by(connected=True).all():
            client = client_factory(account)
            try:
                last = _utc(account.last_sync_at)
                if account.auto_scan and (last is None or _now() - last >= POLL_EVERY):
                    poll_new(db, account, client)
                # Emails the user opened or rescanned are queued on demand and always get processed.
                processed += process_queue(db, account, client, ai=ai)
                if account.auto_scan:
                    backfill_step(db, account, client)
            except GmailAuthRevoked:
                log.warning("Gmail access revoked for account %s", account.id)
                account.connected = False
                db.commit()
            except GmailRateLimited as exc:
                log.warning("Gmail rate limited for account %s: %s", account.id, exc)
            except Exception:
                log.exception("scan tick failed for account %s", account.id)
                db.rollback()
    return processed


async def run_forever() -> None:
    from .db import get_sessionmaker

    sm = get_sessionmaker()
    with sm() as db:
        reset_stuck(db)
    while True:
        try:
            n = await asyncio.to_thread(tick, sm)
        except Exception:
            log.exception("scanner tick crashed")
            n = 0
        await asyncio.sleep(2 if n else 30)
