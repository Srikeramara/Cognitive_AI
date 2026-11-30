/**
 * Shared writer for the test-failure ledger (<repo>/test-failures, see its README). Used by the Playwright
 * and Vitest reporters. Same record format as the backend's pytest plugin, so one tool reads them all.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, appendFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(here, "../..");
const LEDGER = process.env.PATHWISE_TEST_LEDGER ?? join(REPO, "test-failures");
const OPEN = join(LEDGER, "open");

export interface FailureInput {
  suite: "e2e" | "frontend-unit";
  test: string;
  message: string;
  output: string;
  durationMs: number;
  reproduce: { cwd: string; command: string };
  extra?: Record<string, unknown>;
  attachments?: { name: string; path: string }[];
}

let fingerprint: string | null = null;
function codeFingerprint(): string {
  if (fingerprint) return fingerprint;
  const hash = createHash("sha1");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|css)$/.test(name)) hash.update(relative(REPO, path)).update(readFileSync(path));
    }
  };
  for (const dir of ["frontend/src", "frontend/e2e"]) walk(join(REPO, dir));
  fingerprint = hash.digest("hex").slice(0, 12);
  return fingerprint;
}

// Terminal colour codes in error messages (ESC [ … m); built from a string so the regex has no control character.
const ANSI = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*m", "g");

const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
const ist = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "+05:30");

function signature(message: string): { kind: string; first: string } {
  const clean = message.replace(ANSI, "").trim();
  const first = clean.split("\n")[0]?.slice(0, 300) ?? "";
  const kind = (first.match(/^(\w*Error)/)?.[1] ?? first.split(":")[0] ?? "Failure").slice(0, 80);
  return { kind, first };
}

export function recordFailure(input: FailureInput): string {
  const { kind, first } = signature(input.message);
  const id = `${input.suite}-` + createHash("sha1").update(`${input.suite}|${input.test}|${kind}`).digest("hex").slice(0, 10);
  const folder = join(OPEN, id);
  mkdirSync(folder, { recursive: true });
  const metaPath = join(folder, "failure.json");
  const now = new Date();
  const meta = existsSync(metaPath)
    ? JSON.parse(readFileSync(metaPath, "utf8"))
    : {
        id,
        suite: input.suite,
        test: input.test,
        signature: first || kind,
        status: "open",
        first_seen: iso(now),
        occurrences: 0,
        reproduce: input.reproduce,
        reproduction_attempts: [],
      };
  meta.occurrences += 1;
  meta.last_seen = iso(now);
  meta.last_message = first;
  meta.passes_since_last_failure = 0;
  meta.context = {
    utc: iso(now),
    ist: ist(now),
    duration_s: Math.round(input.durationMs) / 1000,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    code_fingerprint: codeFingerprint(),
    env: Object.fromEntries(
      Object.entries(process.env)
        .filter(([k]) => /^(E2E_|PATHWISE_|CI$|TZ$)/.test(k) && !/SECRET|PASSWORD|TOKEN|KEY/i.test(k))
        .map(([k, v]) => [k, (v ?? "").replace(/(:\/\/[^:/@]+:)[^@]*@/, "$1***@")]), // no passwords in URLs
    ),
    ...input.extra,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
  appendFileSync(
    join(folder, "output.txt"),
    `===== occurrence at ${iso(now)} (IST ${ist(now)}) =====\n${input.output.replace(ANSI, "")}\n\n`,
  );
  // Keep the latest occurrence's screenshot / trace / page snapshot only: enough to debug, bounded in size.
  for (const a of input.attachments ?? []) {
    if (existsSync(a.path)) copyFileSync(a.path, join(folder, `${a.name}-${basename(a.path)}`));
  }
  return id;
}

/** A test with an open record passed: count it (that's how a flaky test shows itself). */
export function notePass(suite: string, test: string, failedThisRun: Set<string>): void {
  if (!existsSync(OPEN)) return;
  for (const name of readdirSync(OPEN)) {
    const metaPath = join(OPEN, name, "failure.json");
    if (!name.startsWith(`${suite}-`) || !existsSync(metaPath) || failedThisRun.has(name)) continue;
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    if (meta.test !== test) continue;
    meta.passes_since_last_failure = (meta.passes_since_last_failure ?? 0) + 1;
    meta.last_passed = iso();
    writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
  }
}

export function writeIndex(): void {
  if (!existsSync(OPEN)) return;
  const rows = readdirSync(OPEN)
    .sort()
    .map((name) => join(OPEN, name, "failure.json"))
    .filter(existsSync)
    .map((p) => JSON.parse(readFileSync(p, "utf8")))
    .map(
      (m) =>
        `| \`${m.id}\` | ${m.suite} | \`${m.test}\` | ${m.occurrences} | ${m.passes_since_last_failure ?? 0} | ${m.status} | ${m.last_seen ?? ""} |`,
    );
  writeFileSync(
    join(LEDGER, "INDEX.md"),
    "# Open test failures\n\nGenerated. Each row is kept until it is reproduced, fixed and guarded " +
      "(`scripts/test_failures.py resolve`).\n\n| Id | Suite | Test | Failures | Passes since | Status | Last failed |\n" +
      "|---|---|---|---|---|---|---|\n" +
      (rows.length ? rows.join("\n") : "| | | No open failures | | | | |") +
      "\n",
  );
}
