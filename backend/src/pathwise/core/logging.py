"""Structured logging.

All application logs are JSON lines written to rotating files on the local disk
(``var/log/pathwise.log``), plus human-readable output on the console in development.
Each line carries the request id bound by :class:`RequestContextMiddleware`.
"""

from __future__ import annotations

import gzip
import logging
import logging.handlers
import os
import shutil
import sys
import time
from collections.abc import MutableMapping
from pathlib import Path
from typing import Any

import structlog

from pathwise.core.config import Settings

_SHARED_PROCESSORS: list[Any] = [
    structlog.contextvars.merge_contextvars,
    structlog.stdlib.add_log_level,
    structlog.stdlib.add_logger_name,
    structlog.processors.TimeStamper(fmt="iso", utc=False),
    structlog.processors.StackInfoRenderer(),
]

# Keys that must never reach a log file.
_REDACTED_KEYS = frozenset({"password", "password_hash", "token", "access_token", "authorization", "secret"})


def _redact(_: Any, __: str, event_dict: MutableMapping[str, Any]) -> MutableMapping[str, Any]:
    for key in list(event_dict):
        if key.lower() in _REDACTED_KEYS:
            event_dict[key] = "[redacted]"
    return event_dict


class CompressingRotatingHandler(logging.handlers.TimedRotatingFileHandler):
    """Rotates at midnight, gzips the finished day (JSON logs shrink ~10x) and deletes days past retention.

    Same history as before, a fraction of the disk. Old files are found by name and age, so a changed
    retention setting applies to files already on disk.
    """

    def __init__(self, path: Path, retention_days: int) -> None:
        super().__init__(path, when="midnight", backupCount=0, encoding="utf-8")
        self.retention_days = retention_days
        self.namer = lambda name: f"{name}.gz"
        self.rotator = self._gzip

    @staticmethod
    def _gzip(source: str, dest: str) -> None:
        with open(source, "rb") as raw, gzip.open(dest, "wb", compresslevel=6) as packed:
            shutil.copyfileobj(raw, packed)
        os.remove(source)

    def doRollover(self) -> None:  # noqa: N802 - logging API name
        super().doRollover()
        self.prune()

    def prune(self) -> None:
        cutoff = time.time() - self.retention_days * 86400
        for old in Path(self.baseFilename).parent.glob(f"{Path(self.baseFilename).name}.*"):
            if old.stat().st_mtime < cutoff:
                old.unlink(missing_ok=True)


def configure_logging(settings: Settings) -> None:
    settings.log_dir.mkdir(parents=True, exist_ok=True)

    file_handler = CompressingRotatingHandler(settings.log_dir / "pathwise.log", settings.log_retention_days)
    file_handler.prune()  # also clears days past retention left by an earlier run
    file_handler.setFormatter(
        structlog.stdlib.ProcessorFormatter(
            foreign_pre_chain=_SHARED_PROCESSORS,
            processors=[
                _redact,
                structlog.stdlib.ProcessorFormatter.remove_processors_meta,
                structlog.processors.format_exc_info,
                structlog.processors.JSONRenderer(),
            ],
        )
    )

    console_renderer: Any = (
        structlog.processors.JSONRenderer()
        if settings.log_json_console
        else structlog.dev.ConsoleRenderer(colors=sys.stderr.isatty())
    )
    console_handler = logging.StreamHandler(sys.stderr)
    console_handler.setFormatter(
        structlog.stdlib.ProcessorFormatter(
            foreign_pre_chain=_SHARED_PROCESSORS,
            processors=[
                _redact,
                structlog.stdlib.ProcessorFormatter.remove_processors_meta,
                console_renderer,
            ],
        )
    )

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(file_handler)
    root.addHandler(console_handler)
    root.setLevel(settings.log_level.upper())

    # Uvicorn's own access log is replaced by our request middleware.
    logging.getLogger("uvicorn.access").handlers.clear()
    logging.getLogger("uvicorn.access").propagate = False
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers.clear()
        logging.getLogger(name).propagate = True
    logging.getLogger("sqlalchemy.engine").setLevel("INFO" if settings.database_echo else "WARNING")

    structlog.configure(
        processors=[*_SHARED_PROCESSORS, structlog.stdlib.ProcessorFormatter.wrap_for_formatter],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )


def get_logger(name: str) -> structlog.stdlib.BoundLogger:
    return structlog.get_logger(name)  # type: ignore[no-any-return]
