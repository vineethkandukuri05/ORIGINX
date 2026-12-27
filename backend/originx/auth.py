"""Google OAuth (server-side, offline access) and ORIGINX session tokens."""
import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode, urlparse

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import RedirectResponse, Response
from sqlalchemy.orm import Session as DB

from .config import get_settings
from .crypto import encrypt
from .db import get_db
from .models import GmailAccount, Session, User

router = APIRouter(prefix="/auth")

SCOPE = "openid email https://www.googleapis.com/auth/gmail.readonly"
GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_TOKENINFO = "https://oauth2.googleapis.com/tokeninfo"
COOKIE = "ox_oauth"
STATE_TTL = 600
SESSION_DAYS = 30


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)  # SQLite drops tzinfo


def create_session(db: DB, user: User) -> str:
    token = secrets.token_urlsafe(32)
    db.add(Session(user_id=user.id, token_hash=_hash(token),
                   expires_at=datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)))
    db.commit()
    return token


def _session(db: DB, authorization: str | None) -> Session:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Not signed in")
    s = db.query(Session).filter_by(token_hash=_hash(authorization[7:])).one_or_none()
    if not s or _utc(s.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(401, "Session expired")
    return s


def current_user(authorization: str | None = Header(None), db: DB = Depends(get_db)) -> User:
    return db.get(User, _session(db, authorization).user_id)


def _allowed_redirect(uri: str) -> bool:
    u = urlparse(uri)
    ext_id = get_settings().extension_origin.removeprefix("chrome-extension://").strip("/")
    if u.scheme != "https" or not (u.hostname or "").endswith(".chromiumapp.org"):
        return False
    return bool(ext_id) and u.hostname == f"{ext_id}.chromiumapp.org"


def _callback_url() -> str:
    return get_settings().backend_url.rstrip("/") + "/auth/google/callback"


@router.get("/google/start")
def google_start(redirect_uri: str):
    if not _allowed_redirect(redirect_uri):
        raise HTTPException(400, "Sign-in refused: EXTENSION_ORIGIN must be set on the server and match this extension")
    s = get_settings()
    state = secrets.token_urlsafe(24)
    params = {"client_id": s.google_client_id, "redirect_uri": _callback_url(), "response_type": "code",
              "scope": SCOPE, "access_type": "offline", "prompt": "consent", "state": state,
              "include_granted_scopes": "false"}
    resp = RedirectResponse(f"{GOOGLE_AUTH}?{urlencode(params)}", status_code=302)
    blob = Fernet(s.fernet_key.encode()).encrypt(json.dumps({"state": state, "redirect_uri": redirect_uri}).encode())
    resp.set_cookie(COOKIE, blob.decode(), max_age=STATE_TTL, httponly=True, samesite="lax",
                    secure=s.backend_url.startswith("https"), path="/auth/google")
    return resp


@router.get("/google/callback")
def google_callback(request: Request, code: str, state: str, db: DB = Depends(get_db)):
    s = get_settings()
    try:
        saved = json.loads(Fernet(s.fernet_key.encode()).decrypt(request.cookies.get(COOKIE, "").encode(), ttl=STATE_TTL))
    except (InvalidToken, ValueError):
        raise HTTPException(400, "Sign-in expired, please try again")
    if not secrets.compare_digest(saved["state"], state):
        raise HTTPException(400, "Sign-in state mismatch")

    tok = httpx.post(GOOGLE_TOKEN, data={"code": code, "client_id": s.google_client_id,
                                         "client_secret": s.google_client_secret,
                                         "redirect_uri": _callback_url(), "grant_type": "authorization_code"}, timeout=15)
    if tok.status_code != 200:
        raise HTTPException(400, "Google rejected the sign-in")
    tokens = tok.json()
    if "gmail.readonly" not in tokens.get("scope", "gmail.readonly"):
        raise HTTPException(400, "ORIGINX needs permission to read your Gmail. Sign in again and keep the Gmail box ticked.")
    info = httpx.get(GOOGLE_TOKENINFO, params={"id_token": tokens.get("id_token", "")}, timeout=15)
    claims = info.json() if info.status_code == 200 else {}
    if claims.get("aud") != s.google_client_id or str(claims.get("email_verified")).lower() != "true":
        raise HTTPException(400, "Could not verify the Google account")

    user = db.query(User).filter_by(google_sub=claims["sub"]).one_or_none()
    if not user:
        user = User(google_sub=claims["sub"], email=claims["email"])
        db.add(user)
        db.flush()
    acct = db.query(GmailAccount).filter_by(user_id=user.id).one_or_none()
    refresh = tokens.get("refresh_token")
    if not acct:
        if not refresh:
            raise HTTPException(400, "Google did not grant offline access; please try again")
        acct = GmailAccount(user_id=user.id, email=claims["email"], refresh_token_enc=encrypt(refresh))
        db.add(acct)
    elif refresh:
        acct.refresh_token_enc = encrypt(refresh)
    acct.connected = True
    db.commit()

    resp = RedirectResponse(f"{saved['redirect_uri']}#token={create_session(db, user)}", status_code=302)
    resp.delete_cookie(COOKIE, path="/auth/google")
    return resp


@router.post("/logout", status_code=204)
def logout(authorization: str | None = Header(None), db: DB = Depends(get_db)):
    db.delete(_session(db, authorization))
    db.commit()
    return Response(status_code=204)
