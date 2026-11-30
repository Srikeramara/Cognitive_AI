#!/usr/bin/env python3
"""The test-failure ledger: list, inspect, reproduce and resolve recorded test failures.

Every failing test (backend pytest, frontend Vitest, browser end-to-end) is written to
``test-failures/open/<id>/`` with its full output and the context to reproduce it. Passing tests
leave nothing behind. A record is deleted only by ``resolve``, which insists on the whole loop:

  1. reproduced   - the failure was seen again on demand (``reproduce``), or you say how you
                    reproduced it (``--reproduced-how``)
  2. fixed        - the original test now passes, many times in a row
  3. guarded      - a regression test for this kind of failure passes, many times in a row

Usage (any Python 3.11+; run from the repository root):
  python3 scripts/test_failures.py list
  python3 scripts/test_failures.py show <id>
  python3 scripts/test_failures.py reproduce <id> [--runs 10]
  python3 scripts/test_failures.py resolve <id> --cause "..." --fix "..." --guard "<command>" [--runs 20]
      [--corrected-command "<command>"]   # only when the recorded command itself could not start
  python3 scripts/test_failures.py repeat backend [--runs 10]   # hunt flaky tests: run a suite N times
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[1]
LEDGER = Path(os.environ.get("PATHWISE_TEST_LEDGER", REPO / "test-failures"))
OPEN = LEDGER / "open"

# Shell exit codes for "the command never ran": not executable / not found. Repeating such a command
# proves nothing, so a run stops at the first one and says why.
NOT_STARTED = {126: "not executable", 127: "not found"}

SUITES = {
    "backend": ("backend", ".venv/bin/pytest -q -p no:cacheprovider"),
    "frontend-unit": ("frontend", "npx vitest run"),
    "e2e": ("frontend", "npm run test:e2e:all"),
}


def _records() -> list[dict[str, Any]]:
    if not OPEN.exists():
        return []
    return [json.loads(p.read_text()) for p in sorted(OPEN.glob("*/failure.json"))]


def _load(rid: str) -> tuple[Path, dict[str, Any]]:
    matches = [p for p in OPEN.glob(f"{rid}*/failure.json")] if OPEN.exists() else []
    if len(matches) != 1:
        sys.exit(f"No single open failure matches '{rid}'. Run: python3 scripts/test_failures.py list")
    return matches[0].parent, json.loads(matches[0].read_text())


def _save(folder: Path, meta: dict[str, Any]) -> None:
    (folder / "failure.json").write_text(json.dumps(meta, indent=2) + "\n")
    _write_index()


def _write_index() -> None:
    LEDGER.mkdir(parents=True, exist_ok=True)
    rows = [
        f"| `{m['id']}` | {m['suite']} | `{m['test']}` | {m['occurrences']} | "
        f"{m.get('passes_since_last_failure', 0)} | {m['status']} | {m.get('last_seen', '')} |"
        for m in _records()
    ]
    (LEDGER / "INDEX.md").write_text(
        "# Open test failures\n\n"
        "Generated. Each row is kept until it is reproduced, fixed and guarded "
        "(`scripts/test_failures.py resolve`).\n\n"
        "| Id | Suite | Test | Failures | Passes since | Status | Last failed |\n|---|---|---|---|---|---|---|\n"
        + ("\n".join(rows) if rows else "| | | No open failures | | | | |")
        + "\n"
    )


def _ledger_state() -> dict[str, int]:
    return {m["id"]: m["occurrences"] for m in _records()}


def _code_fingerprint() -> str:
    """Content hash of everything a test run executes, to spot code that changed mid-run."""
    digest = hashlib.sha1(usedforsecurity=False)
    for root in ("backend/src", "backend/tests", "backend/migrations", "frontend/src", "frontend/e2e"):
        for path in sorted((REPO / root).rglob("*")):
            if path.suffix in {".py", ".ts", ".tsx"} and path.is_file():
                digest.update(str(path.relative_to(REPO)).encode())
                digest.update(path.read_bytes())
    return digest.hexdigest()[:12]


def _record_run_failure(
    label: str,
    command: str,
    cwd: str,
    output: str,
    *,
    before: str,
    after: str,
    exit_code: int,
    rid: str | None = None,
) -> str:
    """A run failed but no test recorded anything (broken import, crash, server didn't start…): keep it.

    ``rid`` adds the run to an existing record (reproducing or resolving it) instead of opening a new one.
    """
    rid = (
        rid
        or f"run-{label}-" + hashlib.sha1(f"{cwd}|{command}".encode(), usedforsecurity=False).hexdigest()[:8]
    )
    folder = OPEN / rid
    folder.mkdir(parents=True, exist_ok=True)
    meta_path = folder / "failure.json"
    now = datetime.now(UTC).isoformat(timespec="seconds")
    meta: dict[str, Any] = (
        json.loads(meta_path.read_text())
        if meta_path.exists()
        else {
            "id": rid,
            "suite": label,
            "test": "<whole run>",
            "signature": "The run failed without a recorded test failure (see output.txt)",
            "status": "open",
            "first_seen": now,
            "occurrences": 0,
            "reproduce": {"cwd": cwd, "command": command},
            "reproduction_attempts": [],
        }
    )
    meta["occurrences"] += 1
    meta["last_seen"] = now
    meta["exit_code"] = exit_code
    if exit_code in NOT_STARTED:
        meta["signature"] = f"The command never started (exit {exit_code}: {NOT_STARTED[exit_code]})"
    meta["context"] = {
        "utc": now,
        "code_fingerprint_before": before,
        "code_fingerprint_after": after,
        "code_changed_during_run": before != after,
    }
    meta_path.write_text(json.dumps(meta, indent=2) + "\n")
    note = " (the code changed while this run was in progress)" if before != after else ""
    with (folder / "output.txt").open("a", encoding="utf-8") as fh:
        fh.write(f"===== {now}{note} =====\n{output}\n\n")
    return rid


def _run(command: str, cwd: str, runs: int, label: str, *, record_as: str | None = None) -> tuple[int, str]:
    """Run a command `runs` times; return (failures, output of the last failing run).

    The full output of every failing run is kept: in the test's own record when a test failed, or in a
    run-level record when the run failed without one (``record_as``: that record, when reproducing or
    resolving it). Nothing is lost to a scrolled-away terminal. A command that can't even start (a wrong
    path, a typo) stops the loop at once: running it 20 times would only bury the real message.
    """
    failures, last_failure = 0, ""
    env = {**os.environ, "PATHWISE_TEST_LEDGER_SOURCE": label}
    for i in range(1, runs + 1):
        before_state, before_code = _ledger_state(), _code_fingerprint()
        # Commands come from this tool's own records (a developer's local machine), never from outside input.
        proc = subprocess.run(  # noqa: S602
            command, shell=True, cwd=REPO / cwd, capture_output=True, text=True, env=env, check=False
        )
        ok = proc.returncode == 0
        output = proc.stdout + proc.stderr
        note = ""
        if not ok:
            failures += 1
            last_failure = output[-8000:]
            if _ledger_state() == before_state:
                rid = _record_run_failure(
                    label,
                    command,
                    cwd,
                    output,
                    before=before_code,
                    after=_code_fingerprint(),
                    exit_code=proc.returncode,
                    rid=record_as,
                )
                note = f" (no test recorded it; full output kept in {rid})"
        print(f"  {label} run {i}/{runs}: {'pass' if ok else 'FAIL'}{note}", flush=True)
        if proc.returncode in NOT_STARTED:
            print(
                f"  Stopped: the command never started (exit {proc.returncode}: {NOT_STARTED[proc.returncode]}). "
                f"Paths in it are relative to {cwd}/.\n  {output.strip()[-300:]}",
                flush=True,
            )
            break
    _write_index()
    return failures, last_failure


_E2E_BY_LINE = re.compile(r"npx playwright test (?P<file>\S+\.spec\.ts):\d+ --project=(?P<project>\S+)")
_REGEX_SPECIAL = re.compile(r"[\\^$.*+?()\[\]{}|]")


def _command(meta: dict[str, Any]) -> str:
    """The command that reruns this record's test.

    Older browser-test records named the test by line number (``spec.ts:95``). Lines move whenever the
    spec is edited, so such a command could rerun a different test, or none. They are rerun by file and
    exact title instead (as new records are written).
    """
    command = str(meta["reproduce"]["command"])
    found = _E2E_BY_LINE.search(command)
    if meta.get("suite") != "e2e" or not found:
        return command
    # meta["test"] is "<file>:<line> › <describe> › <title> [<project>]"
    titles = meta["test"].split(" › ", 1)[1].rsplit(" [", 1)[0].replace(" › ", " ")
    grep = _REGEX_SPECIAL.sub(lambda c: "\\" + c.group(0), titles) + "$"
    stable = f"npx playwright test {found['file']} --project={found['project']} --grep {shlex.quote(grep)}"
    return command[: found.start()] + stable + command[found.end() :]


def _run_record(meta: dict[str, Any]) -> str | None:
    """Run-level records collect their own re-runs; a test's record is updated by the test itself."""
    return meta["id"] if meta["test"] == "<whole run>" else None


# --- commands ---------------------------------------------------------------------------------


def cmd_list(_: argparse.Namespace) -> None:
    records = _records()
    if not records:
        print("No open test failures.")
        return
    for m in records:
        flaky = (
            f", passed {m['passes_since_last_failure']}× since" if m.get("passes_since_last_failure") else ""
        )
        print(f"{m['id']}  [{m['status']}]  {m['suite']}  {m['test']}")
        print(f"    {m['signature'][:140]}")
        print(f"    failed {m['occurrences']}× (last {m.get('last_seen')}){flaky}")


def cmd_show(args: argparse.Namespace) -> None:
    folder, meta = _load(args.id)
    print(json.dumps(meta, indent=2))
    output = folder / "output.txt"
    if output.exists():
        print("\n" + output.read_text()[-12000:])
    attachments = [p.name for p in folder.iterdir() if p.name not in {"failure.json", "output.txt"}]
    if attachments:
        print("Attachments:", ", ".join(sorted(attachments)), f"(in {folder.relative_to(REPO)})")


def cmd_reproduce(args: argparse.Namespace) -> None:
    folder, meta = _load(args.id)
    repro = meta["reproduce"]
    command = _command(meta)
    print(f"Reproducing {meta['id']}: {command}  (cwd {repro['cwd']}, {args.runs} runs)")
    failures, output = _run(command, repro["cwd"], args.runs, "reproduce", record_as=_run_record(meta))
    meta = json.loads((folder / "failure.json").read_text())  # the run may have updated it
    meta.setdefault("reproduction_attempts", []).append(
        {"at": datetime.now(UTC).isoformat(timespec="seconds"), "runs": args.runs, "failures": failures}
    )
    if failures:
        meta["status"] = "reproduced"
        (folder / "reproduction.txt").write_text(output)
    _save(folder, meta)
    if failures:
        print(f"Reproduced: {failures}/{args.runs} runs failed. Output saved to reproduction.txt.")
    else:
        print(
            f"Not reproduced in {args.runs} runs. Likely timing- or state-dependent: read output.txt and the "
            "context (time of day, phase, seconds into the run), then force that condition in a test."
        )


def cmd_resolve(args: argparse.Namespace) -> None:
    folder, meta = _load(args.id)
    if meta["status"] != "reproduced" and not args.reproduced_how:
        sys.exit(
            "Refusing to resolve: this failure was never reproduced. Reproduce it first "
            '(`reproduce <id>`), or pass --reproduced-how "<how you made it fail on purpose>".'
        )
    repro = meta["reproduce"]
    command = _command(meta)
    if meta.get("exit_code") in NOT_STARTED:
        if not args.corrected_command:
            sys.exit(
                f"This record's command never started (exit {meta['exit_code']}), so it can never pass as "
                'written. Pass --corrected-command "<the command you meant>"; it must then pass like any fix.'
            )
        command = args.corrected_command
    elif args.corrected_command:
        sys.exit(
            "--corrected-command is only for a recorded command that could not start. This failure ran: "
            "fix the code or the test, not the command."
        )
    print(f"1/2 The original test must now pass {args.runs}× in a row: {command} …")
    failures, out = _run(command, repro["cwd"], args.runs, "original", record_as=_run_record(meta))
    if failures:
        sys.exit(f"Not resolved: the original test still failed {failures}/{args.runs} times.\n{out[-3000:]}")
    guard_cwd = args.guard_cwd or repro["cwd"]
    print(f"2/2 The guard must pass {args.runs}× in a row: {args.guard} …")
    failures, out = _run(args.guard, guard_cwd, args.runs, "guard")
    if failures:
        sys.exit(f"Not resolved: the guard failed {failures}/{args.runs} times.\n{out[-3000:]}")
    shutil.rmtree(folder)
    _write_index()
    print(
        f"Resolved and deleted {meta['id']} ({meta['test']}).\n"
        f"  Cause: {args.cause}\n  Fix:   {args.fix}\n  Guard: {args.guard}\n"
        "Put the cause in the guard test's docstring, so the lesson stays with the code."
    )


def cmd_repeat(args: argparse.Namespace) -> None:
    cwd, command = SUITES[args.suite]
    print(f"Running the {args.suite} suite {args.runs}× to surface intermittent failures …")
    failures, _ = _run(command, cwd, args.runs, args.suite)
    print(f"{failures}/{args.runs} runs failed. Failures (if any) are in the ledger:")
    cmd_list(args)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list").set_defaults(func=cmd_list)
    show = sub.add_parser("show")
    show.add_argument("id")
    show.set_defaults(func=cmd_show)
    rep = sub.add_parser("reproduce")
    rep.add_argument("id")
    rep.add_argument("--runs", type=int, default=10)
    rep.set_defaults(func=cmd_reproduce)
    res = sub.add_parser("resolve")
    res.add_argument("id")
    res.add_argument("--cause", required=True, help="What actually went wrong")
    res.add_argument("--fix", required=True, help="What was changed")
    res.add_argument("--guard", required=True, help="Command for the regression test that guards it")
    res.add_argument("--guard-cwd", help="Folder to run the guard in (default: the original test's)")
    res.add_argument("--reproduced-how", help="If `reproduce` couldn't: how you made it fail on purpose")
    res.add_argument(
        "--corrected-command",
        help="Only for a record whose command never started (exit 126/127): the command you meant",
    )
    res.add_argument("--runs", type=int, default=20)
    res.set_defaults(func=cmd_resolve)
    rpt = sub.add_parser("repeat")
    rpt.add_argument("suite", choices=sorted(SUITES))
    rpt.add_argument("--runs", type=int, default=10)
    rpt.set_defaults(func=cmd_repeat)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
