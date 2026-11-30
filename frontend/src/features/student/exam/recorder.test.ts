import { describe, expect, it, vi } from "vitest";

import { EventRecorder, type RecordedEvent } from "./recorder";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("EventRecorder", () => {
  it("numbers events sequentially and keeps numbering across reloads", async () => {
    const storage = memoryStorage();
    let t = 0;
    const sent: RecordedEvent[][] = [];
    const send = vi.fn(async (batch: RecordedEvent[]) => void sent.push(batch));
    const first = new EventRecorder("a1", true, send, () => t, storage);
    first.record("session_start");
    t = 1500;
    first.record("item_view", "q1");
    await first.flush();
    expect(sent[0].map((e) => [e.sequence_no, e.event_type, e.client_offset_ms])).toEqual([
      [0, "session_start", 0],
      [1, "item_view", 1500],
    ]);

    const reloaded = new EventRecorder("a1", true, send, () => 2000, storage);
    expect(reloaded.isFresh).toBe(false);
    reloaded.record("answer_select", "q1");
    await reloaded.flush();
    expect(sent[1][0].sequence_no).toBe(2);
  });

  it("keeps events queued when sending fails and retries them later", async () => {
    const storage = memoryStorage();
    const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const rec = new EventRecorder("a2", true, send, () => 10, storage);
    rec.record("item_view", "q1");
    await expect(rec.flush()).rejects.toThrow("offline");
    expect(rec.pendingCount).toBe(1);
    await rec.flush();
    expect(rec.pendingCount).toBe(0);
    expect(send).toHaveBeenLastCalledWith([expect.objectContaining({ sequence_no: 0 })]);
  });

  it("records nothing when the student declined interaction capture", async () => {
    const send = vi.fn();
    const rec = new EventRecorder("a3", false, send, () => 0, memoryStorage());
    rec.record("item_view", "q1");
    await rec.flush();
    expect(rec.pendingCount).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("drain retries until the queue is empty", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("blip")).mockResolvedValue(undefined);
    const rec = new EventRecorder("a4", true, send, () => 0, memoryStorage());
    rec.record("submit");
    await expect(rec.drain()).resolves.toBe(true);
  });
});
