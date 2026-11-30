/** Vitest reporter: failing unit tests go to the test-failure ledger; passing ones leave nothing. */
import { relative } from "node:path";

import type { Reporter, TestCase } from "vitest/node";

import { notePass, recordFailure, REPO, writeIndex } from "../../e2e/ledger-core";

export default class FailureLedgerVitest implements Reporter {
  private failed = new Set<string>();

  onTestCaseResult(testCase: TestCase): void {
    const result = testCase.result();
    const file = relative(`${REPO}/frontend`, testCase.module.moduleId);
    const name = `${file} › ${testCase.fullName}`;
    if (result.state === "failed") {
      const error = result.errors?.[0];
      const id = recordFailure({
        suite: "frontend-unit",
        test: name,
        message: error ? `${error.name ?? "Error"}: ${error.message}` : "Failure",
        output: (result.errors ?? []).map((e) => `${e.name}: ${e.message}\n${e.stack ?? ""}\n${e.diff ?? ""}`).join("\n"),
        durationMs: testCase.diagnostic()?.duration ?? 0,
        reproduce: { cwd: "frontend", command: `npx vitest run ${file} -t ${JSON.stringify(testCase.name)}` },
      });
      this.failed.add(id);
    } else if (result.state === "passed") {
      notePass("frontend-unit", name, this.failed);
    }
  }

  onTestRunEnd(): void {
    writeIndex();
  }
}
