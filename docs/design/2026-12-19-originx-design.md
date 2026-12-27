# ORIGINX — Gmail Security Extension + Backend: Design

Date: 2026-12-19 · Status: draft, awaiting approval

## Intent

Gmail users should be able to tell what an email is for and how dangerous it is
without investigating it themselves. ORIGINX reads authorised mail (read-only),
scores it 0–100 with evidence, writes a plain-English summary, and shows both
inside Gmail.

The original spec assumed an existing ORIGINX FastAPI + SQLite backend and
website. Neither exists, so this project builds the backend too. The website is
out of scope; the backend's API is designed so a website can be added later
against the same database.

## Goals

- Connect Gmail with Google OAuth, read-only scope (`gmail.readonly`). No
  sending, deleting, labelling or moving mail, ever.
- Backfill-scan the existing mailbox in batches with progress, pause and resume.
- Detect new mail and scan it automatically, including while Chrome is closed
  (as long as the backend is running).
- For each email: risk score 0–100, class (SAFE / LOW / MEDIUM / HIGH /
  CRITICAL at 20/40/60/80 bounds), evidence list, AI summary (about / sender
  wants / key info / action needed / security concerns), recommended action.
- Panel inside Gmail when an email is opened; shows real status (queued,
  scanning, failed, not scanned) instead of a made-up score.
- Popup/side panel: Overview, Email Security list, Scan Activity, Settings.
- Disconnect + delete my data.

## Non-goals (this version)

- The ORIGINX website.
- Gmail push notifications via Google Pub/Sub: they need a public HTTPS
  endpoint and a Pub/Sub topic. Polling with the Gmail History API is used
  instead; Pub/Sub can be added later without changing the extension.
- External threat-intel feeds that need paid keys (VirusTotal etc.). The
  "reputation" signal is reported as **unavailable**, not as passed.
- Opening attachments. Attachment signals use filename/MIME type only.
- Multi-tenant production hosting, Google app verification.

## Anti-goals

- A score shown for an email that was never analysed.
- An unavailable check (e.g. no DKIM header) shown as passed or failed.
- Email content able to steer the AI (prompt injection changing the verdict).
- Any secret (AI key, Google client secret, refresh tokens) inside the extension.

## Approaches considered

1. **Backend + extension (chosen by you).** FastAPI server holds Google tokens,
   scans in the background, runs rules + AI, stores results in SQLite. The
   extension is a UI over the backend. Meets every goal above.
2. Extension only, with the user's AI key in the extension. Rejected: no
   scanning with Chrome closed, no sync, key exposed.
3. Hosted serverless backend (e.g. Cloud Run + Firestore). Rejected for now:
   the spec names FastAPI + SQLite, and it adds a cloud bill before anything works.

## Architecture

```
Gmail tab ──content script──┐
Popup / Side panel ─────────┤ chrome.runtime messages (validated)
                            ▼
                 Background service worker ──HTTPS + bearer token──► FastAPI backend
                                                                     ├─ Google OAuth (server-side, offline)
                                                                     ├─ Gmail API (readonly)
                                                                     ├─ Scanner worker (backfill + history polling)
                                                                     ├─ Analysis: rules + auth headers + AI (Claude)
                                                                     └─ SQLite
```

Only the service worker talks to the backend. Content scripts and UI pages
send typed messages to it; it checks shape and sender before acting.

### Backend (Python 3.11+, FastAPI, SQLAlchemy, SQLite)

**Auth.** Google OAuth web flow done by the backend (scopes: `openid email
gmail.readonly`, `access_type=offline`). The backend stores the refresh token
encrypted (Fernet, key from env). After the callback it issues an ORIGINX
session token (random, stored hashed, 30-day expiry). The extension starts the
flow with `chrome.identity.launchWebAuthFlow`, pointed at the backend's
`/auth/google/start`, and receives the session token on the final redirect to
`https://<extension-id>.chromiumapp.org/`. This one sign-in is both "ORIGINX
account" and "Gmail connection" — no passwords anywhere.

**Tables.** `users` (google sub, email), `gmail_accounts` (encrypted refresh
token, history_id, scan settings, connected flag), `sessions` (token hash,
expiry), `emails` (gmail message id unique per account, thread id, from,
reply-to, subject, date, snippet, status: queued/scanning/done/failed, error,
attempts), `analyses` (email id, score, class, evidence JSON, summary JSON,
recommended action, engine version, created_at), `scan_jobs` (backfill state:
page token, total estimate, processed, paused).

**Scanner.** One in-process asyncio worker loop:
- Backfill: `messages.list` pages of 100 → insert as `queued` (unique key
  skips duplicates) → analyse in batches of 10. Pause/resume flips a flag; the
  page token is saved so resume continues where it stopped.
- New mail: every 60 s per connected account, `history.list` from the stored
  `historyId` (messageAdded only). If Google says the history id is too old
  (404), fall back to listing the last 7 days and dedupe.
- Quotas: exponential backoff on 429/5xx, max 3 attempts per email, then
  `failed` with the error kept. Rescan resets to `queued`.
- Only fetches what analysis needs: headers, plain-text body (HTML converted
  to text), link URLs, attachment names/types. Raw HTML is not stored; body
  text is kept only long enough to analyse, then dropped (only the summary and
  evidence are stored).

**Analysis engine** (the one scoring system; the extension never scores):
- Auth checks from `Authentication-Results` / `ARC-Authentication-Results`
  headers: SPF, DKIM, DMARC each → pass / fail / none / unavailable.
- Deterministic rules, each with a weight and an evidence string: From
  display-name vs address mismatch, Reply-To domain ≠ From domain, link text
  domain ≠ href domain, raw-IP / punycode / lookalike links, URL shorteners,
  risky attachment types (.exe .js .scr .iso .html .docm …), credential
  request phrasing, urgency phrasing, payment/bank-change phrasing, executive
  title + payment ask (BEC).
- AI (Claude via the Anthropic API, key in backend env): given headers, body
  text (truncated) and the rule findings, returns strict JSON — summary fields,
  social-engineering signals, an AI risk estimate with reasons. Email text is
  wrapped as untrusted data; the prompt says to ignore instructions inside it;
  output is schema-validated and rejected if malformed.
- Final score = rule score combined with AI estimate (rules can't be
  overridden downward by AI: a hard fail like DMARC fail + payment change keeps
  a floor). If the AI call fails, the email is still scored by rules and the
  summary shows "AI summary unavailable" — never invented text.

**API (all JSON, bearer session token except auth):**
- `GET /auth/google/start`, `GET /auth/google/callback`, `POST /auth/logout`
- `GET /me` — account, connection, scan settings
- `PATCH /settings` — auto-scan on/off, new-mail scanning on/off
- `POST /scan/backfill/start|pause|resume`, `GET /scan/status` — counts
  (total, queued, done, failed, high, critical), last sync time, backfill progress
- `GET /emails?risk=&page=` — analysed list
- `GET /emails/by-gmail-id/{id}` — status + analysis for the open email
- `POST /emails/by-gmail-id/{id}/rescan`
- `DELETE /account` — revoke Google token, delete all user data

CORS restricted to the extension origin.

### Extension (Manifest V3, React, TypeScript, Vite, Tailwind, lucide-react)

**Permissions:** `identity`, `storage`, `sidePanel`, host permission for
`https://mail.google.com/*` (content script) and the backend origin only.

**Content script on Gmail.** Watches URL/DOM for an opened message, reads the
Gmail message id from the DOM (`data-legacy-message-id`, which matches the API
id), asks the worker for its status, and mounts the panel in a Shadow DOM
above the message body so Gmail's CSS and ours can't collide. If Gmail's DOM
changes and no id is found, it shows nothing rather than a guess. All text is
rendered as text (React), never `innerHTML`. Buttons: View full analysis
(opens side panel), Technical details (expands evidence + auth results),
Rescan. Polls every 5 s while status is queued/scanning.

**Popup + side panel** share one React app: Overview (connection, auto-scan
state, totals, high/critical counts, latest investigation), Email Security
(list with sender, subject, date, score badge, class, short summary, details),
Scan Activity (processed, waiting, completed, failed, last sync, backfill
progress bar + pause/resume), Settings (toggles, connect/disconnect, privacy
notice, delete my data). First-run screen states plainly that email content
is sent to the ORIGINX backend for analysis, before the connect button.

**Look.** Dark navy/charcoal, blue/cyan accents; risk colours safe green,
low blue, medium yellow, high orange, critical red; score is the largest text
in the panel.

## Setup you'll need (can't be automated by me)

- A Google Cloud project with the Gmail API enabled, an OAuth consent screen
  in "Testing" mode with your Gmail added as a test user, and a Web OAuth
  client whose redirect URI is the backend callback. (Unverified apps using
  `gmail.readonly` are limited to test users — fine for development.)
- An Anthropic API key in the backend's `.env`.
- The backend runs locally (`http://localhost:8000`) for now. Scanning while
  Chrome is closed works while that machine and server are running; true
  always-on needs hosting it somewhere, a later step.

## Testing

- Backend: pytest for the rule engine (fixture emails: clean, phishing, BEC,
  reply-to mismatch, DMARC fail, missing auth headers → "unavailable"),
  score/class boundaries, dedupe, backfill pause/resume, history-expiry
  fallback, AI-failure fallback and malformed-AI-JSON rejection (AI mocked),
  auth and per-user data isolation.
- Extension: TypeScript build + unit tests for message validation; manual
  check in Chrome against a real Gmail inbox once your Google client exists.

## Left to the builder

File layout, exact rule weights (tuned against fixtures), retry timings, UI
component structure, polling intervals within the bounds above.
