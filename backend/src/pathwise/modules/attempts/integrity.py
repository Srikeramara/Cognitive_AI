"""Writing integrity: was a written answer produced by the student, in the exam box?

What we deliberately do NOT do: score text with an "AI detector". Published detectors are unreliable and
biased (OpenAI withdrew its own classifier for low accuracy; Liang et al., 2023, found detectors flag most
essays by non-native English writers as AI-written), and most of our students write in their second
language. A false accusation does real harm, so text style alone is never more than a weak sign.

What we can stand behind, from strongest to weakest:

* Process (online tests, with interaction-capture consent): how the text got into the box. Counts of typed,
  pasted and deleted characters are recorded, never the keystrokes. Text that was pasted in large blocks
  was not written in the exam, wherever it came from (notes, a classmate, or an AI tool).
* Similarity: two students sharing long runs of unusual phrasing. Phrases in the question, the model
  answer, the rubric, or used by several classmates don't count: only rare shared wording does.
* Text artifacts: things a chatbot leaves behind and a student typing in a plain box almost never
  produces ("As an AI language model", markdown **bold** or ### headings, LaTeX).
* Weak signs: straight-through typing with almost no corrections (copying from another screen looks like
  this, but so does a careful writer), chatbot-favoured vocabulary, Unicode subscripts and arrows.

The answer's level is its strongest signal. Two moderate signals from different families (say, a large
paste and markdown artifacts) corroborate each other into a strong one; weak signs never add up to more.
Students with exam provisions may use dictation or assistive keyboards, which can look like pasting, so
their process signals are capped at moderate. Nothing here changes marks; it tells the faculty where a
conversation ("explain your answer to me") is worth having.
"""

from __future__ import annotations

import math
import re
import uuid
from collections import Counter
from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import Course, CourseOffering
from pathwise.modules.assessments.models import Assessment, AssessmentDelivery, AssessmentItem
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Response
from pathwise.modules.attempts.schemas import (
    IntegrityAnswer,
    IntegrityPair,
    IntegrityPairSide,
    IntegrityReport,
    IntegritySignal,
    IntegritySummaryRow,
)
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import StudentProfile, User
from pathwise.modules.question_bank.models import WRITTEN_TYPES, Question

Level = Literal["strong", "moderate", "weak"]
RANK: dict[str, int] = {"weak": 1, "moderate": 2, "strong": 3}
SUBMITTED = (AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED)
SHINGLE = 5
MIN_WORDS_FOR_SIMILARITY = 40

LIMITS = [
    "These are reasons for a conversation, never proof. Pathwise doesn't change marks or label students.",
    "Text style can't tell an AI from a fluent writer: published AI detectors misjudge non-native English "
    "writers, and OpenAI withdrew its own for low accuracy. So style alone is never more than a weak sign.",
    "A paste shows the text wasn't written in the exam box, not where it came from (notes, a classmate or an AI).",
    "Paper tests, and online answers without interaction-capture consent, have no writing record.",
    "A student who retypes an AI answer by hand shows only weak signs. Asking them to explain the answer "
    "in their own words is the real test.",
]

ARTIFACTS = [
    (
        re.compile(r"\bas an ai(?: language model)?\b|\bas a large language model\b", re.I),
        "says it was written by an AI",
    ),
    (
        re.compile(r"\bi hope this helps\b|\blet me know if you (?:need|have|want)\b", re.I),
        "a chatbot sign-off",
    ),
    (re.compile(r"\b(?:certainly|sure)[!,.]? here(?:'s| is)\b", re.I), "a chatbot opening"),
    (re.compile(r"\bregenerate( response)?\b|\bcopy code\b", re.I), "chatbot interface text"),
]
FORMATTING = [
    (re.compile(r"\*\*[^*\n]{2,80}\*\*"), "markdown **bold**"),
    (re.compile(r"(?m)^\s{0,3}#{1,4} \S"), "markdown headings"),
    (re.compile(r"\\\(|\\\[|\\frac\{|\\times|\$\$"), "LaTeX maths"),
]
TYPOGRAPHY = re.compile(r"[₀-₉⁰-⁹→⟶⇌—]")
# Words chatbots overuse that students in Indian classrooms rarely write. ("Furthermore", "moreover" and
# "in conclusion" are taught for formal answers, so they are not on this list.)
CHATBOT_WORDS = re.compile(
    r"\b(?:delve|delves|delving|tapestry|multifaceted|intricate|pivotal|nuanced|realm|testament|"
    r"underscores|showcasing|it is important to note|it's worth noting)\b",
    re.I,
)
WORD = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")


@dataclass
class Signal:
    code: str
    family: Literal["process", "similarity", "text"]
    level: Level
    text: str


@dataclass
class Answer:
    response_id: uuid.UUID
    text: str
    writing: dict[str, int] | None
    provisions: bool = False
    signals: list[Signal] = field(default_factory=list)

    @property
    def words(self) -> list[str]:
        return WORD.findall(self.text.lower())


def _pct(x: float) -> str:
    return f"{round(100 * x)}%"


def process_signals(text: str, writing: dict[str, int] | None, *, provisions: bool) -> list[Signal]:
    if not writing:
        return []
    typed, pasted = writing.get("typed", 0), writing.get("pasted", 0)
    deleted, largest = writing.get("deleted", 0), writing.get("largest_paste", 0)
    length, words = len(text), len(WORD.findall(text.lower()))
    out: list[Signal] = []
    share = pasted / max(1, typed + pasted)
    if share >= 0.8 and largest >= 200:
        out.append(
            Signal(
                "pasted",
                "process",
                "strong",
                f"About {_pct(share)} of this answer was pasted into the box ({largest} characters in one go), "
                "so it wasn't written during the exam.",
            )
        )
    elif share >= 0.3 and largest >= 100:
        out.append(
            Signal(
                "partly_pasted", "process", "moderate", f"About {_pct(share)} of this answer was pasted in."
            )
        )
    elif length >= 200 and typed + pasted < 0.5 * length:
        out.append(
            Signal(
                "untyped",
                "process",
                "moderate",
                "Most of this text arrived without being typed or pasted (a browser extension or tool may have inserted it).",
            )
        )
    elif words >= 80 and pasted == 0 and typed and deleted / typed < 0.02:
        out.append(
            Signal(
                "no_corrections",
                "process",
                "weak",
                f"Typed straight through with almost no corrections ({deleted} deleted of {typed} characters). "
                "Copying from another screen looks like this, but so does a careful writer.",
            )
        )
    if provisions:
        for s in out:
            if s.level == "strong":
                s.level = "moderate"
                s.text += " This student has exam provisions: dictation or an assistive keyboard can look like pasting."
    return out


def text_signals(text: str) -> list[Signal]:
    out: list[Signal] = []
    found = [name for pattern, name in ARTIFACTS if pattern.search(text)]
    if found:
        out.append(Signal("chatbot_text", "text", "strong", f"Contains chatbot text: {', '.join(found)}."))
    formatting = [name for pattern, name in FORMATTING if pattern.search(text)]
    if formatting:
        out.append(
            Signal(
                "chat_formatting",
                "text",
                "moderate",
                f"Formatting a student rarely types in a plain answer box: {', '.join(formatting)} "
                "(typical of text copied from a chat tool).",
            )
        )
    words = WORD.findall(text.lower())
    vocab = {m.group(0).lower() for m in CHATBOT_WORDS.finditer(text)}
    symbols = TYPOGRAPHY.findall(text)
    if len(vocab) >= 2 and len(words) >= 60:
        out.append(
            Signal(
                "chatbot_words", "text", "weak", f"Uses words chatbots overuse: {', '.join(sorted(vocab))}."
            )
        )
    if len(symbols) >= 3:
        out.append(
            Signal(
                "typography",
                "text",
                "weak",
                "Uses characters that are hard to type on an exam keyboard (subscripts, arrows, em dashes).",
            )
        )
    return out


def _shingles(words: list[str]) -> list[tuple[str, ...]]:
    return [tuple(words[i : i + SHINGLE]) for i in range(len(words) - SHINGLE + 1)]


@dataclass
class Pair:
    a: uuid.UUID
    b: uuid.UUID
    shared: int
    overlap: float
    level: Level
    excerpt: str


def similar_pairs(answers: list[Answer], reference: str) -> list[Pair]:
    """Pairs sharing long runs of rare wording (phrases from the question, the model answer, the rubric, or
    used by several classmates don't count)."""
    eligible = [a for a in answers if len(a.words) >= MIN_WORDS_FOR_SIMILARITY]
    if len(eligible) < 2:
        return []
    sets = {a.response_id: set(_shingles(a.words)) for a in eligible}
    seen_in: Counter[tuple[str, ...]] = Counter()
    for s in sets.values():
        seen_in.update(s)
    common_at = max(3, math.ceil(0.05 * len(eligible)) + 1)
    expected = set(_shingles(WORD.findall(reference.lower())))
    rare = {sh for sh, n in seen_in.items() if n < common_at and sh not in expected}
    out = []
    for i, a in enumerate(eligible):
        for b in eligible[i + 1 :]:
            shared = sets[a.response_id] & sets[b.response_id] & rare
            if not shared:
                continue
            overlap = len(shared) / min(len(sets[a.response_id]), len(sets[b.response_id]))
            level: Level | None = (
                "strong"
                if overlap >= 0.5 and len(shared) >= 36
                else "moderate"
                if overlap >= 0.3 and len(shared) >= 20
                else None
            )
            if level is None:
                continue
            out.append(
                Pair(
                    a.response_id,
                    b.response_id,
                    len(shared) + SHINGLE - 1,
                    overlap,
                    level,
                    _excerpt(a.words, shared),
                )
            )
    return out


def _excerpt(words: list[str], shared: set[tuple[str, ...]], limit: int = 30) -> str:
    """The longest run of shared wording, as the faculty would read it side by side."""
    best: tuple[int, int] = (0, 0)
    start = None
    for i, sh in enumerate([*_shingles(words), ("",)]):
        if sh in shared:
            start = i if start is None else start
        elif start is not None:
            if i - start > best[1] - best[0]:
                best = (start, i)
            start = None
    run = words[best[0] : best[1] + SHINGLE - 1]
    return " ".join(run[:limit]) + (" …" if len(run) > limit else "")


def combine(signals: list[Signal]) -> Level | None:
    if not signals:
        return None
    top = max(signals, key=lambda s: RANK[s.level]).level
    families = {s.family for s in signals if RANK[s.level] >= RANK["moderate"]}
    if top == "moderate" and len(families) >= 2:
        return "strong"  # two independent kinds of evidence point the same way
    return top


async def _report(db: AsyncSession, assessment: Assessment) -> IntegrityReport:
    rows = (
        await db.execute(
            select(AssessmentItem, Question)
            .join(Question, Question.id == AssessmentItem.question_id)
            .where(AssessmentItem.assessment_id == assessment.id)
            .order_by(AssessmentItem.position)
        )
    ).all()
    labels = item_labels((i.id, i.choice_group) for i, _ in rows)
    written = [(i, q) for i, q in rows if q.question_type in WRITTEN_TYPES]
    answers_out: list[IntegrityAnswer] = []
    pairs_out: list[IntegrityPair] = []
    checked = with_process = 0
    if assessment.delivery == AssessmentDelivery.ONLINE and written:
        records = (
            await db.execute(
                select(Response, Attempt, User, StudentProfile.roll_number)
                .join(Attempt, Attempt.id == Response.attempt_id)
                .join(User, User.id == Attempt.student_id)
                .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
                .where(
                    Attempt.assessment_id == assessment.id,
                    Attempt.status.in_(SUBMITTED),
                    Response.item_id.in_([i.id for i, _ in written]),
                    Response.text_value.is_not(None),
                )
            )
        ).all()
        by_item: dict[uuid.UUID, list[tuple[Answer, Response, Attempt, User, str | None]]] = {}
        for r, attempt, user, roll in records:
            if not (r.text_value or "").strip():
                continue
            answer = Answer(r.id, r.text_value or "", r.writing, provisions=attempt.time_multiplier > 1.0)
            by_item.setdefault(r.item_id, []).append((answer, r, attempt, user, roll))
        for item, q in written:
            entries = by_item.get(item.id, [])
            reference = " ".join(
                [
                    q.stem,
                    q.explanation or "",
                    *(q.accepted_answers or []),
                    *(str(x.get("label", "")) for x in q.rubric or []),
                ]
            )
            for answer, *_ in entries:
                answer.signals += process_signals(answer.text, answer.writing, provisions=answer.provisions)
                answer.signals += text_signals(answer.text)
            people = {a.response_id: (u, roll) for a, _, _, u, roll in entries}
            answers_by_id = {a.response_id: a for a, *_ in entries}
            for pair in similar_pairs([a for a, *_ in entries], reference):
                for me, other in ((pair.a, pair.b), (pair.b, pair.a)):
                    who = people[other][0].full_name
                    answers_by_id[me].signals.append(
                        Signal(
                            "shared_wording",
                            "similarity",
                            pair.level,
                            f"Shares {pair.shared} words of unusual wording with {who}'s answer "
                            f"({_pct(pair.overlap)} of the shorter answer).",
                        )
                    )
                pairs_out.append(
                    IntegrityPair(
                        item_id=item.id,
                        label=labels[item.id],
                        a=IntegrityPairSide(
                            response_id=pair.a,
                            full_name=people[pair.a][0].full_name,
                            roll_number=people[pair.a][1],
                        ),
                        b=IntegrityPairSide(
                            response_id=pair.b,
                            full_name=people[pair.b][0].full_name,
                            roll_number=people[pair.b][1],
                        ),
                        shared_words=pair.shared,
                        overlap_pct=round(100 * pair.overlap, 1),
                        level=pair.level,
                        excerpt=pair.excerpt,
                    )
                )
            for answer, r, attempt, user, roll_no in entries:
                checked += 1
                with_process += r.writing is not None
                level = combine(answer.signals)
                if level is None:
                    continue
                answers_out.append(
                    IntegrityAnswer(
                        response_id=r.id,
                        attempt_id=attempt.id,
                        student_id=user.id,
                        full_name=user.full_name,
                        roll_number=roll_no,
                        item_id=item.id,
                        label=labels[item.id],
                        words=len(answer.words),
                        level=level,
                        provisions=answer.provisions,
                        process_recorded=r.writing is not None,
                        signals=[
                            IntegritySignal(code=s.code, family=s.family, level=s.level, text=s.text)
                            for s in sorted(answer.signals, key=lambda s: -RANK[s.level])
                        ],
                    )
                )
    answers_out.sort(key=lambda a: (-RANK[a.level], a.label, a.full_name))
    counts = Counter(a.level for a in answers_out)
    return IntegrityReport(
        assessment_id=assessment.id,
        written_items=len(written),
        answers_checked=checked,
        with_process_data=with_process,
        counts={k: counts.get(k, 0) for k in ("strong", "moderate", "weak")},
        answers=answers_out,
        pairs=sorted(pairs_out, key=lambda p: (-RANK[p.level], -p.overlap_pct)),
        limits=LIMITS,
    )


async def report(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> IntegrityReport:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    out = await _report(db, assessment)
    await record(db, actor, "assessment.integrity_viewed", "assessment", assessment.id, details=out.counts)
    return out


async def summary(db: AsyncSession, actor: Actor) -> list[IntegritySummaryRow]:
    """Admin: every online assessment with written answers, and how many answers show each level."""
    rows = (
        await db.execute(
            select(Assessment, Course.code)
            .join(CourseOffering, CourseOffering.id == Assessment.offering_id)
            .join(Course, Course.id == CourseOffering.course_id)
            .where(
                Course.institution_id == actor.institution_id,
                Assessment.delivery == AssessmentDelivery.ONLINE,
            )
            .order_by(Assessment.opens_at.desc().nulls_last())
        )
    ).all()
    out = []
    for assessment, code in rows:
        r = await _report(db, assessment)
        if not r.answers_checked:
            continue
        out.append(
            IntegritySummaryRow(
                assessment_id=assessment.id,
                title=assessment.title,
                short_code=assessment.short_code,
                course_code=code,
                answers_checked=r.answers_checked,
                strong=r.counts["strong"],
                moderate=r.counts["moderate"],
                weak=r.counts["weak"],
            )
        )
    await record(db, actor, "institution.integrity_summary_viewed", "institution", actor.institution_id)
    return out
