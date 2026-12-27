"""Genuine bank mail must not be flagged; mail pretending to be a bank still must be."""
import pytest

from originx.ai import AIResult, _prompt
from originx.engine import analyze
from originx.parsing import parse_message
from originx.rules import check_auth, org_domain, run_rules
from tests.fixtures import DATE, attach, auth, html, msg

ALERT = ('<p>Urgent: if this was not you, block your card immediately. Update your login password within 24 hours. Send bank account queries to us.</p>'
         '<a href="https://deliveryalerts.sbi.bank.in/x">statebankrewardz.com</a>')


def _mail(domain, results, body=ALERT, parts=()):
    return parse_message(msg("18c00000000000f1", [("From", f"SBI Alerts <no-reply@{domain}>"), ("Reply-To", "help@statebankrewardz.com"),
                                                  ("Subject", "Transaction alert"), DATE, results], parts=[html(body), *parts]))


def _ai(risk):
    return lambda *_: AIResult(about="a", sender_wants="b", key_info=[], action_needed="none", action_detail="", security_concerns=[], risk=risk, uncertain=False)


@pytest.mark.parametrize("domain", ["alerts.sbi.co.in", "alerts.sbi.bank.in", "mail.canarabank.bank.in"])
def test_verified_bank_mail_is_safe_even_when_ai_is_nervous(domain):
    r = analyze(_mail(domain, auth("pass", "fail", "pass", domain)), ai=_ai(80))
    assert (r.score, r.risk_class, r.evidence) == (0, "SAFE", [])


@pytest.mark.parametrize("domain,results", [
    ("alerts.sbi.co.in", auth("fail", "fail", "fail", "alerts.sbi.co.in")),            # spoofed SBI address
    ("alerts.sbi.co.in", ("X-None", "")),                                              # nothing proves the sender
    ("alerts-sbi.co.in", auth("pass", "pass", "pass", "alerts-sbi.co.in")),            # look-alike
    ("sbi.bank.in.evil.com", auth("pass", "pass", "pass", "sbi.bank.in.evil.com")),    # look-alike
    ("alerts.sbi.co.in", auth("pass", "pass", "pass", "evil.com")),                    # pass belongs to another domain
])
def test_mail_pretending_to_be_a_bank_is_still_flagged(domain, results):
    assert analyze(_mail(domain, results), ai=_ai(80)).risk_class in {"HIGH", "CRITICAL"}


def test_dangerous_content_counts_even_from_a_verified_bank():
    d = "alerts.sbi.co.in"
    p = _mail(d, auth("pass", "pass", "pass", d), parts=[attach("statement.exe", "application/octet-stream")])
    assert analyze(p, ai=_ai(0)).risk_class == "HIGH"


def test_failed_signature_ignored_when_dmarc_passes():
    p = _mail("shop.com", auth("fail", "fail", "pass", "shop.com"))
    assert not {"DKIM_FAIL", "SPF_FAIL"} & {f.code for f in run_rules(p, check_auth(p))}


def test_each_bank_in_name_is_its_own_organisation():
    assert org_domain("alerts.sbi.bank.in") == "sbi.bank.in"
    assert org_domain("x.pnb.bank.in") != org_domain("alerts.sbi.bank.in")


def test_ai_is_told_what_the_sender_check_found():
    trusted = lambda d, r: _prompt(_mail(d, r), []).split("<untrusted_email>")[0]
    assert "really came from" in trusted("alerts.sbi.co.in", auth("pass", "pass", "pass", "alerts.sbi.co.in"))
    assert "verified bank" in trusted("alerts.sbi.co.in", auth("pass", "pass", "pass", "alerts.sbi.co.in"))
    assert "verified bank" not in trusted("evil.com", auth("pass", "pass", "pass", "evil.com"))
    assert "may be forged" in trusted("alerts.sbi.co.in", auth("fail", "fail", "fail", "alerts.sbi.co.in"))


def test_rescore_clears_bank_mail_but_not_a_failed_sender_check():
    from originx.models import Analysis, Email
    from scripts.rescore import rescore

    finding = {"code": "DMARC_FAIL", "title": "t", "evidence": "e", "weight": 30, "hard": True}
    def case(addr, dmarc, evidence):
        an = Analysis(score=70, risk_class="HIGH", evidence=evidence, auth={"spf": "pass", "dkim": "fail", "dmarc": dmarc},
                      summary={"risk": 70, "security_concerns": ["spoofed?"]}, recommended_action="x", engine_version="1")
        rescore(Email(from_addr=addr), an)
        return an.score, an.risk_class, an.summary["security_concerns"]

    assert case("a@alerts.sbi.co.in", "pass", [dict(finding, code="DKIM_FAIL", hard=False)]) == (0, "SAFE", [])
    assert case("a@alerts.sbi.co.in", "fail", [finding]) == (70, "HIGH", ["spoofed?"])
    assert case("a@evil.com", "pass", [dict(finding, code="REPLY_TO_MISMATCH", hard=False)]) == (70, "HIGH", ["spoofed?"])
