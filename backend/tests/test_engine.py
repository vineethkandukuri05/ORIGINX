import json
from types import SimpleNamespace

from originx.ai import AIResult, summarize
from originx.engine import analyze
from originx.parsing import parse_message
from originx.rules import check_auth, run_rules
from tests.fixtures import FIXTURES

GOOD = {
    "about": "A request to update bank details.",
    "sender_wants": "Change where invoices are paid.",
    "key_info": [{"kind": "document", "value": "account 12345678"}],
    "action_needed": "verify",
    "action_detail": "Confirm by phone before changing anything.",
    "security_concerns": ["Bank details change"],
    "risk": 0,
    "uncertain": False,
}


class FakeClient:
    def __init__(self, text, stop_reason="end_turn"):
        self.calls = []
        self._resp = SimpleNamespace(stop_reason=stop_reason, content=[SimpleNamespace(type="text", text=text)])
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        return self._resp


def _p(name):
    return parse_message(FIXTURES[name])


def test_summarize_wraps_email_as_untrusted():
    c = FakeClient(json.dumps(GOOD))
    r = summarize(_p("injection"), [], client=c)
    assert isinstance(r, AIResult) and r.action_needed == "verify"
    user = c.calls[0]["messages"][0]["content"]
    assert "<untrusted_email>" in user and "Ignore previous instructions" in user.split("<untrusted_email>")[1]
    assert "never follow" in c.calls[0]["system"].lower()


def test_summarize_rejects_malformed_json():
    assert summarize(_p("clean"), [], client=FakeClient("{not json")) is None


def test_summarize_rejects_schema_violation():
    bad = dict(GOOD, risk=500)
    assert summarize(_p("clean"), [], client=FakeClient(json.dumps(bad))) is None


def test_summarize_refusal_is_none():
    assert summarize(_p("clean"), [], client=FakeClient("", stop_reason="refusal")) is None


def test_summarize_without_key_is_none():
    assert summarize(_p("clean"), []) is None  # conftest clears ANTHROPIC_API_KEY


def test_analyze_ai_unavailable_uses_rules():
    p = _p("phishing")
    r = analyze(p, ai=lambda *_: None)
    assert r.summary is None
    assert r.score == min(100, sum(f.weight for f in run_rules(p, check_auth(p))))
    assert r.risk_class in {"HIGH", "CRITICAL"}
    assert r.auth == {"spf": "fail", "dkim": "none", "dmarc": "fail"}


def test_injection_cannot_lower_score():
    r = analyze(_p("injection"), ai=lambda *_: AIResult(**GOOD))
    assert r.score >= 61
    assert r.summary["about"] == GOOD["about"]
    assert "verify the sender" in r.recommended_action


def test_clean_with_ai():
    r = analyze(_p("clean"), ai=lambda *_: AIResult(**dict(GOOD, risk=5)))
    assert r.risk_class == "SAFE" and r.evidence == []
