"""The single ORIGINX scoring engine: auth headers + rules + AI."""
from dataclasses import asdict, dataclass

from .ai import summarize
from .parsing import ParsedEmail
from .rules import AuthResults, check_auth, run_rules, verified_bank
from .scoring import classify, combine

ENGINE_VERSION = "3"

ACTIONS = {
    "SAFE": "No security concerns found. Handle it as usual.",
    "LOW": "Probably fine, but check the sender before acting on any request.",
    "MEDIUM": "Be careful: confirm the sender is genuine before clicking links, opening attachments or replying.",
    "HIGH": "Do not reply, pay or click links until you verify the sender through a channel you already trust.",
    "CRITICAL": "Do not reply, pay or click links until you verify the sender through a channel you already trust. Consider reporting it as phishing.",
}


@dataclass
class AnalysisResult:
    score: int
    risk_class: str
    evidence: list[dict]
    auth: AuthResults
    summary: dict | None
    recommended_action: str
    engine_version: str = ENGINE_VERSION


def analyze(p: ParsedEmail, ai=summarize) -> AnalysisResult:
    auth = check_auth(p)
    findings = run_rules(p, auth)
    result = ai(p, findings)
    # Alerts, OTPs and locked statements look like phishing to the AI, so its guess doesn't score a verified bank.
    score = combine(findings, result.risk if result and not verified_bank(p) else None, auth["dmarc"] == "pass")
    cls = classify(score)
    return AnalysisResult(
        score=score,
        risk_class=cls,
        evidence=[asdict(f) for f in findings],
        auth=auth,
        summary=result.model_dump() if result else None,
        recommended_action=ACTIONS[cls],
    )
