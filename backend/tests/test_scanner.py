import httpx
import pytest
import respx

from originx import scanner
from originx.gmail import GmailAuthRevoked, GmailClient, GmailNotFound, GmailRateLimited, HistoryExpired
from originx.models import Analysis, Email, ScanJob
from tests.conftest import FakeGmail
from tests.fixtures import FIXTURES

NO_AI = lambda *_: None  # noqa: E731


@pytest.fixture
def acct(login):
    return login()[1]


def _ids(n, start=0):
    return [f"{i:016x}" for i in range(start, start + n)]


def _fill(g, n):
    for i in _ids(n):
        g.add(i)


def _count(db, **kw):
    return db.query(Email).filter_by(**kw).count()


def test_backfill_enqueues_each_message_once(db, acct, gmail):
    _fill(gmail, 250)
    db.add(ScanJob(account_id=acct.id))
    db.commit()
    for _ in range(5):
        scanner.backfill_step(db, acct, gmail)
    assert _count(db) == 250
    job = db.query(ScanJob).one()
    assert job.finished and job.listed == 250 and job.total_estimate == 250
    scanner.backfill_step(db, acct, gmail)
    assert _count(db) == 250


def test_backfill_pause_and_resume(db, acct, gmail):
    _fill(gmail, 250)
    db.add(ScanJob(account_id=acct.id))
    db.commit()
    scanner.backfill_step(db, acct, gmail)
    job = db.query(ScanJob).one()
    job.paused = True
    db.commit()
    scanner.backfill_step(db, acct, gmail)
    assert _count(db) == 100
    job.paused = False
    db.commit()
    scanner.backfill_step(db, acct, gmail)
    assert _count(db) == 200
    assert gmail.calls[-1][1] == "100"  # resumed from the saved page token


def test_no_job_no_backfill(db, acct, gmail):
    _fill(gmail, 5)
    scanner.backfill_step(db, acct, gmail)
    assert _count(db) == 0


def test_process_queue_analyses(db, acct, gmail):
    gmail.add("aa01", FIXTURES["phishing"])
    db.add(Email(account_id=acct.id, gmail_id="aa01"))
    db.commit()
    assert scanner.process_queue(db, acct, gmail, ai=NO_AI) == 1
    e = db.query(Email).one()
    assert e.status == "done" and e.from_addr == "security@paypa1-alerts.com" and e.subject
    a = db.query(Analysis).one()
    assert a.email_id == e.id and a.score >= 61 and a.risk_class in {"HIGH", "CRITICAL"}


def test_process_queue_batch_limit(db, acct, gmail):
    _fill(gmail, 15)
    for i in _ids(15):
        db.add(Email(account_id=acct.id, gmail_id=i))
    db.commit()
    assert scanner.process_queue(db, acct, gmail, ai=NO_AI) == 10
    assert _count(db, status="queued") == 5


def test_rescan_replaces_analysis(db, acct, gmail):
    gmail.add("aa01")
    db.add(Email(account_id=acct.id, gmail_id="aa01"))
    db.commit()
    scanner.process_queue(db, acct, gmail, ai=NO_AI)
    db.query(Email).update({"status": "queued"})
    db.commit()
    scanner.process_queue(db, acct, gmail, ai=NO_AI)
    assert db.query(Analysis).count() == 1


def test_failure_retries_then_fails(db, acct, gmail):
    gmail.add("aa01")
    gmail.fail_get["aa01"] = RuntimeError("boom")
    db.add(Email(account_id=acct.id, gmail_id="aa01"))
    db.commit()
    for expected in ("queued", "queued", "failed"):
        scanner.process_queue(db, acct, gmail, ai=NO_AI)
        assert db.query(Email).one().status == expected
    e = db.query(Email).one()
    assert e.attempts == 3 and "boom" in e.error


def test_unknown_message_fails_immediately(db, acct, gmail):
    db.add(Email(account_id=acct.id, gmail_id="dead"))
    db.commit()
    scanner.process_queue(db, acct, gmail, ai=NO_AI)
    e = db.query(Email).one()
    assert e.status == "failed" and e.error == "Not found in your mailbox"


def test_poll_new_first_run_stores_history_id(db, acct, gmail):
    scanner.poll_new(db, acct, gmail)
    assert acct.history_id == "100" and acct.last_sync_at is not None
    assert _count(db) == 0


def test_poll_new_enqueues_new_mail(db, acct, gmail):
    scanner.poll_new(db, acct, gmail)
    gmail.add("bb01", new=True)
    gmail.add("bb02", new=True)
    scanner.poll_new(db, acct, gmail)
    assert _count(db) == 2 and acct.history_id == "101"


def test_poll_new_respects_setting(db, acct, gmail):
    acct.scan_new = False
    scanner.poll_new(db, acct, gmail)
    assert gmail.calls == []


def test_history_expired_falls_back_without_duplicates(db, acct, gmail):
    _fill(gmail, 3)
    acct.history_id = "5"
    db.add(Email(account_id=acct.id, gmail_id=_ids(1)[0]))
    db.commit()
    gmail.history_error = HistoryExpired()
    scanner.poll_new(db, acct, gmail)
    assert _count(db) == 3
    assert ("list", None, "newer_than:7d") in gmail.calls
    assert acct.history_id == "100"


def test_tick_marks_revoked_account_disconnected(db, acct):
    g = FakeGmail()
    g.history_error = GmailAuthRevoked()
    acct.history_id = "1"
    db.commit()
    scanner.tick(lambda: db, lambda a: g, ai=NO_AI)
    assert acct.connected is False
    g.calls.clear()
    scanner.tick(lambda: db, lambda a: g, ai=NO_AI)
    assert g.calls == []


def test_tick_skips_auto_scan_off(db, acct):
    g = FakeGmail()
    acct.auto_scan = False
    db.commit()
    scanner.tick(lambda: db, lambda a: g, ai=NO_AI)
    assert g.calls == []


def test_tick_rate_limit_keeps_account_connected(db, acct):
    g = FakeGmail()
    g.history_error = GmailRateLimited()
    acct.history_id = "1"
    db.commit()
    scanner.tick(lambda: db, lambda a: g, ai=NO_AI)
    assert acct.connected is True


def test_reset_stuck_scanning(db, acct):
    db.add(Email(account_id=acct.id, gmail_id="x1", status="scanning"))
    db.commit()
    scanner.reset_stuck(db)
    assert db.query(Email).one().status == "queued"


# --- real client, HTTP mocked -------------------------------------------------

API = "https://gmail.googleapis.com/gmail/v1/users/me"


def _client():
    return GmailClient("refresh", sleep=lambda s: None)


@respx.mock
def test_client_refreshes_and_lists():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "at", "expires_in": 3600}))
    route = respx.get(f"{API}/messages").mock(return_value=httpx.Response(200, json={
        "messages": [{"id": "a1"}, {"id": "a2"}], "nextPageToken": "p2", "resultSizeEstimate": 40}))
    assert _client().list_ids(None, q="in:inbox") == (["a1", "a2"], "p2", 40)
    req = route.calls.last.request
    assert req.headers["Authorization"] == "Bearer at" and req.url.params["maxResults"] == "100"


@respx.mock
def test_client_invalid_grant_is_revoked():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(400, json={"error": "invalid_grant"}))
    with pytest.raises(GmailAuthRevoked):
        _client().profile_history_id()


@respx.mock
def test_client_history_404_is_expired():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "at"}))
    respx.get(f"{API}/history").mock(return_value=httpx.Response(404))
    with pytest.raises(HistoryExpired):
        _client().history("1")


@respx.mock
def test_client_message_404_is_not_found():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "at"}))
    respx.get(f"{API}/messages/zz").mock(return_value=httpx.Response(404))
    with pytest.raises(GmailNotFound):
        _client().get("zz")


@respx.mock
def test_client_retries_then_rate_limited():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "at"}))
    route = respx.get(f"{API}/profile").mock(return_value=httpx.Response(429))
    with pytest.raises(GmailRateLimited):
        _client().profile_history_id()
    assert route.call_count == 3


@respx.mock
def test_client_history_skips_drafts_and_sent():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "at"}))
    respx.get(f"{API}/history").mock(return_value=httpx.Response(200, json={"historyId": "9", "history": [
        {"messagesAdded": [{"message": {"id": "m1", "labelIds": ["INBOX", "UNREAD"]}}]},
        {"messagesAdded": [{"message": {"id": "m2", "labelIds": ["DRAFT"]}}]},
        {"messagesAdded": [{"message": {"id": "m3", "labelIds": ["SENT"]}}]},
    ]}))
    assert _client().history("1") == (["m1"], "9")


@respx.mock
def test_client_only_uses_get_on_gmail():
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "at"}))
    respx.get(f"{API}/profile").mock(return_value=httpx.Response(200, json={"historyId": "5"}))
    c = _client()
    c.profile_history_id()
    assert all(call.request.method == "GET" for call in respx.calls if "gmail.googleapis.com" in str(call.request.url))
