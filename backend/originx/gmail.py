"""Read-only Gmail API client. Only GET requests are ever sent to Gmail."""
import time

import httpx

from .config import get_settings

API = "https://gmail.googleapis.com/gmail/v1/users/me"
TOKEN_URL = "https://oauth2.googleapis.com/token"
PAGE = 100
TRIES = 3


class GmailAuthRevoked(Exception):
    """The user revoked access or the refresh token is no longer valid."""


class HistoryExpired(Exception):
    """The stored historyId is too old for Gmail to answer."""


class GmailRateLimited(Exception):
    """Gmail kept returning 429/5xx after retries."""


class GmailNotFound(Exception):
    """The message does not exist in this mailbox."""


def _reason(r: httpx.Response) -> str:
    try:
        return r.json()["error"]["errors"][0]["reason"]
    except (ValueError, KeyError, IndexError, TypeError):
        return ""


class GmailClient:
    def __init__(self, refresh_token: str, sleep=time.sleep, http: httpx.Client | None = None):
        self._refresh = refresh_token
        self._access: str | None = None
        self._sleep = sleep
        self._http = http or httpx.Client(timeout=20)

    def _token(self) -> str:
        s = get_settings()
        r = self._http.post(TOKEN_URL, data={"client_id": s.google_client_id, "client_secret": s.google_client_secret,
                                             "refresh_token": self._refresh, "grant_type": "refresh_token"})
        if r.status_code in (400, 401) and r.json().get("error") in ("invalid_grant", "unauthorized_client"):
            raise GmailAuthRevoked()
        if r.status_code != 200:
            raise GmailRateLimited(f"token refresh failed: {r.status_code}")
        self._access = r.json()["access_token"]
        return self._access

    def _get(self, path: str, params: dict | None = None) -> httpx.Response:
        refreshed = False
        for attempt in range(TRIES):
            token = self._access or self._token()
            r = self._http.get(f"{API}{path}", params=params, headers={"Authorization": f"Bearer {token}"})
            if r.status_code == 401 and not refreshed:
                self._access, refreshed = None, True
                continue
            if r.status_code == 403 and _reason(r) in ("insufficientPermissions", "forbidden", "accessNotConfigured"):
                raise GmailAuthRevoked(_reason(r))
            if r.status_code == 429 or r.status_code >= 500 or (r.status_code == 403 and "RateLimit" in _reason(r)):
                if attempt < TRIES - 1:
                    self._sleep(2 ** attempt)
                continue
            return r
        raise GmailRateLimited(f"{path}: {r.status_code}")

    def list_ids(self, page_token: str | None, q: str | None = None) -> tuple[list[str], str | None, int]:
        params = {"maxResults": PAGE}
        if page_token:
            params["pageToken"] = page_token
        if q:
            params["q"] = q
        r = self._get("/messages", params)
        r.raise_for_status()
        d = r.json()
        return [m["id"] for m in d.get("messages", [])], d.get("nextPageToken"), d.get("resultSizeEstimate", 0)

    def get(self, msg_id: str) -> dict:
        r = self._get(f"/messages/{msg_id}", {"format": "full"})
        if r.status_code in (400, 404):
            raise GmailNotFound(msg_id)
        r.raise_for_status()
        return r.json()

    def history(self, start_id: str) -> tuple[list[str], str]:
        ids: list[str] = []
        params = {"startHistoryId": start_id, "historyTypes": "messageAdded", "maxResults": 500}
        while True:
            r = self._get("/history", params)
            if r.status_code == 404:
                raise HistoryExpired()
            r.raise_for_status()
            d = r.json()
            for h in d.get("history", []):
                for added in h.get("messagesAdded", []):
                    m = added["message"]
                    labels = set(m.get("labelIds", []))
                    if "DRAFT" in labels or ("SENT" in labels and "INBOX" not in labels):
                        continue
                    if m["id"] not in ids:
                        ids.append(m["id"])
            if not d.get("nextPageToken"):
                return ids, d.get("historyId", start_id)
            params["pageToken"] = d["nextPageToken"]

    def profile_history_id(self) -> str:
        r = self._get("/profile")
        r.raise_for_status()
        return r.json()["historyId"]
