# Originx: Gmail security for Chrome

*Trace the origin. Expose the threat.*

Originx checks your Gmail for phishing and scams. Each email gets a risk score, the reasons for it, and a short plain-English summary.

![The Emails tab, showing made-up sample emails](docs/emails.jpg)

- A coloured mark beside each email in your inbox: green (not suspicious), orange (slightly suspicious), red (suspicious)
- A security panel inside each email you open
- Checks on the sender, links, attachments and wording, plus an optional opinion from Claude AI
- Read-only: it can't send, delete or change your email

[Download](https://github.com/vineethkandukuri05/ORIGINX/raw/main/Originx.zip) · [Install](#install) · [How to use](#how-to-use) · [Problems](#problems)

## Before you install

Originx has two parts: a Chrome extension, and a small server that **you run on your own computer**. You use your own Google and Anthropic keys, so nobody else gets your email.

- **Privacy:** if you add an Anthropic API key, the text of each scanned email is sent to Anthropic for the summary. Without a key, the safety checks still work and nothing is sent to an AI. Email text is never saved; senders, subjects, scores and summaries are saved on your computer.
- **Cost:** Originx is free. With Claude Haiku 5.5, AI use came to roughly $0.001 per email in one mailbox. You pay Anthropic directly.
- **It can be wrong.** Green doesn't guarantee that an email is safe.

You need Chrome, [Python 3.11 or newer](https://www.python.org/downloads/) and a Google account. The commands below are for Windows PowerShell.

## Install

1. [Download `Originx.zip`](https://github.com/vineethkandukuri05/ORIGINX/raw/main/Originx.zip) and extract it somewhere permanent, such as `C:\Originx`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension\dist` folder. Copy the **ID** shown on the Originx card.
3. Follow [backend/README.md](backend/README.md) to create your Google sign-in keys, fill in `.env` (the ID from step 2 goes in `EXTENSION_ORIGIN`) and start the server.
4. Click the Originx button in Chrome, then **Connect Gmail**. Google warns that the app isn't verified, because it's your own private copy: choose **Advanced**, then **Go to…**.
5. Refresh Gmail. To check older mail too, use **Settings → Scan existing emails**.

## How to use

### 1. Look at your inbox

Each email gets a coloured mark. Point your mouse at it to see the score and the reasons.

| Mark | Meaning | What to do |
|---|---|---|
| 🟢 ✓ | Not suspicious | Handle it as usual |
| 🟠 ! | Slightly suspicious | Check the sender before you click, reply or pay |
| 🔴 ✕ | Suspicious | Don't click, reply or pay until you've contacted the sender another way, such as a phone number you already trust |
| ⚪ ? | Not scanned yet | Open the email to check it now |

### 2. Open an email

The Originx panel shows:

- **Risk score** from 0 (safe) to 100 (dangerous): Safe 0–20, Low 21–40, Medium 41–60, High 61–80, Critical 81–100
- **AI summary:** what the email is about, what the sender wants, and whether you need to do anything
- **Why is it suspicious?** The warning signs that were found
- **Recommended action:** the safest next step

### 3. Click the Originx button in Chrome's toolbar

| Tab | What it's for |
|---|---|
| **Overview** | Your connected account and how many risky emails were found |
| **Emails** | All scanned emails. Choose **High** or **Critical** to see only the risky ones, or click an email for its full report. **Rescan** checks it again |
| **Activity** | Scanning progress, with a pause button |
| **Settings** | Turn automatic scanning on or off, scan existing emails, sign out, or delete your data |

New emails are checked about once a minute while the server is running. Spam and Trash aren't included when you scan existing emails.

### Stop using it

Choose **Settings → Delete my data** to remove Gmail access and all saved results. Then remove Originx in `chrome://extensions`.

## Problems

| What you see | What to do |
|---|---|
| "Can't reach the ORIGINX server" | The server isn't running. Start it again, or make it [start at Windows login](backend/README.md#start-at-windows-login) |
| Sign-in is refused or the window closes | The ID in `EXTENSION_ORIGIN` must match the one in `chrome://extensions`. It changes if you move the folder. Restart the server after editing `.env` |
| Gmail disconnects every week | Your Google app is still in *Testing*. [Publish it](backend/README.md#1-google-cloud-setup-once), then reconnect |
| No marks in the inbox | Refresh Gmail with **F5** |
| "AI summary unavailable" | Check your Anthropic key and credit. The safety checks still work without it |

**Never share your `.env` file or `originx.db`.** They hold your keys and email details.

## For developers

- `backend/`: FastAPI and SQLite. Tests: `python -m pytest -q`
- `extension/`: Manifest V3, React, TypeScript, Tailwind. Run `npm install`, then `npm test` or `npm run build` (output in `extension/dist`)
- `docs/`: design and build plan

A copy cloned with Git has no `extension/dist` until you build it. To use another server address, set `VITE_BACKEND_URL` before building, and update `host_permissions` and `connect-src` in `extension/public/manifest.json`.

To fill a database with sample emails without a Google account, run `python -m scripts.seed_demo` in `backend/`.
