"""The ledger's command-line tool (scripts/test_failures.py) on runs that never started.

Lesson behind it: a guard command was given with a path relative to the wrong folder
(``backend/.venv/bin/pytest`` run inside ``backend/``). The tool ran it 20 times, recorded a run-level
failure, and that record could then never be resolved, because its own command can never pass. Now a
command that can't start stops the loop at once, and only such a record may be resolved with
``--corrected-command`` (which must then pass like any fix).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path
from types import ModuleType

import pytest

TOOL = Path(__file__).resolve().parents[3] / "scripts" / "test_failures.py"


@pytest.fixture
def tool(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    spec = importlib.util.spec_from_file_location("ledger_tool", TOOL)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "LEDGER", tmp_path)
    monkeypatch.setattr(module, "OPEN", tmp_path / "open")
    monkeypatch.setattr(module, "_code_fingerprint", lambda: "fixed")
    return module


def _resolve(tool: ModuleType, rid: str, **extra: object) -> None:
    args = argparse.Namespace(
        id=rid,
        cause="c",
        fix="f",
        guard="true",
        guard_cwd=None,
        reproduced_how="seen",
        runs=2,
        corrected_command=None,
    )
    for key, value in extra.items():
        setattr(args, key, value)
    tool.cmd_resolve(args)


def test_a_command_that_cannot_start_stops_at_once_and_is_recorded(tool: ModuleType) -> None:
    failures, output = tool._run("./no-such-command-here", ".", 20, "guard")
    assert failures == 1  # not 20: repeating it proves nothing
    assert "no-such-command-here" in output
    [record] = tool._records()
    assert record["exit_code"] == 127 and "never started" in record["signature"]


def test_only_a_never_started_record_may_be_resolved_with_a_corrected_command(tool: ModuleType) -> None:
    tool._run("./no-such-command-here", ".", 1, "guard")
    [record] = tool._records()
    with pytest.raises(SystemExit, match="never started"):
        _resolve(tool, record["id"])  # its own command can never pass
    _resolve(tool, record["id"], corrected_command="true")
    assert tool._records() == []

    tool._run("false", ".", 1, "guard")  # this one ran, and failed
    [ran] = tool._records()
    assert ran["exit_code"] == 1
    with pytest.raises(SystemExit, match="only for a recorded command that could not start"):
        _resolve(tool, ran["id"], corrected_command="true")
    assert json.loads((tool.OPEN / ran["id"] / "failure.json").read_text())["status"] == "open"


def test_reproducing_a_run_record_adds_to_it_instead_of_opening_another(tool: ModuleType) -> None:
    tool._run("false", ".", 1, "guard")
    [record] = tool._records()
    tool.cmd_reproduce(argparse.Namespace(id=record["id"], runs=2))
    [after] = tool._records()
    assert after["id"] == record["id"] and after["occurrences"] == 3 and after["status"] == "reproduced"


def test_browser_tests_are_rerun_by_title_not_by_a_line_number_that_moves(tool: ModuleType) -> None:
    """An e2e record once said ``spec.ts:95``; after the spec was edited, line 95 held no test at all."""
    meta = {
        "suite": "e2e",
        "test": "e2e/a.spec.ts:95 › Faculty · Marking › marks Arjun's script (Q2) [desktop]",
        "reproduce": {
            "cwd": "frontend",
            "command": "E2E_DB=x npx playwright test e2e/a.spec.ts:95 --project=desktop",
        },
    }
    assert tool._command(meta) == (
        "E2E_DB=x npx playwright test e2e/a.spec.ts --project=desktop "
        "--grep 'Faculty · Marking marks Arjun'\"'\"'s script \\(Q2\\)$'"
    )
    backend = {"suite": "backend", "test": "t", "reproduce": {"cwd": "backend", "command": "pytest a.py::t"}}
    assert tool._command(backend) == "pytest a.py::t"
