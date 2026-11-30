/**
 * Interaction event recorder for a live attempt.
 *
 * - Events get a monotonically increasing sequence number that survives page reloads (localStorage),
 *   so the backend's (attempt, sequence) uniqueness makes retries idempotent.
 * - Pending events are flushed in batches every few seconds, on tab hide, and before submission.
 *   Failed flushes stay queued and are retried, so a flaky connection loses nothing.
 * - When the student declined interaction capture, the recorder is a no-op.
 */

export type EventType =
  | "session_start"
  | "item_view"
  | "answer_select"
  | "answer_change"
  | "answer_clear"
  | "flag"
  | "unflag"
  | "confidence_set"
  | "submit";

export interface RecordedEvent {
  sequence_no: number;
  event_type: EventType;
  item_id?: string | null;
  client_offset_ms: number;
  payload?: Record<string, unknown>;
}

interface Stored {
  nextSeq: number;
  pending: RecordedEvent[];
}

export type Sender = (events: RecordedEvent[]) => Promise<void>;

export class EventRecorder {
  private state: Stored;
  private flushing: Promise<void> | null = null;
  private readonly key: string;

  constructor(
    attemptId: string,
    private readonly enabled: boolean,
    private readonly send: Sender,
    private readonly now: () => number,
    private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage,
  ) {
    this.key = `pathwise.events.${attemptId}`;
    this.state = this.load();
  }

  private load(): Stored {
    try {
      const raw = this.storage.getItem(this.key);
      if (raw) return JSON.parse(raw) as Stored;
    } catch {
      /* corrupted storage: start fresh */
    }
    return { nextSeq: 0, pending: [] };
  }

  private save(): void {
    this.storage.setItem(this.key, JSON.stringify(this.state));
  }

  get pendingCount(): number {
    return this.state.pending.length;
  }

  /** True on first use for this attempt on this device (used to emit session_start once). */
  get isFresh(): boolean {
    return this.state.nextSeq === 0;
  }

  record(event_type: EventType, item_id?: string | null, payload?: Record<string, unknown>): void {
    if (!this.enabled) return;
    this.state.pending.push({
      sequence_no: this.state.nextSeq++,
      event_type,
      item_id: item_id ?? null,
      client_offset_ms: Math.max(0, Math.round(this.now())),
      ...(payload ? { payload } : {}),
    });
    this.save();
  }

  /** Send queued events. Concurrent calls share one in-flight request. */
  flush(): Promise<void> {
    if (!this.enabled || !this.state.pending.length) return Promise.resolve();
    if (this.flushing) return this.flushing;
    const batch = this.state.pending.slice(0, 200);
    this.flushing = this.send(batch)
      .then(() => {
        const sent = new Set(batch.map((e) => e.sequence_no));
        this.state.pending = this.state.pending.filter((e) => !sent.has(e.sequence_no));
        this.save();
      })
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }

  /** Flush everything, retrying a few times (used right before submitting). */
  async drain(attempts = 3): Promise<boolean> {
    for (let i = 0; i < attempts && this.state.pending.length; i++) {
      try {
        await this.flush();
      } catch {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
      }
    }
    return this.state.pending.length === 0;
  }

  clear(): void {
    this.storage.removeItem(this.key);
  }
}
