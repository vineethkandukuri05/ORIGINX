import { riskStyle } from "../shared/risk";
import type { RiskClass } from "../shared/types";

export function RiskBadge({ cls, score }: { cls: RiskClass; score?: number }) {
  const s = riskStyle(cls);
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${s.badge}`}>
      {score !== undefined && <span className="tabular-nums">{score}</span>}
      {s.label}
    </span>
  );
}

export function ScoreBlock({ cls, score }: { cls: RiskClass; score: number }) {
  const s = riskStyle(cls);
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-baseline" style={{ color: s.hex }}>
        <span className="text-4xl font-bold tabular-nums leading-none">{score}</span>
        <span className="ml-0.5 text-sm text-slate-400">/100</span>
      </div>
      <span className="rounded-md px-2 py-1 text-xs font-bold uppercase tracking-wide" style={{ color: s.hex, backgroundColor: `${s.hex}1f` }}>
        {s.label}
      </span>
    </div>
  );
}
