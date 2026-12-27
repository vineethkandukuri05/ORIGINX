import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { AUTH_LABEL } from "../shared/risk";
import type { EmailDetail } from "../shared/types";
import { ScoreBlock } from "./RiskBadge";

const ACTION: Record<string, string> = {
  reply: "Reply", pay: "Make a payment", verify: "Verify information", attend: "Attend a meeting",
  task: "Complete a task", none: "No action needed", unclear: "Unclear",
};

const KIND: Record<string, string> = {
  amount: "Amount", date: "Date", deadline: "Deadline", meeting: "Meeting", link: "Link",
  document: "Document", credential_request: "Asks for login details",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
      <div className="text-sm leading-relaxed text-slate-200">{children}</div>
    </section>
  );
}

/** Everything here is text from the email or the backend, rendered as React text nodes only. */
export function AnalysisDetail({ detail, compact = false, showTechnical = false }: { detail: EmailDetail; compact?: boolean; showTechnical?: boolean }) {
  const [tech, setTech] = useState(showTechnical);
  const a = detail.analysis;
  if (!a) return null;
  const s = a.summary;
  const reasons = [...a.evidence.map((e) => e.title), ...(s?.security_concerns ?? [])];
  const uniqueReasons = [...new Set(reasons)];

  return (
    <div className="space-y-4">
      <ScoreBlock cls={a.risk_class} score={a.score} />
      {!compact && detail.email && (
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium text-slate-100">{detail.email.subject || "(no subject)"}</p>
          <p className="truncate text-slate-400">{detail.email.from_name ? `${detail.email.from_name} · ` : ""}{detail.email.from_addr}</p>
        </div>
      )}

      <Section title="AI summary">
        {s ? (
          <>
            <p>{s.about}</p>
            {s.uncertain && <p className="mt-1 text-xs text-yellow-300">The AI wasn't fully sure about this email. Read it carefully.</p>}
          </>
        ) : (
          <p className="text-slate-400">AI summary unavailable. The score comes from ORIGINX's automated checks only.</p>
        )}
      </Section>

      {!compact && s && (
        <>
          <Section title="What the sender wants"><p>{s.sender_wants}</p></Section>
          {s.key_info.length > 0 && (
            <Section title="Important information">
              <ul className="space-y-0.5">
                {s.key_info.map((k, i) => (
                  <li key={i}><span className="text-slate-400">{KIND[k.kind] ?? k.kind}: </span><span className="break-all">{k.value}</span></li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Do I need to take action?">
            <p><span className="font-medium">{ACTION[s.action_needed] ?? s.action_needed}</span>{s.action_detail ? ` — ${s.action_detail}` : ""}</p>
          </Section>
        </>
      )}

      {uniqueReasons.length > 0 && (
        <Section title="Why is it suspicious?">
          <ul className="list-disc space-y-0.5 pl-4">{uniqueReasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </Section>
      )}

      <Section title="Recommended action"><p className="font-medium">{a.recommended_action}</p></Section>

      <div>
        <button type="button" onClick={() => setTech(!tech)} aria-expanded={tech}
          className="flex items-center gap-1 text-xs font-medium text-sky-300 hover:text-sky-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded">
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${tech ? "rotate-180" : ""}`} aria-hidden />
          {tech ? "Hide technical details" : "Show technical details"}
        </button>
        {tech && (
          <div className="mt-2 space-y-3 rounded-lg bg-navy-950/60 p-3 text-xs">
            <dl className="grid grid-cols-3 gap-2">
              {(["spf", "dkim", "dmarc"] as const).map((k) => (
                <div key={k}>
                  <dt className="uppercase text-slate-500">{k}</dt>
                  <dd className={`font-semibold ${AUTH_LABEL[a.auth[k]].cls}`}>{AUTH_LABEL[a.auth[k]].text}</dd>
                </div>
              ))}
            </dl>
            {a.evidence.length > 0 ? (
              <ul className="space-y-1.5">
                {a.evidence.map((e) => (
                  <li key={e.code}>
                    <span className="font-medium text-slate-200">{e.title}</span>
                    <span className="text-slate-500"> · +{e.weight}{e.hard ? " · severe" : ""}</span>
                    <p className="break-words text-slate-400">{e.evidence}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-400">No rule-based warnings.</p>
            )}
            <p className="text-slate-500">"Unavailable" means the email carried no result for that check, not that it failed.</p>
          </div>
        )}
      </div>
    </div>
  );
}
