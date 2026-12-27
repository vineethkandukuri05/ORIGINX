from originx.parsing import parse_message
from originx.rules import check_auth, run_rules
from tests.fixtures import FIXTURES


def _codes(name):
    p = parse_message(FIXTURES[name])
    return {f.code: f for f in run_rules(p, check_auth(p))}


def test_missing_auth_headers_are_unavailable():
    p = parse_message(FIXTURES["no_auth_headers"])
    assert check_auth(p) == {"spf": "unavailable", "dkim": "unavailable", "dmarc": "unavailable"}
    assert not {"SPF_FAIL", "DKIM_FAIL", "DMARC_FAIL"} & set(_codes("no_auth_headers"))


def test_auth_values():
    p = parse_message(FIXTURES["phishing"])
    assert check_auth(p) == {"spf": "fail", "dkim": "none", "dmarc": "fail"}


def test_dmarc_fail_is_hard():
    f = _codes("dmarc_fail")
    assert f["DMARC_FAIL"].hard is True
    assert "DKIM_FAIL" in f


def test_reply_to_mismatch_names_both_domains():
    ev = _codes("replyto_mismatch")["REPLY_TO_MISMATCH"].evidence
    assert "shop.com" in ev and "shop-help.net" in ev


def test_reply_to_same_org_subdomain_is_fine():
    assert "REPLY_TO_MISMATCH" not in _codes("replyto_subdomain")


def test_clean_has_no_findings():
    assert _codes("clean") == {}
    assert _codes("no_auth_headers") == {}


def test_phishing_findings():
    f = _codes("phishing")
    assert {"CREDENTIAL_REQUEST", "LINK_TEXT_MISMATCH", "RAW_IP_LINK", "URGENCY"} <= set(f)


def test_bec_findings():
    f = _codes("bec")
    assert {"EXEC_PAYMENT_REQUEST", "PAYMENT_CHANGE", "REPLY_TO_MISMATCH"} <= set(f)
    assert f["EXEC_PAYMENT_REQUEST"].hard


def test_display_name_brand_mismatch():
    assert "DISPLAY_NAME_MISMATCH" in _codes("phishing")  # "PayPal" name, paypa1-alerts.com address


def test_risky_attachment_is_hard():
    assert _codes("risky_attachment")["RISKY_ATTACHMENT"].hard


def test_verify_account_wording_is_credential_request():
    assert "CREDENTIAL_REQUEST" in _codes("html_only")  # "Your mailbox is full. Verify account"
