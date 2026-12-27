from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import httpx
import respx

from originx.crypto import decrypt
from originx.models import GmailAccount, Session, User

REDIRECT = "https://testextid.chromiumapp.org/cb"


def _start(client, redirect=REDIRECT):
    return client.get("/auth/google/start", params={"redirect_uri": redirect}, follow_redirects=False)


def test_start_rejects_foreign_redirect(client):
    assert _start(client, "https://evil.example/cb").status_code == 400
    assert _start(client, "https://otherext.chromiumapp.org/cb").status_code == 400


def test_start_redirects_to_google_with_readonly_scope(client):
    r = _start(client)
    assert r.status_code == 302
    q = parse_qs(urlparse(r.headers["location"]).query)
    assert q["scope"] == ["openid email https://www.googleapis.com/auth/gmail.readonly"]
    assert q["access_type"] == ["offline"] and q["prompt"] == ["consent"]
    assert q["redirect_uri"] == ["http://testserver/auth/google/callback"]


def test_callback_state_mismatch(client):
    _start(client)
    r = client.get("/auth/google/callback", params={"code": "c", "state": "wrong"}, follow_redirects=False)
    assert r.status_code == 400


def test_callback_without_start_cookie(client):
    r = client.get("/auth/google/callback", params={"code": "c", "state": "x"}, follow_redirects=False)
    assert r.status_code == 400


@respx.mock
def test_callback_happy_path(client, db):
    state = parse_qs(urlparse(_start(client).headers["location"]).query)["state"][0]
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={
        "access_token": "at", "refresh_token": "rt-secret", "id_token": "idt", "expires_in": 3600}))
    respx.get("https://oauth2.googleapis.com/tokeninfo").mock(return_value=httpx.Response(200, json={
        "aud": "test-client", "sub": "g-123", "email": "me@gmail.com", "email_verified": "true"}))
    r = client.get("/auth/google/callback", params={"code": "c", "state": state}, follow_redirects=False)
    assert r.status_code == 302
    loc = r.headers["location"]
    assert loc.startswith(REDIRECT + "#token=")
    token = loc.split("#token=")[1]
    u = db.query(User).one()
    a = db.query(GmailAccount).one()
    assert u.email == "me@gmail.com" and a.connected
    assert a.refresh_token_enc != "rt-secret" and decrypt(a.refresh_token_enc) == "rt-secret"
    assert db.query(Session).one().token_hash != token
    assert client.get("/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200


@respx.mock
def test_callback_rejects_wrong_audience(client):
    state = parse_qs(urlparse(_start(client).headers["location"]).query)["state"][0]
    respx.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={
        "access_token": "at", "refresh_token": "rt", "id_token": "idt"}))
    respx.get("https://oauth2.googleapis.com/tokeninfo").mock(return_value=httpx.Response(200, json={
        "aud": "someone-else", "sub": "g", "email": "x@gmail.com", "email_verified": "true"}))
    r = client.get("/auth/google/callback", params={"code": "c", "state": state}, follow_redirects=False)
    assert r.status_code == 400


def test_missing_and_bad_token(client):
    assert client.get("/me").status_code == 401
    assert client.get("/me", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_expired_session(client, db, login):
    h, _ = login()
    db.query(Session).update({"expires_at": datetime.now(timezone.utc) - timedelta(seconds=1)})
    db.commit()
    assert client.get("/me", headers=h).status_code == 401


def test_logout(client, login):
    h, _ = login()
    assert client.post("/auth/logout", headers=h).status_code == 204
    assert client.get("/me", headers=h).status_code == 401
