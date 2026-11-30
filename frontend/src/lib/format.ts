/** Formatting helpers. Dates are always shown in Indian Standard Time, DD Mon YYYY. */

const IST = "Asia/Kolkata";

export function formatDate(value?: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }).format(
    new Date(value),
  );
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  const date = formatDate(value);
  const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST })
    .format(d)
    .toUpperCase();
  return `${date}, ${time} IST`;
}

/** Value for <input type="datetime-local"> in IST from an ISO string. */
export function toIstInput(value?: string | null): string {
  if (!value) return "";
  const d = new Date(new Date(value).getTime() + 5.5 * 3600_000);
  return d.toISOString().slice(0, 16);
}

/** ISO string from an IST <input type="datetime-local"> value. */
export function fromIstInput(value: string): string | null {
  if (!value) return null;
  return new Date(`${value}:00+05:30`).toISOString();
}

export function pct(value?: number | null, digits = 0): string {
  if (value === null || value === undefined) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

export function marks(obtained?: number | null, max?: number | null): string {
  if (obtained === null || obtained === undefined || !max) return "—";
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  return `${fmt(obtained)}/${fmt(max)}`;
}

export function ratio(value?: number | null): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(1)}×`;
}

export function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function initials(name: string): string {
  return name
    .replace(/^(Dr|Prof|Mr|Ms|Mrs)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

export function humanise(value: string): string {
  return value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export const ASSESSMENT_TYPE_LABEL: Record<string, string> = {
  unit_test: "Unit test",
  quiz: "Quiz",
  mid_semester: "Mid-semester exam",
  end_semester: "End-semester exam",
  assignment: "Assignment",
  practice: "Practice",
};

export const BLOOM_LABEL: Record<number, string> = {
  1: "BTL-1 Remember",
  2: "BTL-2 Understand",
  3: "BTL-3 Apply",
  4: "BTL-4 Analyse",
  5: "BTL-5 Evaluate",
  6: "BTL-6 Create",
};

/** A test length in words: 180 → "3 h", 90 → "1 h 30 min", 45 → "45 min". */
export function hoursMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}
