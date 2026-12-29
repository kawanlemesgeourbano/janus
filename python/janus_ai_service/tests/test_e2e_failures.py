"""End-to-end tests for JanusAI sidecar IPC, QGIS bridge mode, standalone fallback, and failure handling."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

SERVICE_ROOT = Path(__file__).resolve().parents[2]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from janus_ai_service.orchestrator import JanusAiOrchestrator  # noqa: E402
from janus_ai_service.qgis_client import QgisBridgeClient  # noqa: E402
from janus_ai_service.tools import JanusGeoToolchain  # noqa: E402


class _MockQgisBridgeHandler(BaseHTTPRequestHandler):
    expected_token = "bridge-secret-token-0123456789abcdef"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def _send(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        if self.headers.get("X-Janus-Bridge-Token") != self.expected_token:
            self._send(401, {"ok": False, "error": "Unauthorized"})
            return
        if self.path == "/health":
            self._send(
                200,
                {
                    "ok": True,
                    "qgis_version": "3.40.2-Bratislava",
                    "project_title": "Cadastro Urbano Teste",
                    "project_path": "C:/Projetos/cadastro.qgz",
                    "layer_count": 1,
                },
            )
            return
        if self.path == "/layers":
            self._send(
                200,
                {
                    "ok": True,
                    "layers": [
                        {
                            "id": "lotes_1",
                            "name": "lotes_qgis",
                            "type": "vector",
                            "crs": "EPSG:31983",
                            "feature_count": 1,
                        }
                    ],
                },
            )
            return
        if self.path.startswith("/layer/geojson"):
            self._send(
                200,
                {
                    "type": "FeatureCollection",
                    "crs": "EPSG:31983",
                    "features": [
                        {
                            "type": "Feature",
                            "id": 1,
                            "properties": {"id": "Q01", "area_registrada": 200.0},
                            "geometry": {
                                "type": "Polygon",
                                "coordinates": [[[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]],
                            },
                        }
                    ],
                },
            )
            return
        self._send(404, {"ok": False})


class _FailingLlmHandler(BaseHTTPRequestHandler):
    status_code = 429

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        _ = self.rfile.read(length)
        raw = json.dumps({"error": {"message": "rate limit"}}).encode("utf-8")
        self.send_response(self.status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class TestJanusAiEndToEndAndFailures(unittest.TestCase):
    def test_qgis_bridge_connected_and_disconnected_fallback(self) -> None:
        bridge = HTTPServer(("127.0.0.1", 0), _MockQgisBridgeHandler)
        b_port = bridge.server_address[1]
        thread = threading.Thread(target=bridge.serve_forever, daemon=True)
        thread.start()

        with tempfile.TemporaryDirectory() as tmp:
            session_file = Path(tmp) / ".janus_qgis_bridge.json"
            session_file.write_text(
                json.dumps(
                    {
                        "port": b_port,
                        "token": _MockQgisBridgeHandler.expected_token,
                        "qgis_version": "3.40.2-Bratislava",
                    }
                ),
                encoding="utf-8",
            )
            with mock.patch("janus_ai_service.qgis_client.bridge_session_path", return_value=session_file):
                tc = JanusGeoToolchain(data_dir=Path(tmp) / "data", qgis_client=QgisBridgeClient())
                listed = tc.execute(tool_name="list_sources_and_layers", args={})
                self.assertTrue(listed["qgis"]["connected"])
                self.assertEqual(listed["qgis"]["mode"], "qgis_bridge")
                self.assertEqual(listed["qgis_layers"][0]["name"], "lotes_qgis")

                area = tc.execute(tool_name="calculate_area_perimeter", args={"layer_name": "lotes_qgis"})
                self.assertAlmostEqual(area["rows"][0]["area_m2"], 200.0, places=2)

                # Now stop bridge and verify clean standalone fallback
                bridge.shutdown()
                bridge.server_close()
                offline = tc.qgis.status()
                self.assertFalse(offline["connected"])
                self.assertEqual(offline["mode"], "standalone")

    def test_sidecar_subprocess_tools_preview_audit_and_error_codes(self) -> None:
        token = "fedcba9876543210" * 4
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "plugin_data"
            geojson = Path(tmp) / "sample.geojson"
            geojson.write_text(
                json.dumps(
                    {
                        "type": "FeatureCollection",
                        "crs": {"type": "name", "properties": {"name": "EPSG:31983"}},
                        "features": [
                            {
                                "type": "Feature",
                                "properties": {"id": "L1", "area_registrada": 100.0},
                                "geometry": {
                                    "type": "Polygon",
                                    "coordinates": [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
                                },
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )

            env = dict(os.environ)
            env["PYTHONPATH"] = str(SERVICE_ROOT)
            env["JANUS_AI_SESSION_TOKEN"] = token
            env["JANUS_AI_DATA_DIR"] = str(data_dir)
            env["JANUS_AI_PERMISSION_PROFILE"] = "read_only"

            proc = subprocess.Popen(
                [sys.executable, "-u", "-m", "janus_ai_service", "--host", "127.0.0.1", "--port", "0"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                env=env,
            )
            try:
                assert proc.stdout is not None
                handshake = json.loads(proc.stdout.readline().strip())
                port = int(handshake["port"])
                headers = {"X-Janus-Token": token, "Content-Type": "application/json"}

                # 1. Execute tool over real loopback process
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/tools/execute",
                    data=json.dumps(
                        {"tool_name": "calculate_area_perimeter", "args": {"source_path": str(geojson)}}
                    ).encode("utf-8"),
                    headers=headers,
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    res = json.loads(resp.read().decode("utf-8"))
                self.assertAlmostEqual(res["rows"][0]["area_m2"], 100.0, places=2)

                # 2. Preview layer
                req_prev = urllib.request.Request(
                    f"http://127.0.0.1:{port}/project/preview",
                    data=json.dumps({"source_path": str(geojson)}).encode("utf-8"),
                    headers=headers,
                    method="POST",
                )
                with urllib.request.urlopen(req_prev, timeout=5) as resp:
                    prev = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(prev["returned_features"], 1)

                # 3. Export blocked in read_only -> HTTP 403
                req_exp = urllib.request.Request(
                    f"http://127.0.0.1:{port}/tools/execute",
                    data=json.dumps(
                        {"tool_name": "export_results", "args": {"format": "csv", "rows": []}, "confirmed": True}
                    ).encode("utf-8"),
                    headers=headers,
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx_403:
                    urllib.request.urlopen(req_exp, timeout=5)
                self.assertEqual(ctx_403.exception.code, 403)

                # 4. Unknown tool -> HTTP 400
                req_bad = urllib.request.Request(
                    f"http://127.0.0.1:{port}/tools/execute",
                    data=json.dumps({"tool_name": "run_pyqgis_script", "args": {"code": "import os"}}).encode("utf-8"),
                    headers=headers,
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx_400:
                    urllib.request.urlopen(req_bad, timeout=5)
                self.assertEqual(ctx_400.exception.code, 400)

                # 5. Audit history contains recorded operations
                req_audit = urllib.request.Request(
                    f"http://127.0.0.1:{port}/audit/history",
                    headers={"X-Janus-Token": token},
                )
                with urllib.request.urlopen(req_audit, timeout=5) as resp:
                    audit = json.loads(resp.read().decode("utf-8"))
                self.assertGreaterEqual(len(audit["entries"]), 3)

                # 6. Graceful shutdown
                req_stop = urllib.request.Request(
                    f"http://127.0.0.1:{port}/shutdown",
                    data=b"{}",
                    headers=headers,
                    method="POST",
                )
                with urllib.request.urlopen(req_stop, timeout=5) as resp:
                    self.assertTrue(json.loads(resp.read().decode("utf-8"))["ok"])
                proc.wait(timeout=5)
                self.assertEqual(proc.returncode, 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)
                if proc.stdout:
                    proc.stdout.close()
                if proc.stderr:
                    proc.stderr.close()

    def test_llm_http_failure_surfaces_friendly_error_without_secret_leak(self) -> None:
        srv = HTTPServer(("127.0.0.1", 0), _FailingLlmHandler)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            orch = JanusAiOrchestrator(geoagent_available=False)
            secret = "top-secret-key-xyz"
            res = orch.execute_chat(
                {
                    "question": "Teste de cota",
                    "provider": "gemini",
                    "model": "gemini-2.5-flash",
                    "base_url": f"http://127.0.0.1:{port}",
                    "api_key": secret,
                }
            )
            self.assertFalse(res["ok"])
            self.assertEqual(res["status"], "error")
            self.assertIn("cota", res["errors"][0].lower())
            self.assertNotIn(secret, json.dumps(res))
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
