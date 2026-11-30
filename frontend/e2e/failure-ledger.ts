/** Playwright reporter: failing browser tests go to the test-failure ledger; passing ones leave nothing. */
import { relative } from "node:path";

import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";

import { notePass, recordFailure, REPO, writeIndex } from "./ledger-core";

export default class FailureLedgerReporter implements Reporter {
  private failed = new Set<string>();
  private count = 0;

  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent.project()?.name ?? "desktop";
    const file = relative(`${REPO}/frontend`, test.location.file);
    const titles = test.titlePath().slice(3);
    // Identity is the file and the title, never the line number: lines move whenever the spec is edited,
    // and a stale line would rerun a different test (or none) when the failure is reproduced or resolved.
    const name = `${file} › ${titles.join(" › ")} [${project}]`;
    if (result.status === "failed" || result.status === "timedOut") {
      const error = result.errors[0];
      const env = ["E2E_DB", "E2E_API_PORT", "E2E_WEB_PORT"]
        .filter((k) => process.env[k])
        .map((k) => `${k}=${process.env[k]}`)
        .join(" ");
      const id = recordFailure({
        suite: "e2e",
        test: name,
        message: result.status === "timedOut" ? `TimeoutError: test timed out after ${result.duration} ms` : (error?.message ?? "Failure"),
        output: [
          ...result.errors.map((e) => `${e.message ?? ""}\n${e.stack ?? ""}\n${e.snippet ?? ""}`),
          result.stdout.length ? `----- stdout -----\n${result.stdout.join("")}` : "",
          result.stderr.length ? `----- stderr -----\n${result.stderr.join("")}` : "",
        ].join("\n"),
        durationMs: result.duration,
        reproduce: {
          cwd: "frontend",
          command: `${env ? `${env} ` : ""}npx playwright test ${file} --project=${project} --grep ${shellQuote(`${escapeRegex(titles.join(" "))}$`)}`,
        },
        extra: { retry: result.retry, project, workerIndex: result.workerIndex },
        attachments: result.attachments.filter((a) => a.path).map((a) => ({ name: a.name, path: a.path! })),
      });
      this.failed.add(id);
      this.count += 1;
    } else if (result.status === "passed") {
      notePass("e2e", name, this.failed);
    }
  }

  onEnd(_result: FullResult): void {
    writeIndex();
    if (this.count) console.log(`\n${this.count} failure(s) recorded in test-failures/open/ (see test-failures/README.md).`);
  }

  printsToStdio(): boolean {
    return false;
  }
}

/** Playwright matches --grep against the joined title path: escape it to match this one test only. */
export function escapeRegex(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

export function shellQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}
