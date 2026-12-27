from originx.parsing import Attachment, Link, parse_message
from tests.fixtures import FIXTURES, msg


def test_clean_fields():
    p = parse_message(FIXTURES["clean"])
    assert p.gmail_id == "18c0000000000001"
    assert p.from_name == "Alice Brown" and p.from_addr == "alice@acme.com"
    assert p.subject == "Notes from today's meeting"
    assert p.body_text.startswith("Hi, the notes from today's meeting")
    assert p.reply_to is None
    assert p.sent_at.year == 2026
    assert p.attachments == [Attachment(filename="notes.pdf", mime="application/pdf")]
    assert len(p.auth_results) == 1 and "dmarc=pass" in p.auth_results[0]


def test_html_only_strips_tags_and_collects_links():
    p = parse_message(FIXTURES["html_only"])
    assert "<" not in p.body_text and "Your mailbox is full." in p.body_text
    assert Link(text="Verify account", href="http://evil.example/login") in p.links


def test_encoded_headers_decoded():
    p = parse_message(FIXTURES["encoded_headers"])
    assert p.subject == "Rechnung fällig – Zahlung"
    assert p.from_name == "José García" and p.from_addr == "jose@example.es"


def test_huge_body_truncated():
    assert len(parse_message(FIXTURES["huge_body"]).body_text) == 20_000


def test_reply_to_parsed():
    assert parse_message(FIXTURES["bec"]).reply_to == "john.ceo.private@gmail.com"


def test_empty_body_ok():
    m = {"id": "1a", "threadId": "1a", "payload": {"mimeType": "multipart/mixed", "headers": [{"name": "From", "value": "x@y.com"}], "parts": []}}
    p = parse_message(m)
    assert p.body_text == "" and p.subject == "" and p.sent_at is None


def test_sent_at_is_gmails_own_time_in_utc():
    from datetime import datetime, timezone
    raw = msg("18c00000000000f9", [("From", "a@b.example"), ("Date", "Sat, 26 Dec 2026 23:39:04 -0800")], body="hi")
    raw["internalDate"] = "1798357144000"
    assert parse_message(raw).sent_at == datetime(2026, 12, 27, 7, 39, 4, tzinfo=timezone.utc)
    del raw["internalDate"]
    assert parse_message(raw).sent_at.isoformat() == "2026-12-27T07:39:04+00:00"  # SQLite drops the zone, so it must be UTC
