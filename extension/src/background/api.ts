export const BACKEND = (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "http://localhost:8000";

export class AuthError extends Error {}

export async function getToken(): Promise<string | undefined> {
  return (await chrome.storage.local.get("token")).token as string | undefined;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getToken();
  if (!token) throw new AuthError("Connect Gmail to start");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(`${BACKEND}${path}`, { ...init, headers });
  } catch {
    throw new Error("Can't reach the ORIGINX server. Is it running?");
  }
  if (res.status === 401) {
    await chrome.storage.local.remove("token");
    throw new AuthError(await detail(res, "Please connect Gmail again"));
  }
  if (!res.ok) throw new Error(await detail(res, `Server error (${res.status})`));
  return (res.status === 204 ? null : await res.json()) as T;
}

async function detail(res: Response, fallback: string): Promise<string> {
  try {
    const d = (await res.json()).detail;
    return typeof d === "string" ? d : fallback;
  } catch {
    return fallback;
  }
}
