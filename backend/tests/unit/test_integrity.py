"""Writing-integrity signals: what counts as evidence, how strong, and what must never be flagged."""

from __future__ import annotations

import uuid

from pathwise.modules.attempts.integrity import Answer, combine, process_signals, similar_pairs, text_signals

HONEST = (
    "Limiting reagent is the reactant which is finish first in reaction. Here hydrogen moles is 10 by 2 so 5 mol "
    "and oxygen moles is 64 by 32 so 2 mol. From equation 2 mol oxygen need 4 mol hydrogen, we are having 5 mol, "
    "so oxygen is limiting reagent and hydrogen is excess. Water formed is 4 mol that is 72 g."
)
CHATBOT = (
    "**Step 1: Balanced equation**\n2H₂ + O₂ → 2H₂O\n\n**Step 2: Moles**\nMoles of H₂ = 10 g ÷ 2 g/mol = 5 mol. "
    "Moles of O₂ = 64 g ÷ 32 g/mol = 2 mol.\n\n**Step 3: Limiting reagent**\nO₂ is the limiting reagent. "
    "It is important to note that this pivotal step underscores the role of mole ratios. I hope this helps!"
)


def _typed(text: str, deleted_share: float = 0.1) -> dict[str, int]:
    deleted = int(len(text) * deleted_share)
    return {"typed": len(text) + deleted, "pasted": 0, "deleted": deleted, "pastes": 0, "largest_paste": 0}


def test_an_honest_answer_in_a_second_language_raises_nothing() -> None:
    """Fairness: imperfect English, typed with corrections, is never a signal."""
    assert process_signals(HONEST, _typed(HONEST), provisions=False) == []
    assert text_signals(HONEST) == []
    assert combine([]) is None


def test_a_large_paste_is_strong_evidence_it_wasnt_written_in_the_box() -> None:
    writing = {"typed": 12, "pasted": len(CHATBOT), "deleted": 3, "pastes": 1, "largest_paste": len(CHATBOT)}
    [paste] = process_signals(CHATBOT, writing, provisions=False)
    assert (paste.code, paste.level) == (
        "pasted",
        "strong",
    ) and "wasn't written during the exam" in paste.text
    partly = {"typed": 300, "pasted": 150, "deleted": 20, "pastes": 1, "largest_paste": 150}
    assert [(s.code, s.level) for s in process_signals(HONEST * 2, partly, provisions=False)] == [
        ("partly_pasted", "moderate")
    ]


def test_text_that_was_neither_typed_nor_pasted_and_retyping_without_corrections() -> None:
    injected = {"typed": 40, "pasted": 0, "deleted": 0, "pastes": 0, "largest_paste": 0}
    assert [s.code for s in process_signals(HONEST, injected, provisions=False)] == ["untyped"]
    long = " ".join([HONEST] * 2)
    straight = {"typed": len(long), "pasted": 0, "deleted": 2, "pastes": 0, "largest_paste": 0}
    [s] = process_signals(long, straight, provisions=False)
    assert (s.code, s.level) == (
        "no_corrections",
        "weak",
    )  # careful writers do this too: never more than weak


def test_exam_provisions_cap_process_evidence_because_dictation_looks_like_pasting() -> None:
    writing = {"typed": 0, "pasted": len(CHATBOT), "deleted": 0, "pastes": 1, "largest_paste": len(CHATBOT)}
    [s] = process_signals(CHATBOT, writing, provisions=True)
    assert s.level == "moderate" and "exam provisions" in s.text


def test_chatbot_leftovers_are_read_from_the_text() -> None:
    signals = {s.code: s.level for s in text_signals(CHATBOT)}
    assert signals["chatbot_text"] == "strong"  # "I hope this helps!"
    assert signals["chat_formatting"] == "moderate"  # **bold** in a plain answer box
    assert signals["typography"] == "weak"  # H₂, →
    assert "chatbot_words" not in signals  # under 60 words: too little text to judge vocabulary
    assert text_signals("Furthermore, in conclusion, moreover the yield is 80%.") == []  # taught phrases


def test_copied_answers_are_paired_but_shared_textbook_phrasing_is_not() -> None:
    copied = (
        "The yield comes short because the gas bubbles sneak out through the loose cork of our delivery tube and "
        "some magnesium ribbon stays coated with a dull oxide layer that never reacts in the acid bath, so the "
        "collected volume is lower than predicted by the balanced equation we wrote in the first line."
    )
    model = "Percent yield is actual yield divided by theoretical yield times one hundred."
    others = [
        f"Student {n} wrote that percent yield is actual yield divided by theoretical yield times one hundred and "
        f"their reason number {n} was about losses while collecting gas over water in the lab {n} times over."
        for n in range(6)
    ]
    answers = [
        Answer(uuid.uuid4(), t, None)
        for t in [copied, copied.replace("loose cork", "loose stopper"), *others]
    ]
    [pair] = similar_pairs(answers, reference=model)
    assert {pair.a, pair.b} == {answers[0].response_id, answers[1].response_id}
    # The excerpt is the longest shared run (after the one word that was changed).
    assert (
        pair.level == "strong" and pair.overlap > 0.8 and "dull oxide layer that never reacts" in pair.excerpt
    )


def test_short_answers_are_never_compared_and_weak_signs_never_add_up() -> None:
    short = [Answer(uuid.uuid4(), "Law of conservation of mass.", None) for _ in range(5)]
    assert similar_pairs(short, reference="") == []
    weak = [s for s in text_signals(CHATBOT) if s.level == "weak"] * 3
    assert combine(weak) == "weak"
    paste = process_signals(
        HONEST * 2,
        {"typed": 300, "pasted": 150, "deleted": 20, "pastes": 1, "largest_paste": 150},
        provisions=False,
    )
    formatting = [s for s in text_signals(CHATBOT) if s.code == "chat_formatting"]
    assert combine(paste + formatting) == "strong"  # two independent kinds of evidence agree


def test_writing_increments_add_up_across_saves_and_reloads() -> None:
    """A reload restarts the page's counters; adding increments keeps the whole record."""
    from pathwise.modules.attempts.service import add_writing  # noqa: PLC0415

    first = add_writing(None, {"typed": 120, "pasted": 0, "deleted": 10, "pastes": 0, "largest_paste": 0})
    after_reload = add_writing(
        first, {"typed": 30, "pasted": 200, "deleted": 0, "pastes": 1, "largest_paste": 200}
    )
    assert after_reload == {"typed": 150, "pasted": 200, "deleted": 10, "pastes": 1, "largest_paste": 200}
