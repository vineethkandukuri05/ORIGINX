"""Deterministic checks: email authentication headers plus content/link/attachment rules."""
import ipaddress
import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlparse

from .parsing import ParsedEmail

AuthValue = Literal["pass", "fail", "none", "unavailable"]
AuthResults = dict[str, AuthValue]


@dataclass
class Finding:
    code: str
    title: str
    evidence: str
    weight: int
    hard: bool = False


# --- authentication headers -------------------------------------------------

_FAILS = {"fail", "softfail", "permerror", "temperror", "neutral", "policy"}


def check_auth(p: ParsedEmail) -> AuthResults:
    out: AuthResults = {}
    text = " ".join(p.auth_results).lower()
    for mech in ("spf", "dkim", "dmarc"):
        m = re.search(rf"\b{mech}=([a-z]+)", text)
        if not m:
            out[mech] = "unavailable"
        elif m.group(1) == "pass":
            out[mech] = "pass"
        elif m.group(1) == "none":
            out[mech] = "none"
        elif m.group(1) in _FAILS:
            out[mech] = "fail"
        else:
            out[mech] = "unavailable"
    return out


# --- domain helpers ---------------------------------------------------------

_SECOND_LEVEL = {"co", "com", "org", "net", "gov", "ac", "edu", "bank", "fin"}


def org_domain(host: str) -> str:
    """shortcut: crude registrable-domain guess without the Public Suffix List; upgrade to `tldextract` if mismatches show up."""
    labels = host.lower().strip(".").split(".")
    if len(labels) >= 3 and labels[-2] in _SECOND_LEVEL and len(labels[-1]) == 2:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def _brand(domain: str) -> str:
    """The name part of a domain: unstop.news and unstop.com are both "unstop"."""
    return org_domain(domain).split(".")[0]


def _domain(addr: str) -> str:
    return addr.rsplit("@", 1)[-1].lower() if "@" in addr else ""


def _host(url: str) -> str:
    try:
        host = (urlparse(url if "//" in url else "//" + url).hostname or "").lower()
    except ValueError:
        return ""
    # Unfilled templates like ${url} open nothing. \w keeps non-Latin look-alike letters, which must be checked.
    return "" if re.search(r"[^\w.:-]", host) else host


def _shown_site(text: str) -> str:
    """The website a link's text claims to open, if it names one (an email address or a setting name doesn't)."""
    text = text.strip()
    return "" if "@" in text or " " in text or not re.search(r"\.[a-z]{2,18}$", _host(text)) else _host(text)


def _is_ip(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


# --- verified banks ---------------------------------------------------------

# .bank.in is run for the Reserve Bank of India and issued to banks only.
# shortcut: SBI is the only older bank domain listed; add others here if their genuine mail gets flagged.
BANK_DOMAINS = {"sbi.co.in"}

# What still counts against a verified bank: content that is dangerous whoever sent it.
_DANGEROUS_CONTENT = {"RISKY_ATTACHMENT", "RAW_IP_LINK", "PUNYCODE_LINK", "SHORTENER_LINK"}


def is_bank_domain(domain: str) -> bool:
    return domain.endswith(".bank.in") or org_domain(domain) in BANK_DOMAINS


def verified_bank(p: ParsedEmail) -> bool:
    """Google's own DMARC pass, for the very domain shown as the sender, and that domain belongs to a bank."""
    m = re.search(r"\bdmarc=pass\b[^;]*?\bheader\.from=([\w.-]+)", " ".join(p.auth_results), re.I)
    dom = _domain(p.from_addr)
    return bool(m) and is_bank_domain(dom) and org_domain(m.group(1)) == org_domain(dom)


def relevant(findings: list[Finding], auth: AuthResults, bank: bool) -> list[Finding]:
    """Drop findings that a passed sender check already answers."""
    if auth.get("dmarc") == "pass":  # DMARC passes on SPF or DKIM, so one of them failing says nothing
        findings = [f for f in findings if f.code not in ("SPF_FAIL", "DKIM_FAIL")]
    return [f for f in findings if f.code in _DANGEROUS_CONTENT] if bank else findings


# --- content rules ----------------------------------------------------------

BRANDS = ["paypal", "microsoft", "office365", "outlook", "apple", "icloud", "google", "gmail", "amazon", "netflix",
          "dhl", "fedex", "ups", "docusign", "dropbox", "linkedin", "facebook", "instagram", "chase", "wells fargo",
          "bank of america", "hsbc", "coinbase", "binance"]
SHORTENERS = {"bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at"}
RISKY_EXT = {".exe", ".scr", ".js", ".vbs", ".bat", ".cmd", ".iso", ".img", ".hta", ".html", ".htm", ".docm", ".xlsm"}

_CRED = re.compile(r"\b(verify|confirm|update|enter|reset|validate)\b.{0,40}\b(password|passcode|login|credentials|sign[- ]?in|account details)\b"
                   r"|\b(verify|confirm|validate|unlock|reactivate) (your )?(account|identity|mailbox|email address)\b", re.I | re.S)
_URGENT = re.compile(r"\burgent(ly)?\b|\bimmediately\b|\bwithin \d+ hours\b|\basap\b|\bsuspended\b|\bfinal (notice|warning)\b|\bact now\b|\bright away\b", re.I)
_PAY_TERMS = re.compile(r"\b(bank (details|account)|account number|wire transfer|iban|routing number|swift|sort code|gift cards?)\b", re.I)
_PAY_CHANGE = re.compile(r"\b(updated?|changed?|new|process|send|transfer|purchase|buy)\b", re.I)
_EXEC = re.compile(r"\b(ceo|cfo|coo|president|managing director|founder|chairman)\b", re.I)
_PRESSURE = re.compile(r"\b(urgent|confidential|today|immediately|do not call|don't call|in a meeting|in meetings)\b", re.I)


def run_rules(p: ParsedEmail, auth: AuthResults) -> list[Finding]:
    f: list[Finding] = []
    from_dom = _domain(p.from_addr)
    verified = auth.get("dmarc") == "pass"  # the sender's domain is genuine, which doesn't make it honest

    if auth.get("spf") == "fail":
        f.append(Finding("SPF_FAIL", "SPF check failed", "The sending server is not authorised to send for this domain.", 15))
    if auth.get("dkim") == "fail":
        f.append(Finding("DKIM_FAIL", "DKIM signature failed", "The message signature did not verify; it may have been altered or forged.", 15))
    if auth.get("dmarc") == "fail":
        f.append(Finding("DMARC_FAIL", "DMARC check failed", f"The message failed the sender domain's ({from_dom}) own anti-spoofing policy.", 30, hard=True))

    name = p.from_name.lower()
    brand = next((b for b in BRANDS if b in name and b.replace(" ", "") not in from_dom.replace("-", "")), None)
    if brand:
        f.append(Finding("DISPLAY_NAME_MISMATCH", "Sender name doesn't match address",
                         f'The name says "{p.from_name}" but the address is {p.from_addr}.', 25))
    elif "@" in name and from_dom and _domain(name.split()[-1].strip("<>()")) not in ("", from_dom):
        f.append(Finding("DISPLAY_NAME_MISMATCH", "Sender name doesn't match address",
                         f'The name shows a different address than the real sender {p.from_addr}.', 25))

    if p.reply_to and from_dom and org_domain(_domain(p.reply_to)) != org_domain(from_dom) \
            and not (verified and _brand(_domain(p.reply_to)) == _brand(from_dom)):
        f.append(Finding("REPLY_TO_MISMATCH", "Replies go somewhere else",
                         f"Replies go to {_domain(p.reply_to)}, not the sender's domain {from_dom}.", 25))

    seen: set[str] = set()

    def once(code: str, *args, **kw):
        if code not in seen:
            seen.add(code)
            f.append(Finding(code, *args, **kw))

    for link in p.links:
        host = _host(link.href)
        if not host:
            continue
        shown = _shown_site(link.text)
        # A genuine sender showing its own site through a click tracker misleads nobody.
        own = verified and org_domain(shown) == org_domain(from_dom)
        if shown and org_domain(shown) != org_domain(host) and not own:
            once("LINK_TEXT_MISMATCH", "Link goes somewhere other than it shows",
                 f"A link shows {shown} but actually opens {host}.", 25)
        if _is_ip(host):
            once("RAW_IP_LINK", "Link points to a bare IP address", f"A link opens {host}, a numeric address instead of a website name.", 20)
        if "xn--" in host:
            once("PUNYCODE_LINK", "Link uses a look-alike domain", f"A link opens {host}, which can imitate another site's name.", 20)
        if host in SHORTENERS and not (host == "t.co" and verified and org_domain(from_dom) in ("x.com", "twitter.com")):
            once("SHORTENER_LINK", "Link hides its destination", f"A link uses the shortener {host}, which hides where it goes.", 10)

    for a in p.attachments:
        ext = "." + a.filename.lower().rsplit(".", 1)[-1] if "." in a.filename else ""
        if ext in RISKY_EXT:
            once("RISKY_ATTACHMENT", "Dangerous attachment type",
                 f"The attachment {a.filename} is a file type often used to deliver malware or fake login pages.", 35, hard=True)

    text = f"{p.subject}\n{p.body_text}"
    if _CRED.search(text):
        f.append(Finding("CREDENTIAL_REQUEST", "Asks for login details", "The email asks you to verify or enter account or password details.", 30))
    if _URGENT.search(text):
        f.append(Finding("URGENCY", "Pressure to act fast", "The email uses urgent or threatening language to rush you.", 10))
    pay = next((m for m in _PAY_TERMS.finditer(text) if _PAY_CHANGE.search(text[max(0, m.start() - 40):m.end() + 40])), None)
    if pay:
        f.append(Finding("PAYMENT_CHANGE", "Payment or bank-detail request", f'The email asks for a payment action involving "{pay.group(0)}".', 25))
        if (_EXEC.search(p.from_name) or _EXEC.search(p.body_text[-300:])) and _PRESSURE.search(text):
            f.append(Finding("EXEC_PAYMENT_REQUEST", "Possible executive impersonation",
                             "Someone presenting as a senior executive is pressing for a payment — a common business email compromise pattern.", 30, hard=True))
    return relevant(f, auth, verified_bank(p))


def rule_score(findings: list[Finding]) -> int:
    return min(100, sum(x.weight for x in findings))
