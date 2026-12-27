import type { AuthValue, RiskClass } from "./types";

interface RiskStyle { label: string; hex: string; badge: string }

const STYLES: Record<RiskClass, RiskStyle> = {
  SAFE: { label: "Safe", hex: "#22c55e", badge: "bg-green-500/15 text-green-300 ring-green-500/40" },
  LOW: { label: "Low risk", hex: "#3b82f6", badge: "bg-blue-500/15 text-blue-300 ring-blue-500/40" },
  MEDIUM: { label: "Medium risk", hex: "#eab308", badge: "bg-yellow-500/15 text-yellow-300 ring-yellow-500/40" },
  HIGH: { label: "High risk", hex: "#f97316", badge: "bg-orange-500/15 text-orange-300 ring-orange-500/40" },
  CRITICAL: { label: "Critical risk", hex: "#ef4444", badge: "bg-red-500/15 text-red-300 ring-red-500/40" },
};

export const riskStyle = (c: RiskClass): RiskStyle => STYLES[c];

export const AUTH_LABEL: Record<AuthValue, { text: string; cls: string }> = {
  pass: { text: "Pass", cls: "text-green-300" },
  fail: { text: "Fail", cls: "text-red-300" },
  none: { text: "None", cls: "text-yellow-300" },
  unavailable: { text: "Unavailable", cls: "text-slate-400" },
};
