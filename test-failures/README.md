# Test-failure ledger

Every failing test, from any suite, is recorded here automatically. Passing tests leave nothing behind.

| Suite | Recorded by |
|---|---|
| Backend (pytest) | `backend/tests/failure_ledger.py` (a pytest plugin, always on) |
| Frontend unit (Vitest) | `frontend/src/test/failure-ledger-vitest.ts` |
| Browser end-to-end (Playwright) | `frontend/e2e/failure-ledger.ts` |

Each failure gets a folder in `open/<id>/`:

- `failure.json`: the test, the error, how many times it has failed (and passed since, which is how a
  flaky test shows itself), when (UTC and IST: date boundaries matter), how long it ran, a content
  fingerprint of the code, the environment, and the exact command to reproduce it.
- `output.txt`: the full traceback and captured output of every occurrence.
- Attachments for browser tests: screenshot, trace and page snapshot.

The same test failing the same way is grouped into one record. `INDEX.md` lists what's open.

Nothing slips through:

- A test module that can't be imported (a collection error) is recorded, not just failing tests.
- The pytest recorder loads before `conftest.py` (`-p tests.failure_ledger` in `pyproject.toml`), so a
  broken conftest or fixture is recorded too. A run that fails without any test result (a crash, an
  interrupted run) gets a `<session>` record.
- When `scripts/test_failures.py` runs a suite (`repeat`, `reproduce`, `resolve`) and a run fails
  without any test recording it (the server didn't start, a syntax error), the run's full output is
  kept in a `run-…` record. That record also says whether the code changed while the run was in
  progress, so a failure caused by editing code mid-run can be told apart from a real one.

Never judge a test run by its last line (`| tail`): read the ledger.

## Closing a failure

A record is deleted only when the loop is complete:

```bash
python3 scripts/test_failures.py list
python3 scripts/test_failures.py show <id>
python3 scripts/test_failures.py reproduce <id> --runs 10      # make it fail again on demand
# … fix it, and add a regression test that would catch this kind of failure …
python3 scripts/test_failures.py resolve <id> --cause "…" --fix "…" --guard "<test command>"
```

`resolve` refuses unless the failure was reproduced (or you say how you forced it), then runs the original
test and the guard 20 times each. Only if every run passes is the record deleted. Put the cause in the
guard test's docstring so the lesson stays with the code.

To hunt intermittent failures, run a whole suite many times: `python3 scripts/test_failures.py repeat backend --runs 10`.

Lessons built into the tool (each has a regression test in `backend/tests/unit/test_failure_tool.py`):

- **Browser tests are identified by file and title, never by line number.** Lines move whenever a spec is
  edited; a `spec.ts:95` command could rerun a different test, or none. Older records are rerun by title.
- **A command that can't start stops at once** (exit 126/127, e.g. a path relative to the wrong folder),
  instead of being repeated 20 times. Such a record can never pass as written, so it alone may be resolved
  with `--corrected-command "<the command you meant>"`, which must then pass like any fix.
- **Re-runs of a run-level record add to that record** rather than opening a new one.
- **`--runs`**: 20 by default. Each browser-test run reseeds its database (about 25 s), so for a
  deterministic, explained cause 3–5 clean runs of the test and of its guard are used; anything that ever
  passed and failed without a code change (flaky) gets the full 20.
