"""Sanitized JSONL audit trail for JanusAI operations.

Writes append-only records to `<data_dir>/logs/operations.jsonl` while
stripping any sensitive keys (api_key, token, password, secret, authorization).
"""

from __future__ import annotations

import json
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SENSITIVE_KEYS = frozenset({"api_key", "apikey", "token", "password", "secret", "authorization", "x-janus-token"})


def sanitize_for_audit(value: Any) -> Any:
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            if str(k).lower() in SENSITIVE_KEYS:
                cleaned[str(k)] = "[REDACTED]"
            else:
                cleaned[str(k)] = sanitize_for_audit(v)
        return cleaned
    if isinstance(value, list):
        return [sanitize_for_audit(v) for v in value[:50]]
    if isinstance(value, str) and len(value) > 600:
        return value[:600] + "…"
    return value


class AuditLogger:
    """Thread-safe JSONL operation logger stored inside the isolated plugin directory."""

    def __init__(self, data_dir: Path) -> None:
        self.logs_dir = data_dir / "logs"
        self.log_file = self.logs_dir / "operations.jsonl"
        self._lock = threading.Lock()

    def record(
        self,
        *,
        kind: str,
        name: str,
        ok: bool,
        permission_profile: str = "read_only",
        summary: str = "",
        details: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        entry = {
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "kind": kind,
            "name": name,
            "ok": bool(ok),
            "permission_profile": permission_profile,
            "summary": summary[:400],
            "details": sanitize_for_audit(details or {}),
        }
        line = json.dumps(entry, ensure_ascii=False)
        with self._lock:
            self.logs_dir.mkdir(parents=True, exist_ok=True)
            with self.log_file.open("a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        return entry

    def read_recent(self, limit: int = 50) -> list[dict[str, Any]]:
        limit = max(1, min(200, int(limit)))
        with self._lock:
            if not self.log_file.exists() or self.log_file.is_symlink():
                return []
            lines = self.log_file.read_text(encoding="utf-8").splitlines()
        entries: list[dict[str, Any]] = []
        for raw in reversed(lines[-limit:]):
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    entries.append(parsed)
            except json.JSONDecodeError:
                continue
        return entries
