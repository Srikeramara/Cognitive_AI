/**
 * How a written answer gets into the box, as counts only (never the text or keystrokes): characters typed,
 * pasted (or dropped in) and deleted, how many pastes, and the largest one. Typing includes autocorrect,
 * predictive text and dictation, which arrive as ordinary input, so assistive input is never mistaken for a
 * paste. The page sends increments with each save and the server adds them up, so a reload or a change of
 * device mid-exam doesn't lose the record.
 */
export interface WritingStats {
  typed: number;
  pasted: number;
  deleted: number;
  pastes: number;
  largest_paste: number;
}

export const emptyWriting = (): WritingStats => ({ typed: 0, pasted: 0, deleted: 0, pastes: 0, largest_paste: 0 });

/** A paste or drop of `length` characters (counted as it happens). */
export function notePaste(stats: WritingStats, length: number): WritingStats {
  if (length <= 0) return stats;
  return { ...stats, pasted: stats.pasted + length, pastes: stats.pastes + 1, largest_paste: Math.max(stats.largest_paste, length) };
}

/**
 * The text changed from `before` to `after` characters. Growth not explained by a paste just recorded
 * (`pasting` characters) is typing; shrinking is deletion.
 */
export function noteChange(stats: WritingStats, before: number, after: number, pasting = 0): WritingStats {
  const delta = after - before;
  if (delta < 0) return { ...stats, deleted: stats.deleted - delta };
  const typed = Math.max(0, delta - pasting);
  return typed ? { ...stats, typed: stats.typed + typed } : stats;
}

/** What is left to send after a save that carried `sent` succeeded (edits made meanwhile stay pending). */
export function afterSave(pending: WritingStats, sent: WritingStats): WritingStats {
  return {
    typed: Math.max(0, pending.typed - sent.typed),
    pasted: Math.max(0, pending.pasted - sent.pasted),
    deleted: Math.max(0, pending.deleted - sent.deleted),
    pastes: Math.max(0, pending.pastes - sent.pastes),
    largest_paste: pending.largest_paste > sent.largest_paste ? pending.largest_paste : 0,
  };
}

export const isEmpty = (s: WritingStats) => !s.typed && !s.pasted && !s.deleted && !s.pastes;
