import os

from cryptography.fernet import Fernet

# Tests never read a developer's real .env values for these.
os.environ["FERNET_KEY"] = Fernet.generate_key().decode()
os.environ["GOOGLE_CLIENT_ID"] = "test-client"
os.environ["GOOGLE_CLIENT_SECRET"] = "test-secret"
os.environ["EXTENSION_ORIGIN"] = "chrome-extension://testextid"
os.environ["BACKEND_URL"] = "http://testserver"
os.environ["ANTHROPIC_API_KEY"] = ""
os.environ["RUN_SCANNER"] = "false"

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import originx.models  # noqa: F401  registers tables
from originx.db import Base, get_db


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    Session = sessionmaker(engine, expire_on_commit=False)
    with Session() as s:
        yield s


@pytest.fixture
def client(db):
    from originx.main import app

    app.dependency_overrides[get_db] = lambda: db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def login(db):
    """login("sub") -> (headers, account) for a connected user."""
    from originx.auth import create_session
    from originx.models import GmailAccount, User

    def _login(sub="u1"):
        u = User(google_sub=sub, email=f"{sub}@gmail.com")
        db.add(u)
        db.flush()
        a = GmailAccount(user_id=u.id, email=u.email, refresh_token_enc="x")
        db.add(a)
        db.commit()
        return {"Authorization": f"Bearer {create_session(db, u)}"}, a

    return _login


class FakeGmail:
    """In-memory stand-in for GmailClient. Only read methods exist, so any write attempt fails loudly."""

    def __init__(self, messages: dict[str, dict] | None = None, page=100):
        from tests.fixtures import FIXTURES

        self.messages = messages if messages is not None else {}
        self.order = list(self.messages)
        self.page = page
        self.history_id = "100"
        self.new_ids: list[str] = []
        self.fail_get: dict[str, Exception] = {}
        self.history_error: Exception | None = None
        self.list_error: Exception | None = None
        self.calls: list[tuple] = []
        self._tpl = FIXTURES["clean"]

    def add(self, mid: str, raw: dict | None = None, new=False):
        import copy

        m = copy.deepcopy(raw or self._tpl)
        m["id"] = mid
        self.messages[mid] = m
        self.order.append(mid)
        if new:
            self.new_ids.append(mid)

    def list_ids(self, page_token=None, q=None):
        self.calls.append(("list", page_token, q))
        if self.list_error:
            raise self.list_error
        start = int(page_token or 0)
        ids = self.order[start:start + self.page]
        nxt = str(start + self.page) if start + self.page < len(self.order) else None
        return ids, nxt, len(self.order)

    def get(self, msg_id):
        self.calls.append(("get", msg_id))
        if msg_id in self.fail_get:
            raise self.fail_get[msg_id]
        from originx.gmail import GmailNotFound

        if msg_id not in self.messages:
            raise GmailNotFound(msg_id)
        return self.messages[msg_id]

    def history(self, start_id):
        self.calls.append(("history", start_id))
        if self.history_error:
            raise self.history_error
        ids, self.new_ids = self.new_ids, []
        self.history_id = str(int(self.history_id) + 1)
        return ids, self.history_id

    def profile_history_id(self):
        self.calls.append(("profile",))
        return self.history_id


@pytest.fixture
def gmail():
    return FakeGmail()
