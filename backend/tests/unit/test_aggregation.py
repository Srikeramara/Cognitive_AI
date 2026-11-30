import uuid

from pathwise.modules.attempts.aggregation import EventRecord, aggregate
from pathwise.modules.attempts.models import InteractionEventType as E

Q1, Q2 = uuid.uuid4(), uuid.uuid4()


def ev(seq: int, kind: E, item: uuid.UUID | None, at: int) -> EventRecord:
    return EventRecord(seq, kind, item, at)


def test_dwell_time_is_attributed_to_the_viewed_item_and_revisits_counted() -> None:
    events = [
        ev(0, E.SESSION_START, None, 0),
        ev(1, E.ITEM_VIEW, Q1, 0),
        ev(2, E.ANSWER_SELECT, Q1, 20_000),
        ev(3, E.ITEM_VIEW, Q2, 30_000),
        ev(4, E.ITEM_VIEW, Q1, 90_000),  # revisit
        ev(5, E.ANSWER_CHANGE, Q1, 100_000),
        ev(6, E.SUBMIT, None, 110_000),
    ]
    result = aggregate(events, end_offset_ms=120_000, max_dwell_ms=600_000)
    assert result[Q1].time_spent_ms == 30_000 + 20_000
    assert result[Q2].time_spent_ms == 60_000
    assert result[Q1].visit_count == 2 and result[Q1].revisit_offsets_ms == [90_000]
    assert result[Q1].change_count == 1
    assert result[Q1].first_answered_at_ms == 20_000
    assert result[Q2].first_answered_at_ms is None


def test_events_are_ordered_by_sequence_not_arrival() -> None:
    events = [ev(2, E.ITEM_VIEW, Q2, 10_000), ev(1, E.ITEM_VIEW, Q1, 0)]
    result = aggregate(events, end_offset_ms=25_000, max_dwell_ms=600_000)
    assert result[Q1].time_spent_ms == 10_000 and result[Q2].time_spent_ms == 15_000


def test_clock_skew_and_abandoned_views_are_clamped() -> None:
    events = [ev(0, E.ITEM_VIEW, Q1, 50_000), ev(1, E.ITEM_VIEW, Q2, 40_000)]  # negative dwell
    result = aggregate(events, end_offset_ms=10_000_000, max_dwell_ms=300_000)
    assert result[Q1].time_spent_ms == 0
    assert result[Q2].time_spent_ms == 300_000
