"""Turn a Gmail API `format=full` message into the fields analysis needs."""
import base64
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.header import decode_header, make_header
from email.utils import parseaddr, parsedate_to_datetime

from bs4 import BeautifulSoup

MAX_BODY = 20_000
GOOGLE_AUTHSERV = "mx.google.com"  # only Google's own verdict counts; senders can add their own headers


@dataclass
class Link:
    text: str
    href: str


@dataclass
class Attachment:
    filename: str
    mime: str


@dataclass
class ParsedEmail:
    gmail_id: str
    thread_id: str | None
    from_name: str
    from_addr: str
    reply_to: str | None
    subject: str
    sent_at: datetime | None
    snippet: str
    body_text: str
    links: list[Link] = field(default_factory=list)
    attachments: list[Attachment] = field(default_factory=list)
    auth_results: list[str] = field(default_factory=list)


def _decode(value: str) -> str:
    try:
        return str(make_header(decode_header(value)))
    except Exception:
        return value


def _b64(data: str) -> str:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", errors="replace")


def _walk(part: dict):
    yield part
    for p in part.get("parts", []) or []:
        yield from _walk(p)


def parse_message(raw: dict) -> ParsedEmail:
    payload = raw.get("payload", {})
    headers: dict[str, str] = {}
    auth: list[str] = []
    for h in payload.get("headers", []):
        name = h["name"].lower()
        if name == "authentication-results" and not auth and h["value"].strip().lower().startswith(GOOGLE_AUTHSERV):
            auth.append(h["value"])  # topmost one from Google only
        headers.setdefault(name, h["value"])

    plain, html, attachments = [], [], []
    for part in _walk(payload):
        mime = part.get("mimeType", "")
        if part.get("filename"):
            attachments.append(Attachment(filename=part["filename"], mime=mime))
            continue
        data = part.get("body", {}).get("data")
        if not data:
            continue
        if mime == "text/plain":
            plain.append(_b64(data))
        elif mime == "text/html":
            html.append(_b64(data))

    links: list[Link] = []
    html_text = ""
    if html:
        soup = BeautifulSoup("\n".join(html), "html.parser")
        links = [Link(text=a.get_text(" ", strip=True), href=a["href"]) for a in soup.find_all("a", href=True)]
        html_text = soup.get_text("\n", strip=True)
    body = "\n".join(plain) if plain else html_text

    # Split the raw header first, then decode only the name: an encoded name can't smuggle in an address.
    raw_name, from_addr = parseaddr(headers.get("from", ""))
    from_name = _decode(raw_name)
    reply_to = parseaddr(headers["reply-to"])[1] if "reply-to" in headers else None
    # Gmail's own time first, as Gmail shows it; the Date header is whatever the sender claims. Always UTC, as SQLite drops the zone.
    try:
        if raw.get("internalDate"):
            sent_at = datetime.fromtimestamp(int(raw["internalDate"]) / 1000, timezone.utc)
        else:
            sent_at = parsedate_to_datetime(headers["date"]).astimezone(timezone.utc) if "date" in headers else None
    except (TypeError, ValueError, OverflowError, OSError):
        sent_at = None

    return ParsedEmail(
        gmail_id=raw["id"],
        thread_id=raw.get("threadId"),
        from_name=from_name,
        from_addr=from_addr.lower(),
        reply_to=reply_to.lower() if reply_to else None,
        subject=_decode(headers.get("subject", "")),
        sent_at=sent_at,
        snippet=raw.get("snippet", ""),
        body_text=body[:MAX_BODY],
        links=links,
        attachments=attachments,
        auth_results=auth,
    )
