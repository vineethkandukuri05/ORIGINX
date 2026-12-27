"""Ordinary mail from genuine senders stays green; the scam version of each still gets flagged."""
import pytest

from originx.ai import AIResult
from originx.engine import analyze
from originx.parsing import parse_message
from originx.rules import check_auth, run_rules
from tests.fixtures import DATE, auth, html, msg


def _mail(domain, body, reply=None, dmarc="pass"):
    h = [("From", f"Sender <hi@{domain}>"), ("Subject", "Hello"), DATE, auth(dmarc, dmarc, dmarc, domain)]
    return parse_message(msg("18c00000000000e1", h + ([("Reply-To", reply)] if reply else []), parts=[html(body)]))


def _codes(p):
    return {f.code for f in run_rules(p, check_auth(p))}


def _cls(p, risk):
    ai = None if risk is None else AIResult(about="a", sender_wants="b", key_info=[], action_needed="none", action_detail="",
                                            security_concerns=[], risk=risk, uncertain=False)
    return analyze(p, ai=lambda *_: ai).risk_class


@pytest.mark.parametrize("domain,shown,href", [
    ("tm.openai.com", "openai.com", "https://mandrillapp.com/track/1"),   # sender's own name, via its click tracker
    ("ajio.com", "www.ajio.com", "http://${selfCareUrl}"),                # broken link, opens nothing
    ("google.com", "someone@gmail.com", "https://notifications.googleapis.com/x"),  # an email address, not a destination
    ("google.com", "iam.serviceAccountKeyExpiryHours", "https://c.gle/x"),          # a setting name, not a website
])
def test_harmless_links_are_not_flagged(domain, shown, href):
    assert "LINK_TEXT_MISMATCH" not in _codes(_mail(domain, f'<a href="{href}">{shown}</a>'))


@pytest.mark.parametrize("domain,shown,href,dmarc", [
    ("deals.example", "paypal.com", "https://evil.example/x", "pass"),    # shows someone else's site
    ("openai.com", "openai.com", "https://evil.example/x", "fail"),       # shows the sender's site, but the sender is forged
    ("deals.example", "paypal.com", "https://pаypal.com/x", "pass"),      # look-alike letter in the real destination
])
def test_misleading_links_are_still_flagged(domain, shown, href, dmarc):
    assert "LINK_TEXT_MISMATCH" in _codes(_mail(domain, f'<a href="{href}">{shown}</a>', dmarc=dmarc))


def test_reply_to_same_name_other_ending():
    assert "REPLY_TO_MISMATCH" not in _codes(_mail("unstop.news", "Hi", reply="support@unstop.com"))
    assert "REPLY_TO_MISMATCH" in _codes(_mail("unstop.news", "Hi", reply="support@unstop-help.com"))
    assert "REPLY_TO_MISMATCH" in _codes(_mail("unstop.news", "Hi", reply="support@unstop.com", dmarc="fail"))


def test_payment_words_must_be_together():
    far = "New jobs this week. " + "Lots of roles to explore. " * 10 + "We never ask for your bank account."
    assert "PAYMENT_CHANGE" not in _codes(_mail("unstop.news", far))
    assert "PAYMENT_CHANGE" in _codes(_mail("vendor.example", "Please note our new bank account for future invoices."))
    assert "PAYMENT_CHANGE" in _codes(_mail("vendor.example", "The account number has been changed, send it there."))


def test_x_own_shortener():
    assert "SHORTENER_LINK" not in _codes(_mail("x.com", '<a href="https://t.co/a">Open</a>'))
    assert "SHORTENER_LINK" in _codes(_mail("deals.example", '<a href="https://t.co/a">Open</a>'))


OTP = "Your code is 1234. Enter it to verify your account."


def test_one_mild_sign_needs_the_ai_to_agree():
    assert _cls(_mail("discord.com", OTP), 20) == "SAFE"
    assert _cls(_mail("discord.com", OTP), 80) in {"MEDIUM", "HIGH"}     # AI is worried too
    assert _cls(_mail("discord.com", OTP), None) == "LOW"                # AI unavailable: stay careful


def test_mild_sign_still_counts_when_forged_or_with_others():
    assert _cls(_mail("discord.com", OTP, dmarc="fail"), 0) in {"HIGH", "CRITICAL"}
    assert _cls(_mail("deals.example", OTP + '<a href="https://evil.example/x">paypal.com</a>'), 0) == "MEDIUM"
