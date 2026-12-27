import pytest

from originx.parsing import parse_message
from originx.rules import Finding, check_auth, run_rules
from originx.scoring import classify, combine
from tests.fixtures import FIXTURES


@pytest.mark.parametrize("score,cls", [(0, "SAFE"), (20, "SAFE"), (21, "LOW"), (40, "LOW"), (41, "MEDIUM"), (60, "MEDIUM"),
                                       (61, "HIGH"), (80, "HIGH"), (81, "CRITICAL"), (100, "CRITICAL")])
def test_classify_boundaries(score, cls):
    assert classify(score) == cls


def test_hard_finding_floor_survives_ai_zero():
    assert combine([Finding("DMARC_FAIL", "t", "e", 30, hard=True)], ai_risk=0) >= 61


def test_nothing_is_zero():
    assert combine([], None) == 0


def test_ai_blends_when_no_hard_findings():
    assert combine([Finding("URGENCY", "t", "e", 10)], ai_risk=60) == round(0.6 * 10 + 0.4 * 60)


def _score(name):
    p = parse_message(FIXTURES[name])
    return combine(run_rules(p, check_auth(p)), None)


def test_fixture_outcomes():
    assert classify(_score("clean")) == "SAFE"
    assert _score("phishing") >= 61
    assert _score("bec") >= 61
    assert classify(_score("replyto_mismatch")) in {"LOW", "MEDIUM"}
    assert _score("risky_attachment") >= 61
