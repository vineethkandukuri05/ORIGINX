"""Fill the configured database with a demo user and the test emails, analysed by the real engine.

Run from backend/:  python -m scripts.seed_demo
Prints a session token for the demo user. Uses Claude for summaries only if ANTHROPIC_API_KEY is set.
"""
from originx.auth import create_session
from originx.db import get_sessionmaker
from originx.models import GmailAccount, User
from originx.scanner import enqueue, process_queue
from tests.fixtures import FIXTURES


class FixtureGmail:
    def get(self, msg_id):
        return next(m for m in FIXTURES.values() if m["id"] == msg_id)


def main() -> None:
    with get_sessionmaker()() as db:
        user = db.query(User).filter_by(google_sub="demo").one_or_none()
        if not user:
            user = User(google_sub="demo", email="demo@example.com")
            db.add(user)
            db.flush()
            db.add(GmailAccount(user_id=user.id, email=user.email, refresh_token_enc="demo", auto_scan=False))
            db.commit()
        account = db.query(GmailAccount).filter_by(user_id=user.id).one()
        demo = [m["id"] for name, m in FIXTURES.items() if name != "huge_body"]
        enqueue(db, account.id, demo)
        process_queue(db, account, FixtureGmail(), limit=len(demo))
        print(create_session(db, user))


if __name__ == "__main__":
    main()
