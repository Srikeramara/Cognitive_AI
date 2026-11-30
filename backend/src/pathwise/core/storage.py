"""Local filesystem object storage (``var/storage``). Swappable for S3-compatible storage later."""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass
from pathlib import Path

from pathwise.core.errors import BusinessRuleError


@dataclass(frozen=True, slots=True)
class StoredObject:
    key: str
    size_bytes: int
    sha256: str


class LocalStorage:
    def __init__(self, root: Path) -> None:
        self._root = root.resolve()
        self._root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        path = (self._root / key).resolve()
        if not path.is_relative_to(self._root):
            raise BusinessRuleError("Invalid storage key.")
        return path

    def put(self, namespace: str, data: bytes, suffix: str = "") -> StoredObject:
        safe_suffix = "".join(c for c in suffix.lower() if c.isalnum() or c == ".")[:10]
        key = f"{namespace}/{uuid.uuid4().hex}{safe_suffix}"
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return StoredObject(key=key, size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest())

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)
