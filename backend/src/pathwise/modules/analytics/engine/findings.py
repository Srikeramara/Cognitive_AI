"""Typed findings and their deterministic wording.

A finding is one evidence-backed observation with the marks at stake and a confidence level. The
template text below is always available; an AI narrator (when enabled) may only rephrase and connect
findings, never add new ones.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(slots=True)
class Finding:
    code: str
    severity: str  # high | medium | low
    confidence: str  # high | medium | low
    impact_marks: float
    evidence: dict[str, Any]
    audience: tuple[str, ...] = ("student", "faculty")
    topic: str | None = None
    items: list[int] = field(default_factory=list)  # question numbers as the student saw them
    positive: bool = False
    id: str = ""
    student_text: str = ""
    student_action: str = ""
    faculty_text: str = ""
    faculty_action: str = ""

    def as_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["audience"] = list(self.audience)
        return d


def _q(items: list[int], labels: Mapping[int, str] | None = None) -> str:
    """Q5, Q6 → "Q5(a), Q5(b)" on a paper with internal choice (``labels``: the numbers that differ)."""
    names = [f"Q{(labels or {}).get(n, n)}" for n in items[:6]]
    return ", ".join(names) + ("…" if len(items) > 6 else "")


def _pct(x: float | None) -> str:
    return "—" if x is None else f"{x:.0%}"


def _m(x: float) -> str:
    return f"{x:g}"


def render(f: Finding, labels: Mapping[int, str] | None = None) -> Finding:
    """Fill the four text fields from the finding's code and evidence."""
    e, q = f.evidence, _q(f.items, labels)
    match f.code:
        case "LOW_EFFORT":
            f.student_text = (
                f"You answered {e['rapid']} of {e['answered']} questions within a few seconds, so this test "
                "probably doesn't show what you really know."
            )
            f.student_action = "Next time give every question a real try. Even a partial attempt tells us more than a quick guess."
            f.faculty_text = (
                f"Low-effort attempt: {e['rapid']}/{e['answered']} answers were rapid guesses (effort {_pct(e['rte'])}). "
                "Marks likely underestimate ability, so no knowledge diagnosis is made."
            )
            f.faculty_action = "Have a short conversation before reading anything into these marks."
        case "SELECTIVE_GIVE_UP":
            f.student_text = (
                f"On harder questions you often moved on within seconds ({e['rapid_hard']} times: {q})."
            )
            f.student_action = "When a question looks hard, write the first step anyway. Partial working often leads to the answer."
            f.faculty_text = (
                f"Gives up quickly on hard items: {e['rapid_hard']} of {e['rapid_total']} rapid answers were on "
                "items the class found hard, with normal effort elsewhere."
            )
            f.faculty_action = (
                "Coach persistence (show how to start a hard problem) rather than re-teaching content."
            )
        case "TIME_TROUBLE":
            parts = []
            if e["unreached"]:
                parts.append(f"{e['unreached']} question(s) were never reached")
            if e["rushed"]:
                parts.append(f"{e['rushed']} near the end were answered in seconds")
            f.student_text = "You ran short of time: " + " and ".join(parts) + "."
            f.student_action = (
                "Spend less time early on: do a quick first pass of every question, then return to the long ones."
                if e.get("early_overinvest")
                else "Do a quick first pass of every question, then return to the long ones."
            )
            f.faculty_text = (
                f"Time trouble: {e['unreached']} unreached, {e['rushed']} rushed at the end; used {_pct(e['time_used'])} of the time"
                + (", with too much time spent early." if e.get("early_overinvest") else ".")
            )
            f.faculty_action = "Teach a pacing plan. If many students show this, the paper may be too long."
        case "MISCONCEPTION":
            sure = " (often while marking it 'very sure')" if e["high_confidence"] >= 2 else ""
            f.student_text = (
                f"You picked the option that {e['tag']} on {e['hits']} of {e['exposures']} questions where that "
                f"trap appeared{sure}: {q}."
            )
            f.student_action = f"Work out why '{e['tag']}' gives the wrong answer, then redo {q}."
            f.faculty_text = (
                f"Systematic misconception '{e['tag']}': chosen on {e['hits']}/{e['exposures']} exposures"
                f"{f', {e["high_confidence"]} with high confidence' if e['high_confidence'] else ''}."
            )
            f.faculty_action = "Include in the re-teach group for this misconception."
        case "ROOT_CAUSE":
            deps = ", ".join(e["dependents"])
            steps = e.get("chain", [e["root"], *e["dependents"]])
            chain = " → ".join(steps)
            # A two-step chain is already said in words; spell out the path only when it's longer.
            path = f" ({chain})" if len(steps) > 2 else ""
            f.student_text = f"Your difficulty with {deps} seems to start earlier, in {e['root']}{path}."
            f.student_action = f"Start revision with {e['root']}. {deps} should get easier after that."
            f.faculty_text = (
                f"Root cause chain {chain}: weak on {deps}, and on the prerequisite {e['root']} "
                f"({_pct(e['root_accuracy'])} correct)."
            )
            f.faculty_action = f"Re-teach {e['root']} before {deps}."
        case "RECURRING_ERROR":
            f.student_text = (
                f"Your marker noted the same mistake, “{e['tag']}”, on {e['hits']} of {e['exposures']} "
                f"written answers where it could happen: {q}."
            )
            f.student_action = (
                f"Before your next test, check every written answer for “{e['tag']}” before moving on."
            )
            f.faculty_text = (
                f"Recurring written error “{e['tag']}”: marked on {e['hits']}/{e['exposures']} answers where the "
                "rubric allowed it."
            )
            f.faculty_action = (
                "Show one model answer side by side with this error; include in the re-teach group."
            )
        case "GUESSING_COST":
            f.student_text = (
                f"Under negative marking, wrong answers cost you {_m(e['marks_lost'])} marks, "
                f"{_m(e['unsure_marks_lost'])} of them on {e['unsure_guesses']} questions you weren't sure of."
            )
            f.student_action = "Answer only when you can rule out at least two options; leaving a question blank costs nothing."
            f.faculty_text = (
                f"Lost {_m(e['marks_lost'])} marks to negative marking, {_m(e['unsure_marks_lost'])} on "
                f"{e['unsure_guesses']} unsure or rapid answers."
            )
            f.faculty_action = "Coach exam strategy: when to skip under negative marking (JEE/NEET pattern)."
        case "TOPIC_GAP":
            parts = [f"{t} ({sc})" for t, sc in zip(e["topics"], e["scores"], strict=False)]
            f.student_text = f"These topics need work: {', '.join(parts)}."
            f.student_action = f"Revise {e['topics'][0]} first: re-read the method, then redo {q}."
            classes = [
                f"{t}: {sc} vs class {_pct(c)}"
                for t, sc, c in zip(e["topics"], e["scores"], e["class"], strict=False)
            ]
            f.faculty_text = "Topic gap, well below the class: " + "; ".join(classes) + "."
            f.faculty_action = "Short targeted revision or a mentoring session on these topics."
        case "SLIPS":
            f.student_text = (
                f"{e['count']} questions you very likely knew went wrong ({q}). That's {_m(f.impact_marks)} marks "
                "you can win back with a checking routine."
            )
            f.student_action = "Keep the last 3–5 minutes to re-read what each question asks and check units."
            f.faculty_text = (
                f"Slips: {e['count']} errors on items this student had at least an 80% chance of answering "
                "correctly. Not a content gap."
            )
            f.faculty_action = "Encourage a checking routine; no re-teaching needed."
        case "SECOND_GUESSING":
            f.student_text = (
                f"You changed {e['right_to_wrong']} correct answer(s) to wrong ones ({q}), a net "
                f"{_m(e['net_marks'])} marks from changes."
            )
            f.student_action = "Change an answer only when you can say exactly why the first one was wrong."
            f.faculty_text = (
                f"Harmful answer changes: {e['right_to_wrong']} right→wrong vs {e['wrong_to_right']} wrong→right "
                f"(net {_m(e['net_marks'])} marks)."
            )
            f.faculty_action = "Discuss when changing an answer is justified."
        case "REVIEW_HELPS":
            f.student_text = (
                f"Reviewing works for you: {e['wrong_to_right']} answers changed from wrong to right "
                f"(net +{_m(e['net_marks'])} marks)."
            )
            f.student_action = "Keep a review pass at the end of every test."
            f.faculty_text = f"Effective reviewer: {e['wrong_to_right']} wrong→right changes, net +{_m(e['net_marks'])} marks."
        case "OVERCONFIDENT":
            f.student_text = (
                f"When you felt 'very sure' you were right only {_pct(e['accuracy_when_sure'])} of the time."
            )
            f.student_action = "Treat 'very sure' as a cue to check the tempting wrong options once more."
            f.faculty_text = (
                f"Overconfident: confidence exceeds accuracy by {_pct(e['bias'])}; "
                f"{_pct(e['accuracy_when_sure'])} correct when 'very sure'."
            )
            f.faculty_action = "Confidently held errors are misconceptions; prioritise them."
        case "UNDERCONFIDENT":
            f.student_text = f"You were often right even when unsure ({_pct(e['accuracy_when_unsure'])}). You know more than you think."
            f.student_action = "Trust your working. Review only where you can name a specific doubt."
            f.faculty_text = f"Underconfident: accuracy exceeds confidence by {_pct(-e['bias'])}."
            f.faculty_action = "Encouragement and low-stakes practice build confidence."
        case "CONFIDENCE_UNINFORMATIVE":
            f.student_text = "Your 'very sure' and 'not sure' answers were right about equally often."
            f.student_action = "Before rating, ask yourself: could I explain this answer to a friend?"
            f.faculty_text = "Confidence ratings don't distinguish right from wrong answers (low resolution)."
        case "STAMINA_DROP":
            f.student_text = (
                "You did noticeably better in the first half of the test than the second, even allowing for "
                "how hard the questions were."
            )
            f.student_action = "Practise full-length papers, and take a short reset every few questions."
            f.faculty_text = (
                f"Second-half drop: difficulty-adjusted performance fell by {_pct(-e['drop'])} "
                f"({_pct(e['first_half'])} → {_pct(e['second_half'])} above/below expectation)."
            )
            f.faculty_action = "Check for fatigue; consider shorter sections or moving key items earlier."
            if e.get("could_also_be"):
                topics = ", ".join(e["could_also_be"])
                f.faculty_text += (
                    f" Uncertain: the late errors are mostly in {topics}, so a gap there fits the data too."
                )
                f.faculty_action = (
                    f"A short check on {topics} early in a session will tell fatigue and a gap apart."
                )
        case "APPLICATION_GAP":
            f.student_text = (
                f"You know the concepts ({_pct(e['concept'])} correct) but applying them in multi-step problems "
                f"is harder ({_pct(e['application'])})."
            )
            f.student_action = "Practise multi-step problems: write the steps in words before calculating."
            f.faculty_text = (
                f"Application gap: concept {_pct(e['concept'])} vs application {_pct(e['application'])}."
            )
            f.faculty_action = "Worked examples, then guided multi-step practice."
        case "SLOW_APPLICATION":
            f.student_text = f"Multi-step problems took you about {e['ratio']:.1f}× the expected time, though you mostly got them right."
            f.student_action = "Timed practice: aim for about 2 minutes per multi-step problem."
            f.faculty_text = f"Correct but slow on application items ({e['ratio']:.1f}× expected time)."
            f.faculty_action = "Fluency practice with time targets, not re-teaching."
        case "FRAGILE":
            f.student_text = (
                f"{e['count']} correct answers were guesses or marked 'not sure' ({q}). Revise these too."
            )
            f.student_action = "Redo these questions without looking at the options first."
            f.faculty_text = f"Fragile successes: {e['count']} correct answers were unlikely for this student or rated 'not sure'."
        case "SLIPPING_TOPIC":
            f.student_text = f"{e['topic']} was secure earlier but slipped this time."
            f.student_action = f"A quick refresh of {e['topic']} before the next test."
            f.faculty_text = f"Retention risk: {e['topic']} secure before, {_pct(e['now'])} this time."
            f.faculty_action = "Short spaced-review task."
        case "STRENGTH":
            f.student_text = f"Doing well in: {', '.join(e['topics'])}."
            f.student_action = "Use these as a base. Help a classmate. Explaining is great revision."
            f.faculty_text = f"Strong topics: {', '.join(e['topics'])}."
        case "UNUSUAL_PATTERN":
            f.faculty_text = (
                f"Unusual response pattern for this student's level (person-fit lz {e['lz']:.1f}): misses on "
                "easier items alongside successes on harder ones."
            )
            f.faculty_action = "Worth a conversation: slips, guessing or a difficult day?"
        case _:
            f.faculty_text = f.code
    for attr in ("student_text", "student_action", "faculty_text", "faculty_action"):
        setattr(f, attr, getattr(f, attr).replace("….", "…").replace("…,", "…"))
    return f
