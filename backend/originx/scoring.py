from .rules import Finding, rule_score

# Genuine codes and sign-in notices trip these all the time, so one alone needs a second opinion.
MILD = {"CREDENTIAL_REQUEST", "REPLY_TO_MISMATCH"}
MILD_WEIGHT = 10
AI_CALM = 35

HARD_FLOOR = 61  # any hard finding keeps the email at HIGH or above


def classify(score: int) -> str:
    if score <= 20:
        return "SAFE"
    if score <= 40:
        return "LOW"
    if score <= 60:
        return "MEDIUM"
    if score <= 80:
        return "HIGH"
    return "CRITICAL"


def combine(findings: list[Finding], ai_risk: int | None, verified: bool = False) -> int:
    """verified: the sender's domain passed DMARC."""
    r = rule_score(findings)
    if verified and ai_risk is not None and ai_risk <= AI_CALM and len(findings) == 1 and findings[0].code in MILD:
        r = MILD_WEIGHT
    # The AI reads attacker-written text, so apart from that one mild case it may only raise the score.
    score = r if ai_risk is None else max(r, round(0.6 * r + 0.4 * ai_risk))
    if any(f.hard for f in findings):
        score = max(score, r, HARD_FLOOR)
    return max(0, min(100, score))
