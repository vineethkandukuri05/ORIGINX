# ORIGINX backend

FastAPI + SQLite. Holds Gmail read-only access, scans mail in the background, scores it and serves the results to the
ORIGINX Chrome extension.

## 1. Google Cloud setup (once)

1. Create a project at <https://console.cloud.google.com/>.
2. **APIs & Services → Library →** enable **Gmail API**.
3. **OAuth consent screen:** User type *External*.
   Scopes: `openid`, `.../auth/userinfo.email`, `.../auth/gmail.readonly`.
   Then choose **Publish app** so the status is *In production*. In *Testing*, Google ends Gmail access after 7 days
   and you have to reconnect every week. The app stays unverified, so Google shows a warning when you sign in:
   **Advanced → Go to ORIGINX** continues. That is fine for your own use, not for handing the app to others.
4. **Credentials → Create credentials → OAuth client ID → Web application.**
   Authorised redirect URI: `http://localhost:8000/auth/google/callback`.
   Copy the client ID and secret.

## 2. Configure

```powershell
cd backend
copy .env.example .env
```

Fill in `.env`:

| Key | Value |
|---|---|
| `FERNET_KEY` | output of `python -c "from cryptography.fernet import Fernet;print(Fernet.generate_key().decode())"` (keep it; losing it makes stored Google tokens unreadable) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | from step 1.4 |
| `EXTENSION_ORIGIN` | **required**: `chrome-extension://<id>`. The id is shown on `chrome://extensions` after loading the extension. Sign-in is refused until it is set, so no other extension can get a session |
| `ANTHROPIC_API_KEY` | your Anthropic API key. Without it, emails are still scored by the rule checks and the summary says "AI summary unavailable" |
| `ANTHROPIC_MODEL` | defaults to `claude-haiku-5-5`, the cheapest. Larger models such as `claude-opus-5-5` cost far more per email |

## 3. Run

From the `backend` folder. Use a short virtual-environment path on Windows: some compiled packages fail to load from long paths.

```powershell
python -m venv C:\ox-venv
C:\ox-venv\Scripts\pip install -e ".[dev]"
C:\ox-venv\Scripts\uvicorn originx.main:app --port 8000
```

### Start at Windows login

Run this once from the `backend` folder. It adds a Task Scheduler task named **ORIGINX server** that runs `serve.pyw` with no window at login.
Its output is in `backend/server.log`. Then use the start command below, or log in again.

```powershell
$a = New-ScheduledTaskAction -Execute C:\ox-venv\Scripts\pythonw.exe -Argument serve.pyw -WorkingDirectory "$PWD"
$t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask "ORIGINX server" -Action $a -Trigger $t -Settings $s
```

```powershell
Stop-ScheduledTask "ORIGINX server"        # stop
Start-ScheduledTask "ORIGINX server"       # start, for example after changing .env
Unregister-ScheduledTask "ORIGINX server"  # stop starting at login
```

Tests: `C:\ox-venv\Scripts\python -m pytest -q`

## How scanning works

- New mail: Gmail history is polled every 60 s per connected account (Google Pub/Sub push isn't used: it needs a public HTTPS endpoint).
- Existing mail: starts only when you press **Scan existing emails** in the extension. Pages of 100 are listed and queued; you can pause and resume.
- Each email is fetched, parsed, checked (SPF/DKIM/DMARC headers, sender/reply-to/link/attachment/content rules) and summarised by Claude. Up to 3 attempts, then it is marked failed with the reason.
- Scanning runs inside this server process, so it continues while Chrome is closed but stops when the server stops.

## Data kept

Sender, subject, date, Gmail's short preview line, Gmail ids, the score, evidence and AI summary. Full email bodies and attachments are never stored.
With an Anthropic key set, the text of each scanned email (shortened if long) is sent to Anthropic for the summary.
Google refresh tokens are encrypted with `FERNET_KEY`. **Delete my data** in the extension revokes Google access and deletes everything.
