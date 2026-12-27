import pytest
from sqlalchemy.exc import IntegrityError

from originx.crypto import decrypt, encrypt
from originx.models import Email, GmailAccount, User


def _account(db, sub):
    u = User(google_sub=sub, email=f"{sub}@x.com")
    db.add(u)
    db.flush()
    a = GmailAccount(user_id=u.id, email=u.email, refresh_token_enc="x")
    db.add(a)
    db.flush()
    return a


def test_email_unique_per_account(db):
    a, b = _account(db, "a"), _account(db, "b")
    db.add(Email(account_id=a.id, gmail_id="abc"))
    db.add(Email(account_id=b.id, gmail_id="abc"))
    db.flush()
    db.add(Email(account_id=a.id, gmail_id="abc"))
    with pytest.raises(IntegrityError):
        db.flush()


def test_email_defaults_to_queued(db):
    a = _account(db, "a")
    e = Email(account_id=a.id, gmail_id="1")
    db.add(e)
    db.flush()
    assert e.status == "queued" and e.attempts == 0


def test_encrypt_roundtrip():
    token = encrypt("x")
    assert token != "x"
    assert decrypt(token) == "x"
