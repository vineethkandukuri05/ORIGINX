"""Re-apply the current scoring rules to saved results, without Gmail or AI calls.

    python -m scripts.rescore          show what would change
    python -m scripts.rescore --apply  save it (stop the server first)
    python -m scripts.rescore --reread queue every email that isn't green to be read and analysed again
"""
import sys
from collections import Counter
from dataclasses import asdict

from originx.db import get_sessionmaker
from originx.engine import ACTIONS, ENGINE_VERSION
from originx.models import Analysis, Email
from originx.rules import Finding, is_bank_domain, relevant
from originx.scoring import classify, combine


def rescore(e: Email, an: Analysis) -> None:
    bank = an.auth.get("dmarc") == "pass" and is_bank_domain((e.from_addr or "").rsplit("@", 1)[-1].lower())
    old = [Finding(**f) for f in an.evidence]
    findings = relevant(old, an.auth, bank)
    if not bank and len(findings) == len(old):
        return  # nothing the new rules change
    an.score = combine(findings, None if bank or not an.summary else an.summary["risk"], an.auth.get("dmarc") == "pass")
    an.risk_class = classify(an.score)
    an.evidence = [asdict(f) for f in findings]
    an.recommended_action = ACTIONS[an.risk_class]
    if bank and an.summary:
        an.summary = {**an.summary, "security_concerns": []}  # written before the AI knew the sender was verified
    an.engine_version = ENGINE_VERSION


def main(apply: bool) -> None:
    with get_sessionmaker()() as db:
        moves = Counter()
        for e, an in db.query(Email, Analysis).join(Analysis, Analysis.email_id == Email.id):
            before = an.risk_class
            rescore(e, an)
            if before != an.risk_class:
                moves[f"{before} -> {an.risk_class}", (e.from_addr or "").rsplit("@", 1)[-1]] += 1
        for (move, domain), n in moves.most_common():
            print(n, move, domain)
        db.commit() if apply else db.rollback()
        print("saved" if apply else "nothing saved; add --apply to save")


def reread() -> None:
    """The fuller option: uses Gmail and the AI, so it also picks up changes to what the rules look for."""
    with get_sessionmaker()() as db:
        flagged = db.query(Email).join(Analysis, Analysis.email_id == Email.id).filter(Analysis.risk_class != "SAFE", Email.status == "done").all()
        for e in flagged:
            e.status, e.attempts, e.error = "queued", 0, None
        db.commit()
        print(f"{len(flagged)} queued")


if __name__ == "__main__":
    reread() if "--reread" in sys.argv else main("--apply" in sys.argv)
