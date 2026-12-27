import type { RiskClass } from "./types";

export type Request =
  | { type: "auth/login" }
  | { type: "auth/logout" }
  | { type: "me" }
  | { type: "settings/update"; auto_scan?: boolean; scan_new?: boolean }
  | { type: "scan/status" }
  | { type: "scan/backfill"; action: "start" | "pause" | "resume" }
  | { type: "emails/list"; page: number; risk?: RiskClass }
  | { type: "emails/latest" }
  | { type: "email/get"; gmailId: string }
  | { type: "email/rescan"; gmailId: string }
  | { type: "account/delete" }
  | { type: "panel/open"; gmailId: string }
  | { type: "threads/get"; threadIds: string[] };

export const GMAIL_ID = /^[0-9a-f]{10,24}$/;
const RISKS = new Set(["SAFE", "LOW", "MEDIUM", "HIGH", "CRITICAL"]);

/** Requests a Gmail content script may send; everything else is popup/side panel only. */
export const CONTENT_ALLOWED: ReadonlySet<Request["type"]> = new Set(["email/get", "email/rescan", "panel/open", "threads/get"]);

type Check = (v: unknown) => boolean;
const isGmailId: Check = (v) => typeof v === "string" && GMAIL_ID.test(v);
const optBool: Check = (v) => v === undefined || typeof v === "boolean";

// For each type: the fields it may carry and how to check each one.
const SHAPES: Record<Request["type"], Record<string, Check>> = {
  "auth/login": {},
  "auth/logout": {},
  me: {},
  "settings/update": { auto_scan: optBool, scan_new: optBool },
  "scan/status": {},
  "scan/backfill": { action: (v) => v === "start" || v === "pause" || v === "resume" },
  "emails/list": {
    page: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1000,
    risk: (v) => v === undefined || RISKS.has(v as string),
  },
  "emails/latest": {},
  "email/get": { gmailId: isGmailId },
  "email/rescan": { gmailId: isGmailId },
  "account/delete": {},
  "panel/open": { gmailId: isGmailId },
  "threads/get": { threadIds: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 100 && v.every(isGmailId) },
};

export function isRequest(x: unknown): x is Request {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const { type, ...rest } = x as Record<string, unknown>;
  if (typeof type !== "string" || !Object.hasOwn(SHAPES, type)) return false;
  const shape = SHAPES[type as Request["type"]];
  if (Object.keys(rest).some((k) => !Object.hasOwn(shape, k))) return false;
  if (!Object.entries(shape).every(([k, check]) => check(rest[k]))) return false;
  if (type === "settings/update" && rest.auto_scan === undefined && rest.scan_new === undefined) return false;
  return true;
}
