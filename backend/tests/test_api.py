from datetime import datetime, timezone

import httpx
import respx

from originx.models import Analysis, Email, GmailAccount, ScanJob, Session, User

GID = "18c0000000000aaa"


def _seed(db, acct, gid, cls="SAFE", score=5, status="done", minute=0):
    e = Email(account_id=acct.id, gmail_id=gid, status=status, from_name="A", from_addr="a@x.com",
              subject=f"s-{gid}", sent_at=datetime(2026, 12, 19, 9, minute, tzinfo=timezone.utc))
    db.add(e)
    db.flush()
    if status == "done":
        db.add(Analysis(email_id=e.id, score=score, risk_class=cls, evidence=[], auth={"spf": "pass", "dkim": "pass", "dmarc": "pass"},
                        summary={"about": f"about {gid}"}, recommended_action="ok", engine_version="1"))
    db.commit()
    return e


def test_me(client, login):
    h, _ = login()
    assert client.get("/me", headers=h).json() == {"email": "u1@gmail.com", "connected": True, "auto_scan": True, "scan_new": True}


def test_settings_patch(client, login, db):
    h, a = login()
    r = client.patch("/settings", headers=h, json={"auto_scan": False})
    assert r.status_code == 200 and r.json()["auto_scan"] is False and r.json()["scan_new"] is True
    assert client.patch("/settings", headers=h, json={"auto_scan": "yes please"}).status_code == 422


def test_backfill_controls(client, login, db):
    h, a = login()
    assert client.post("/scan/backfill/start", headers=h).status_code == 200
    assert db.query(ScanJob).one().paused is False
    client.post("/scan/backfill/pause", headers=h)
    assert db.query(ScanJob).one().paused is True
    client.post("/scan/backfill/resume", headers=h)
    assert db.query(ScanJob).one().paused is False
    client.post("/scan/backfill/start", headers=h)
    assert db.query(ScanJob).count() == 1


def test_resume_without_job_is_404(client, login):
    h, _ = login()
    assert client.post("/scan/backfill/resume", headers=h).status_code == 404


def test_status_counts(client, login, db):
    h, a = login()
    _seed(db, a, "1" * 16, "HIGH", 70)
    _seed(db, a, "2" * 16, "CRITICAL", 90)
    _seed(db, a, "3" * 16, "SAFE", 3)
    _seed(db, a, "4" * 16, status="queued")
    _seed(db, a, "5" * 16, status="failed")
    s = client.get("/scan/status", headers=h).json()
    assert {k: s[k] for k in ("total", "queued", "scanning", "done", "failed", "high", "critical")} == \
        {"total": 5, "queued": 1, "scanning": 0, "done": 3, "failed": 1, "high": 1, "critical": 1}
    assert s["backfill"] is None


def test_list_filter_and_paging(client, login, db):
    h, a = login()
    for i in range(30):
        _seed(db, a, f"{i:016x}", "HIGH" if i % 2 else "SAFE", 70 if i % 2 else 1, minute=i)
    _seed(db, a, "f" * 16, status="queued")
    r = client.get("/emails", headers=h).json()
    assert len(r["items"]) == 25 and r["has_more"] and r["page"] == 1
    assert r["items"][0]["gmail_id"] == f"{29:016x}"  # newest first
    assert r["items"][0]["sent_at"] == "2026-12-19T09:29:00+00:00"  # with its zone, or browsers read it as local time
    assert set(r["items"][0]) == {"gmail_id", "from_name", "from_addr", "subject", "sent_at", "score", "risk_class", "about"}
    assert len(client.get("/emails?page=2", headers=h).json()["items"]) == 5
    high = client.get("/emails?risk=HIGH", headers=h).json()["items"]
    assert len(high) == 15 and {i["risk_class"] for i in high} == {"HIGH"}
    assert client.get("/emails?risk=NOPE", headers=h).status_code == 422


def test_latest(client, login, db):
    h, a = login()
    assert client.get("/emails/latest", headers=h).json() is None
    _seed(db, a, "1" * 16, minute=1)
    _seed(db, a, "2" * 16, minute=2)
    assert client.get("/emails/latest", headers=h).json()["gmail_id"] == "2" * 16


def test_by_gmail_id_done(client, login, db):
    h, a = login()
    _seed(db, a, GID, "HIGH", 75)
    r = client.get(f"/emails/by-gmail-id/{GID}", headers=h).json()
    assert r["status"] == "done" and r["analysis"]["score"] == 75 and r["email"]["subject"] == f"s-{GID}"


def test_by_gmail_id_unknown_is_queued_without_analysis(client, login, db):
    h, a = login()
    r = client.get(f"/emails/by-gmail-id/{GID}", headers=h).json()
    assert r == {"status": "queued", "error": None, "email": None, "analysis": None, "connected": True}
    assert db.query(Email).filter_by(account_id=a.id, gmail_id=GID).one().status == "queued"


def test_by_gmail_id_rejects_bad_id(client, login):
    h, _ = login()
    assert client.get("/emails/by-gmail-id/not-an-id!", headers=h).status_code == 422


def test_no_analysis_unless_done(client, login, db):
    h, a = login()
    e = _seed(db, a, GID, "HIGH", 75)
    e.status = "scanning"
    db.commit()
    r = client.get(f"/emails/by-gmail-id/{GID}", headers=h).json()
    assert r["status"] == "scanning" and r["analysis"] is None


def test_rescan(client, login, db):
    h, a = login()
    e = _seed(db, a, GID, status="failed")
    e.attempts, e.error = 3, "boom"
    db.commit()
    assert client.post(f"/emails/by-gmail-id/{GID}/rescan", headers=h).json()["status"] == "queued"
    db.refresh(e)
    assert e.status == "queued" and e.attempts == 0 and e.error is None


def test_users_are_isolated(client, login, db):
    ha, a = login("a")
    hb, b = login("b")
    _seed(db, a, GID, "CRITICAL", 95)
    assert client.get("/emails", headers=hb).json()["items"] == []
    r = client.get(f"/emails/by-gmail-id/{GID}", headers=hb).json()
    assert r["status"] == "queued" and r["analysis"] is None
    assert client.get("/scan/status", headers=hb).json()["critical"] == 0


@respx.mock
def test_delete_account(client, login, db):
    from originx.crypto import encrypt

    h, a = login()
    a.refresh_token_enc = encrypt("rt")
    db.add(ScanJob(account_id=a.id))
    db.commit()
    _seed(db, a, GID)
    revoke = respx.post("https://oauth2.googleapis.com/revoke").mock(return_value=httpx.Response(200))
    assert client.delete("/account", headers=h).status_code == 204
    assert revoke.called and b"token=rt" in revoke.calls.last.request.content
    for m in (User, GmailAccount, Session, Email, Analysis, ScanJob):
        assert db.query(m).count() == 0
    assert client.get("/me", headers=h).status_code == 401


@respx.mock
def test_delete_account_still_deletes_if_revoke_fails(client, login, db):
    h, _ = login()
    respx.post("https://oauth2.googleapis.com/revoke").mock(side_effect=httpx.ConnectError("down"))
    assert client.delete("/account", headers=h).status_code == 204
    assert db.query(User).count() == 0


def test_by_thread_ids_reports_riskiest_scanned_email(client, login, db):
    h, a = login()
    safe = _seed(db, a, "18c0000000000b01", "SAFE", 0)
    bad = _seed(db, a, "18c0000000000b02", "HIGH", 70, minute=1)
    bad_an = db.query(Analysis).filter_by(email_id=bad.id).one()
    bad_an.evidence = [{"code": "URGENCY", "title": "Pressure to act fast", "evidence": "", "weight": 10, "hard": False},
                       {"code": "CREDENTIAL_REQUEST", "title": "Asks for login details", "evidence": "", "weight": 30, "hard": False}]
    safe.thread_id = bad.thread_id = "18c0000000000b01"
    queued = _seed(db, a, "18c0000000000c01", status="queued")
    queued.thread_id = "18c0000000000c01"
    db.commit()
    r = client.post("/emails/by-thread-ids", headers=h, json={"thread_ids": ["18c0000000000b01", "18c0000000000c01", "18c0000000000d01"]}).json()
    assert r == {"18c0000000000b01": {"score": 70, "risk_class": "HIGH", "reasons": ["Asks for login details", "Pressure to act fast"]}}


def test_by_thread_ids_is_scoped_to_account(client, login, db):
    _, other = login("u2@gmail.com")
    e = _seed(db, other, "18c0000000000e01", "CRITICAL", 95)
    e.thread_id = "18c0000000000e01"
    db.commit()
    h, _ = login()
    assert client.post("/emails/by-thread-ids", headers=h, json={"thread_ids": ["18c0000000000e01"]}).json() == {}


def test_by_thread_ids_validates_input(client, login):
    h, _ = login()
    assert client.post("/emails/by-thread-ids", headers=h, json={"thread_ids": ["bad!"]}).status_code == 422
    assert client.post("/emails/by-thread-ids", headers=h, json={"thread_ids": ["18c0000000000e01"] * 101}).status_code == 422
