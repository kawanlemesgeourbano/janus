"""Authenticated loopback HTTP server for the JanusAI sidecar process.

Binds strictly to 127.0.0.1 on an ephemeral port, authenticates every request
using constant-time comparison against the session token injected via
JANUS_AI_SESSION_TOKEN, and prints a single JSON readiness line to stdout.
"""

from __future__ import annotations

import hmac
import importlib.util
import json
import os
import platform
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from . import __version__
from .audit import AuditLogger
from .catalog import list_tool_descriptors
from .diagnostics import collect_environment_diagnostics, compact_runtime_metadata
from .orchestrator import JanusAiOrchestrator
from .tools import JanusGeoToolchain


def _module_installed(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        return False


def detect_capabilities() -> dict[str, bool]:
    diag = collect_environment_diagnostics()
    libs = diag["libraries"]
    return {
        "geoagent": bool(libs["geoagent"]["healthy"]),
        "strands": bool(libs["strands"]["healthy"]),
        "google_genai": bool(libs["google_genai"]["healthy"]),
        "geopandas": bool(libs["geopandas"]["healthy"]),
        "shapely": bool(libs["shapely"]["healthy"]),
        "pyogrio": bool(libs["pyogrio"]["healthy"]),
        "pyproj": bool(libs["pyproj"]["healthy"]),
        "pandas": bool(libs["pandas"]["healthy"]),
    }


class JanusAiHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        session_token: str,
        permission_profile: str = "read_only",
    ) -> None:
        self.session_token = session_token
        self.permission_profile = permission_profile
        self.diagnostics = collect_environment_diagnostics()
        self.capabilities = {k: bool(v["healthy"]) for k, v in self.diagnostics["libraries"].items()}
        self.runtime_metadata = compact_runtime_metadata()
        self.toolchain = JanusGeoToolchain()
        self.audit = AuditLogger(self.toolchain.data_dir)
        self.orchestrator = JanusAiOrchestrator(
            geoagent_available=bool(self.capabilities["geoagent"] and self.capabilities["strands"])
        )
        super().__init__(server_address, JanusAiRequestHandler)


class JanusAiRequestHandler(BaseHTTPRequestHandler):
    server: JanusAiHTTPServer

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # Never write access logs to stdout/stderr (stdout is reserved for the ready handshake).
        return

    def _is_authorized(self) -> bool:
        provided = self.headers.get("X-Janus-Token", "")
        expected = self.server.session_token
        if not expected or not provided:
            return False
        return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self, max_bytes: int = 512_000) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > max_bytes:
            raise ValueError("Corpo da requisição vazio ou excede o limite permitido.")
        raw = self.rfile.read(length)
        parsed = json.loads(raw.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("Corpo JSON deve ser um objeto.")
        return parsed

    def _require_auth(self) -> bool:
        if not self._is_authorized():
            self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Unauthorized"})
            return False
        return True

    def do_GET(self) -> None:  # noqa: N802
        if not self._require_auth():
            return

        if self.path == "/health":
            qgis = self.server.toolchain.qgis.status()
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "service": "janus-ai",
                    "version": __version__,
                    "python_version": platform.python_version(),
                    "geoagent_available": self.server.capabilities["geoagent"],
                    "capabilities": self.server.capabilities,
                    "diagnostics": self.server.diagnostics,
                    "permission_profile": self.server.permission_profile,
                    "mode": qgis.get("mode", "standalone"),
                    "qgis": qgis,
                },
            )
            return

        if self.path == "/diagnostics":
            self.server.diagnostics = collect_environment_diagnostics()
            self.server.capabilities = {
                k: bool(v["healthy"]) for k, v in self.server.diagnostics["libraries"].items()
            }
            self.server.runtime_metadata = compact_runtime_metadata()
            self._send_json(HTTPStatus.OK, {"ok": True, **self.server.diagnostics})
            return

        if self.path == "/qgis/status":
            self._send_json(HTTPStatus.OK, {"ok": True, **self.server.toolchain.qgis.status()})
            return

        if self.path == "/audit/history":
            self._send_json(HTTPStatus.OK, {"ok": True, "entries": self.server.audit.read_recent(60)})
            return

        if self.path == "/tools":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "permission_profile": self.server.permission_profile,
                    "tools": list_tool_descriptors(),
                },
            )
            return

        if self.path.startswith("/agent/runs/"):
            run_id = self.path.removeprefix("/agent/runs/").strip()
            run_data = self.server.orchestrator.get_run(run_id)
            if run_data is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Execução não encontrada"})
                return
            self._send_json(HTTPStatus.OK, run_data)
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        if not self._require_auth():
            return

        if self.path == "/shutdown":
            self._send_json(HTTPStatus.OK, {"ok": True, "status": "shutting_down"})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return

        if self.path == "/project/preview":
            try:
                body = self._read_json_body(max_bytes=32_768)
                preview = self.server.toolchain.preview_layer(body)
                self._send_json(HTTPStatus.OK, preview)
            except (ValueError, FileNotFoundError) as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(exc)})
            return

        if self.path == "/tools/execute":
            tool_name = ""
            profile = self.server.permission_profile
            try:
                body = self._read_json_body(max_bytes=2_000_000)
                tool_name = str(body.get("tool_name", "")).strip()
                tool_args = body.get("args") if isinstance(body.get("args"), dict) else {}
                profile = str(body.get("permission_profile") or self.server.permission_profile)
                confirmed = bool(body.get("confirmed", False))
                result = self.server.toolchain.execute(
                    tool_name=tool_name,
                    args=tool_args,
                    permission_profile=profile,
                    confirmed=confirmed,
                )
                if "runtime" not in result:
                    result["runtime"] = self.server.runtime_metadata
                row_count = len(result.get("rows", [])) if isinstance(result.get("rows"), list) else 0
                failed_count = int(result.get("failed_count", 0) or 0)
                is_complete = bool(result.get("is_complete", failed_count == 0))
                summary = (
                    f"Executada com sucesso ({row_count} registros)."
                    if is_complete
                    else f"Auditoria parcial ({row_count} registros; {failed_count} feições com erro isolado)."
                )
                self.server.audit.record(
                    kind="tool",
                    name=tool_name,
                    ok=True,
                    permission_profile=profile,
                    summary=summary,
                    details={
                        "confirmed": confirmed,
                        "is_complete": is_complete,
                        "failed_count": failed_count,
                        "runtime": self.server.runtime_metadata,
                    },
                )
                self._send_json(HTTPStatus.OK, result)
            except PermissionError as exc:
                self.server.audit.record(
                    kind="tool",
                    name=tool_name or "unknown",
                    ok=False,
                    permission_profile=profile,
                    summary=str(exc),
                    details={"runtime": self.server.runtime_metadata},
                )
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": str(exc)})
            except (ValueError, FileNotFoundError) as exc:
                self.server.audit.record(
                    kind="tool",
                    name=tool_name or "unknown",
                    ok=False,
                    permission_profile=profile,
                    summary=str(exc),
                    details={"runtime": self.server.runtime_metadata},
                )
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self.server.audit.record(
                    kind="tool",
                    name=tool_name or "unknown",
                    ok=False,
                    permission_profile=profile,
                    summary=str(exc),
                    details={"runtime": self.server.runtime_metadata},
                )
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(exc)})
            return

        if self.path == "/project/sources":
            try:
                body = self._read_json_body(max_bytes=16_384)
                res = self.server.toolchain.register_source(str(body.get("source_path", "")))
                self._send_json(HTTPStatus.OK, res)
            except (ValueError, FileNotFoundError) as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        if self.path == "/agent/chat":
            try:
                body = self._read_json_body()
                if "permission_profile" not in body:
                    body["permission_profile"] = self.server.permission_profile
                result = self.server.orchestrator.execute_chat(body)
                self.server.audit.record(
                    kind="agent_chat",
                    name=f"{result.get('provider', '')}:{result.get('model', '')}",
                    ok=bool(result.get("ok")),
                    permission_profile=str(result.get("permissionProfile", self.server.permission_profile)),
                    summary=str(result.get("interpretation", "")),
                    details={"runId": result.get("runId"), "engine": result.get("engine"), "elapsedMs": result.get("elapsedMs")},
                )
                self._send_json(HTTPStatus.OK, result)
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(exc)})
            return

        if self.path == "/agent/confirm":
            try:
                body = self._read_json_body(max_bytes=16_384)
                conf_id = str(body.get("confirmation_id", "")).strip()
                approved = bool(body.get("approved", False))
                resolved = self.server.orchestrator.confirm(conf_id, approved)
                if not resolved:
                    self._send_json(
                        HTTPStatus.NOT_FOUND,
                        {"ok": False, "error": "Confirmação não encontrada ou expirada."},
                    )
                    return
                self._send_json(HTTPStatus.OK, {"ok": True, "approved": approved})
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})


def create_server(
    host: str = "127.0.0.1",
    port: int = 0,
    session_token: str | None = None,
    permission_profile: str | None = None,
) -> JanusAiHTTPServer:
    if host not in ("127.0.0.1", "localhost"):
        raise ValueError("JanusAI sidecar only binds to loopback (127.0.0.1).")
    token = session_token if session_token is not None else os.environ.get("JANUS_AI_SESSION_TOKEN", "")
    if len(token) < 32:
        raise ValueError("JANUS_AI_SESSION_TOKEN must be at least 32 characters.")
    profile = permission_profile or os.environ.get("JANUS_AI_PERMISSION_PROFILE", "read_only")
    return JanusAiHTTPServer(("127.0.0.1", port), session_token=token, permission_profile=profile)


def run_server(host: str = "127.0.0.1", port: int = 0) -> int:
    server = create_server(host=host, port=port)
    bound_port = int(server.server_address[1])
    handshake = {
        "status": "ready",
        "port": bound_port,
        "python_version": platform.python_version(),
        "geoagent_available": server.capabilities["geoagent"],
        "service_version": __version__,
    }
    print(json.dumps(handshake), flush=True)
    try:
        server.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0
