"""Log files rotate into gzip archives and old ones are deleted, so logs never fill the disk."""

from __future__ import annotations

import gzip
import logging
import os
import time
from pathlib import Path

from pathwise.core.logging import CompressingRotatingHandler


def test_rotated_logs_are_gzipped_and_days_past_retention_are_deleted(tmp_path: Path) -> None:
    path = tmp_path / "pathwise.log"
    handler = CompressingRotatingHandler(path, retention_days=30)
    handler.setFormatter(logging.Formatter("%(message)s"))
    record = logging.LogRecord("t", logging.INFO, __file__, 1, '{"event": "http_request"}' * 50, None, None)
    for _ in range(200):
        handler.emit(record)

    stale = tmp_path / "pathwise.log.2026-01-01.gz"
    stale.write_bytes(b"old")
    old = time.time() - 40 * 86400
    os.utime(stale, (old, old))

    handler.doRollover()
    handler.close()

    archives = sorted(p.name for p in tmp_path.glob("pathwise.log.*.gz"))
    assert len(archives) == 1 and not stale.exists()  # rotated day kept, 40-day-old archive deleted
    archive = next(tmp_path.glob("pathwise.log.*.gz"))
    content = gzip.decompress(archive.read_bytes()).decode()
    assert content.count("http_request") == 200 * 50
    assert archive.stat().st_size < len(content) / 10  # JSON logs compress well over 10x
    assert path.exists() and path.stat().st_size == 0  # a fresh file for the new day
