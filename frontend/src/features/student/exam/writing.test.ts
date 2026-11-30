import { describe, expect, it } from "vitest";

import { afterSave, emptyWriting, noteChange, notePaste } from "./writing";

describe("writing record", () => {
  it("counts typing, deleting and pasting, never the text", () => {
    let s = noteChange(emptyWriting(), 0, 40); // typed 40 characters
    s = noteChange(s, 40, 35); // deleted 5
    s = notePaste(s, 300);
    s = noteChange(s, 35, 335, 300); // the growth came from the paste, not typing
    expect(s).toEqual({ typed: 40, pasted: 300, deleted: 5, pastes: 1, largest_paste: 300 });
  });

  it("a paste replacing a selection counts the removed text as deleted", () => {
    const s = noteChange(notePaste(emptyWriting(), 10), 50, 30, 10); // 30 selected, 10 pasted over it
    expect(s).toEqual({ typed: 0, pasted: 10, deleted: 20, pastes: 1, largest_paste: 10 });
  });

  it("keeps edits made while a save was in flight", () => {
    const sent = { typed: 40, pasted: 0, deleted: 5, pastes: 0, largest_paste: 0 };
    const pending = { typed: 52, pasted: 0, deleted: 5, pastes: 0, largest_paste: 0 };
    expect(afterSave(pending, sent)).toEqual({ typed: 12, pasted: 0, deleted: 0, pastes: 0, largest_paste: 0 });
  });
});
