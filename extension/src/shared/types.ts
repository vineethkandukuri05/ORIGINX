// Mirrors of the backend REST responses (backend/originx/api.py).
export type RiskClass = "SAFE" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type EmailStatus = "queued" | "scanning" | "done" | "failed";
export type AuthValue = "pass" | "fail" | "none" | "unavailable";

export interface Me { email: string; connected: boolean; auto_scan: boolean; scan_new: boolean }

export interface Backfill { listed: number; total_estimate: number; paused: boolean; finished: boolean }

export interface ScanStatus {
  total: number; queued: number; scanning: number; done: number; failed: number;
  high: number; critical: number; last_sync_at: string | null; backfill: Backfill | null;
}

export interface EmailMeta { gmail_id: string; from_name: string | null; from_addr: string | null; subject: string | null; sent_at: string | null }

export interface EmailItem extends EmailMeta { score: number; risk_class: RiskClass; about: string | null }

export interface EmailPage { items: EmailItem[]; page: number; has_more: boolean }

export interface Evidence { code: string; title: string; evidence: string; weight: number; hard: boolean }

export interface Summary {
  about: string; sender_wants: string;
  key_info: { kind: string; value: string }[];
  action_needed: "reply" | "pay" | "verify" | "attend" | "task" | "none" | "unclear";
  action_detail: string; security_concerns: string[]; risk: number; uncertain: boolean;
}

export interface Analysis {
  score: number; risk_class: RiskClass; evidence: Evidence[];
  auth: Record<"spf" | "dkim" | "dmarc", AuthValue>;
  summary: Summary | null; recommended_action: string; analysed_at: string | null;
}

export interface EmailDetail { status: EmailStatus; error: string | null; email: EmailMeta | null; analysis: Analysis | null; connected: boolean }

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string; authRequired?: boolean };
