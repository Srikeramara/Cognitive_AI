"""Derive per-item behaviour (dwell time, visits, answer changes) from the ordered interaction event log.

Pure function over plain data so it can be unit-tested and reused by offline re-computation.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from pathwise.modules.attempts.models import InteractionEventType


@dataclass(frozen=True, slots=True)
class EventRecord:
    sequence_no: int
    event_type: InteractionEventType
    item_id: uuid.UUID | None
    offset_ms: int
    # For answer events: {"option_ids": [...]} or {"value": number}. Lets us replay the answer trajectory.
    payload: Mapping[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class ItemBehaviour:
    time_spent_ms: int = 0
    visit_count: int = 0
    change_count: int = 0
    first_answered_at_ms: int | None = None
    first_viewed_at_ms: int | None = None
    revisit_offsets_ms: list[int] = field(default_factory=list)
    # Successive answer states (payloads) in the order chosen; {"cleared": True} for a cleared answer.
    answer_states: list[dict[str, Any]] = field(default_factory=list)

    @property
    def first_answer_latency_ms(self) -> int | None:
        if self.first_answered_at_ms is None or self.first_viewed_at_ms is None:
            return None
        return max(self.first_answered_at_ms - self.first_viewed_at_ms, 0)


def aggregate(
    events: Iterable[EventRecord], *, end_offset_ms: int, max_dwell_ms: int
) -> dict[uuid.UUID, ItemBehaviour]:
    """Attribute time between consecutive ``item_view`` events to the item being viewed.

    ``end_offset_ms`` closes the final open view (submission time). Single dwell periods are clamped to
    ``[0, max_dwell_ms]`` to absorb client clock skew and abandoned tabs.
    """
    behaviour: dict[uuid.UUID, ItemBehaviour] = {}
    current: uuid.UUID | None = None
    since = 0

    def close(at: int) -> None:
        if current is not None:
            dwell = min(max(at - since, 0), max_dwell_ms)
            behaviour[current].time_spent_ms += dwell

    for ev in sorted(events, key=lambda e: e.sequence_no):
        if ev.event_type == InteractionEventType.ITEM_VIEW and ev.item_id is not None:
            close(ev.offset_ms)
            item = behaviour.setdefault(ev.item_id, ItemBehaviour())
            item.visit_count += 1
            if item.first_viewed_at_ms is None:
                item.first_viewed_at_ms = ev.offset_ms
            if item.visit_count > 1:
                item.revisit_offsets_ms.append(ev.offset_ms)
            current, since = ev.item_id, ev.offset_ms
        elif (
            ev.event_type in (InteractionEventType.ANSWER_SELECT, InteractionEventType.ANSWER_CHANGE)
            and ev.item_id
        ):
            item = behaviour.setdefault(ev.item_id, ItemBehaviour())
            if item.first_answered_at_ms is None:
                item.first_answered_at_ms = ev.offset_ms
            if ev.event_type == InteractionEventType.ANSWER_CHANGE:
                item.change_count += 1
            if "option_ids" in ev.payload or "value" in ev.payload:
                item.answer_states.append(dict(ev.payload))
        elif ev.event_type == InteractionEventType.ANSWER_CLEAR and ev.item_id:
            behaviour.setdefault(ev.item_id, ItemBehaviour()).answer_states.append({"cleared": True})
        elif ev.event_type == InteractionEventType.SUBMIT:
            close(ev.offset_ms)
            current = None

    close(end_offset_ms)
    return behaviour
