"""Authenticated loopback client for the optional `janus_qgis_bridge` QGIS adapter.

Reads the local session file written by the QGIS plugin (`~/.janus_qgis_bridge.json`)
and communicates strictly over 127.0.0.1 with X-Janus-Bridge-Token authentication.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

BRIDGE_SESSION_FILENAME = ".janus_qgis_bridge.json"


def bridge_session_path() -> Path:
    return Path.home() / BRIDGE_SESSION_FILENAME


def read_bridge_session() -> dict[str, Any] | None:
    path = bridge_session_path()
    if not path.exists() or path.is_symlink():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        port = int(data.get("port", 0))
        token = str(data.get("token", ""))
        if port <= 0 or port > 65535 or len(token) < 16:
            return None
        return {
            "port": port,
            "token": token,
            "qgis_version": str(data.get("qgis_version", "")),
            "pid": data.get("pid"),
        }
    except Exception:
        return None


class QgisBridgeClient:
    """Thin loopback client for querying a live QGIS desktop session."""

    def __init__(self, timeout: float = 5.0) -> None:
        self.timeout = timeout

    def _request(self, method: str, endpoint: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        session = read_bridge_session()
        if session is None:
            raise ConnectionError("Ponte QGIS (janus_qgis_bridge) não detectada ou QGIS fechado.")
        url = f"http://127.0.0.1:{session['port']}{endpoint}"
        headers = {"X-Janus-Bridge-Token": session["token"]}
        data = None
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise ConnectionError(f"QGIS bridge inacessível: {exc}") from None

    def status(self) -> dict[str, Any]:
        session = read_bridge_session()
        if session is None:
            return {"connected": False, "mode": "standalone", "message": "QGIS não conectado (modo independente)."}
        try:
            health = self._request("GET", "/health")
            return {
                "connected": bool(health.get("ok")),
                "mode": "qgis_bridge" if health.get("ok") else "standalone",
                "qgis_version": health.get("qgis_version") or session.get("qgis_version", ""),
                "project_title": health.get("project_title", ""),
                "project_path": health.get("project_path", ""),
                "layer_count": health.get("layer_count", 0),
                "port": session["port"],
                "message": "Conectado ao QGIS via janus_qgis_bridge.",
            }
        except ConnectionError:
            return {
                "connected": False,
                "mode": "standalone",
                "message": "Sessão QGIS anterior inativa (modo independente).",
            }

    def list_layers(self) -> list[dict[str, Any]]:
        res = self._request("GET", "/layers")
        return list(res.get("layers", []))

    def inspect_layer(self, layer_name: str) -> dict[str, Any]:
        q = urllib.parse.urlencode({"name": layer_name})
        return self._request("GET", f"/layer?{q}")

    def get_layer_geojson(self, layer_name: str, limit: int = 2000) -> dict[str, Any]:
        q = urllib.parse.urlencode({"name": layer_name, "limit": str(limit)})
        return self._request("GET", f"/layer/geojson?{q}")
