"""Pytest plugin: every failing test is written to the shared test-failure ledger (``<repo>/test-failures``).

Nothing is stored for passing tests. A failure stays in the ledger, with its full output and the
context needed to reproduce it, until it has been reproduced, fixed and guarded by a test that passes
repeatedly (``scripts/test_failures.py resolve``). The same test failing the same way again is grouped
into one record (occurrences are counted), so the ledger shows patterns, not noise.

Why: a failure that scrolls past in a terminal, or gets cut off by ``| tail``, is lost for good.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import subprocess
import sys
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

REPO = Path(__file__).resolve().parents[2]
LEDGER = Path(os.environ.get("PATHWISE_TEST_LEDGER", REPO / "test-failures"))
OPEN = LEDGER / "open"
BACKEND = REPO / "backend"
IST = timezone(timedelta(hours=5, minutes=30))
_SECRET = re.compile(r"(secret|password|token|key)", re.IGNORECASE)
_URL_PASSWORD = re.compile(r"(://[^:/@]+:)[^@]*@")  # postgresql://user:password@host → user:***@


def _code_fingerprint() -> str:
    """Content hash of the code under test: tells you whether the code changed since the failure."""
    digest = hashlib.sha1(usedforsecurity=False)
    for root in (BACKEND / "src", BACKEND / "tests", BACKEND / "migrations"):
        for path in sorted(root.rglob("*.py")):
            digest.update(str(path.relative_to(REPO)).encode())
            digest.update(path.read_bytes())
    return digest.hexdigest()[:12]


def _git() -> str | None:
    try:
        # Fixed arguments; a local developer tool.
        out = subprocess.run(  # noqa: S603
            ["git", "-C", str(REPO), "describe", "--always", "--dirty"],  # noqa: S607
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return out.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def _signature(report: pytest.TestReport | pytest.CollectReport) -> tuple[str, str]:
    """(exception type, first line of the message) of the failure."""
    crash = getattr(report.longrepr, "reprcrash", None)
    lines = report.longreprtext.strip().splitlines()
    message = str(getattr(crash, "message", "") or (lines[-1] if lines else ""))
    kind = message.split(":", 1)[0].strip() if ":" in message else "Failure"
    return kind[:80], message.splitlines()[0][:300] if message else ""


def _where(report: pytest.TestReport | pytest.CollectReport) -> str:
    """The failing line (file:line): the same test failing on the same line is the same issue."""
    crash = getattr(report.longrepr, "reprcrash", None)
    path, line = getattr(crash, "path", None), getattr(crash, "lineno", None)
    return f"{Path(str(path)).name}:{line}" if path and line else ""


def _record_id(suite: str, test: str, kind: str) -> str:
    return (
        f"{suite}-" + hashlib.sha1(f"{suite}|{test}|{kind}".encode(), usedforsecurity=False).hexdigest()[:10]
    )


class FailureLedger:
    def __init__(self, config: pytest.Config) -> None:
        self.config = config
        self.session_started = datetime.now(UTC)
        self.fingerprint: str | None = None
        self.failed_ids: set[str] = set()
        self.recorded = 0

    # -- helpers ----------------------------------------------------------------------------

    def _context(self, report: pytest.TestReport | pytest.CollectReport) -> dict[str, Any]:
        if self.fingerprint is None:
            self.fingerprint = _code_fingerprint()
        now = datetime.now(UTC)
        return {
            "utc": now.isoformat(timespec="seconds"),
            "ist": now.astimezone(IST).isoformat(timespec="seconds"),
            "local_timezone": datetime.now().astimezone().tzname(),
            "phase": getattr(report, "when", "collect"),
            "duration_s": round(getattr(report, "duration", 0.0), 3),
            "seconds_into_run": round((now - self.session_started).total_seconds(), 1),
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "git": _git(),
            "code_fingerprint": self.fingerprint,
            "pytest_args": self.config.invocation_params.args,
            "env": {
                k: ("***" if _SECRET.search(k) else _URL_PASSWORD.sub(r"\1***@", v))
                for k, v in sorted(os.environ.items())
                if k.startswith(("PATHWISE_", "PYTHONHASHSEED", "TZ"))
            },
        }

    def _output(self, report: pytest.TestReport | pytest.CollectReport, context: dict[str, Any]) -> str:
        parts = [
            f"===== occurrence at {context['utc']} (IST {context['ist']}) · phase {context['phase']} =====",
            report.longreprtext,
        ]
        for title, body in (
            ("captured stdout", report.capstdout),
            ("captured stderr", report.capstderr),
            ("captured log", report.caplog),
        ):
            if body:
                parts += [f"----- {title} -----", body]
        return "\n".join(parts) + "\n\n"

    # -- hooks ------------------------------------------------------------------------------

    @pytest.hookimpl(trylast=True)
    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        if report.failed:
            self._record(report)
        elif report.when == "call" and report.passed:
            self._note_pass(report.nodeid)

    def _record(self, report: pytest.TestReport | pytest.CollectReport, phase: str | None = None) -> None:
        kind, message = _signature(report)
        where = _where(report)
        rid = _record_id("backend", report.nodeid, where or kind)
        folder = OPEN / rid
        folder.mkdir(parents=True, exist_ok=True)
        meta_path = folder / "failure.json"
        context = self._context(report)
        if phase:
            context["phase"] = phase
        meta: dict[str, Any] = (
            json.loads(meta_path.read_text())
            if meta_path.exists()
            else {
                "id": rid,
                "suite": "backend",
                "test": report.nodeid,
                "signature": f"{kind}: {message}"
                if message and not message.startswith(kind)
                else message or kind,
                "status": "open",
                "first_seen": context["utc"],
                "occurrences": 0,
                "reproduce": {
                    "cwd": "backend",
                    "command": f'.venv/bin/pytest -q -p no:cacheprovider "{report.nodeid or "tests"}"',
                },
                "reproduction_attempts": [],
            }
        )
        meta["occurrences"] += 1
        meta["last_seen"] = context["utc"]
        meta["last_message"] = message
        meta["failing_line"] = where or None
        meta["passes_since_last_failure"] = 0
        meta["context"] = context
        meta_path.write_text(json.dumps(meta, indent=2, default=str) + "\n")
        with (folder / "output.txt").open("a", encoding="utf-8") as fh:
            fh.write(self._output(report, context))
        self.failed_ids.add(rid)
        self.recorded += 1

    def pytest_collectreport(self, report: pytest.CollectReport) -> None:
        """A module that can't even be imported fails every test in it: record that too."""
        if report.failed:
            self._record(report, phase="collect")

    @pytest.hookimpl(trylast=True)
    def pytest_sessionfinish(self, session: pytest.Session, exitstatus: int) -> None:
        """The run failed but no test failure was recorded (crash, interrupted, broken fixture...)."""
        if exitstatus not in (0, 5) and self.recorded == 0:
            self._record_session(f"pytest exited with status {exitstatus} without a recorded test failure")

    def pytest_internalerror(self, excrepr: Any) -> None:
        self._record_session(f"pytest internal error\n{excrepr}")

    def _record_session(self, text: str) -> None:
        rid = _record_id("backend", "<session>", text.splitlines()[0][:40])
        folder = OPEN / rid
        folder.mkdir(parents=True, exist_ok=True)
        now = datetime.now(UTC)
        meta_path = folder / "failure.json"
        meta: dict[str, Any] = (
            json.loads(meta_path.read_text())
            if meta_path.exists()
            else {
                "id": rid,
                "suite": "backend",
                "test": "<session>",
                "signature": text.splitlines()[0],
                "status": "open",
                "first_seen": now.isoformat(timespec="seconds"),
                "occurrences": 0,
                "reproduce": {"cwd": "backend", "command": ".venv/bin/pytest -q -p no:cacheprovider"},
                "reproduction_attempts": [],
            }
        )
        meta["occurrences"] += 1
        meta["last_seen"] = now.isoformat(timespec="seconds")
        meta_path.write_text(json.dumps(meta, indent=2, default=str) + "\n")
        with (folder / "output.txt").open("a", encoding="utf-8") as fh:
            fh.write(f"===== {now.isoformat(timespec='seconds')} =====\n{text}\n\n")
        self.recorded += 1

    def _note_pass(self, nodeid: str) -> None:
        """A test with an open record passed: count it (a flaky test passes sometimes)."""
        if not OPEN.exists():
            return
        for meta_path in OPEN.glob("backend-*/failure.json"):
            meta = json.loads(meta_path.read_text())
            if meta.get("test") == nodeid and meta["id"] not in self.failed_ids:
                meta["passes_since_last_failure"] = meta.get("passes_since_last_failure", 0) + 1
                meta["last_passed"] = datetime.now(UTC).isoformat(timespec="seconds")
                meta_path.write_text(json.dumps(meta, indent=2, default=str) + "\n")

    def pytest_terminal_summary(self, terminalreporter: Any) -> None:
        if self.recorded:
            terminalreporter.write_sep("=", "test-failure ledger", red=True, bold=True)
            terminalreporter.write_line(
                f"{self.recorded} failure(s) recorded in {OPEN.relative_to(REPO)}/ "
                "(full output, context, reproduce command)."
            )
            terminalreporter.write_line(
                "List: backend/.venv/bin/python scripts/test_failures.py list · "
                "Reproduce: … reproduce <id> · Resolve once fixed and guarded: … resolve <id>"
            )
        _write_index()


def _write_index() -> None:
    """A human-readable summary of open failures across all suites."""
    if not OPEN.exists():
        return
    rows = []
    for meta_path in sorted(OPEN.glob("*/failure.json")):
        meta = json.loads(meta_path.read_text())
        rows.append(
            f"| `{meta['id']}` | {meta['suite']} | `{meta['test']}` | {meta['occurrences']} | "
            f"{meta.get('passes_since_last_failure', 0)} | {meta['status']} | {meta.get('last_seen', '')} |"
        )
    body = (
        "# Open test failures\n\n"
        "Generated. Each row is kept until it is reproduced, fixed and guarded "
        "(`scripts/test_failures.py resolve`).\n\n"
        "| Id | Suite | Test | Failures | Passes since | Status | Last failed |\n|---|---|---|---|---|---|---|\n"
        + ("\n".join(rows) if rows else "| | | No open failures | | | | |")
        + "\n"
    )
    (LEDGER / "INDEX.md").write_text(body)


def pytest_configure(config: pytest.Config) -> None:
    if os.environ.get("PATHWISE_TEST_LEDGER") == "off":
        return
    config.pluginmanager.register(FailureLedger(config), "pathwise-failure-ledger")
