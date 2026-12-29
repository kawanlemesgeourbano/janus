"""Tests for the JanusAI GeoAgent orchestrator, planning, confirmation gate, and Gemini/LLM adapters."""

from __future__ import annotations

import json
import sys
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[2]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from janus_ai_service.orchestrator import (  # noqa: E402
    BLOCKED_GEOAGENT_TOOLS,
    ConfirmationGate,
    JanusAiOrchestrator,
    build_geoagent_provider_kwargs,
    infer_plan,
)


class _MockGeminiHandler(BaseHTTPRequestHandler):
    last_api_key: str = ""
    last_path: str = ""

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        _ = self.rfile.read(length)
        _MockGeminiHandler.last_api_key = self.headers.get("x-goog-api-key", "")
        _MockGeminiHandler.last_path = self.path
        body = json.dumps(
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"thought": True, "text": "raciocínio interno oculto"},
                                {"text": "Plano concluído: 2 lotes com sobreposição identificados."},
                            ]
                        }
                    }
                ]
            }
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class TestJanusAiOrchestrator(unittest.TestCase):
    def test_infer_plan_identifies_controlled_geospatial_tools(self) -> None:
        interp, tools, steps = infer_plan(
            "Analise a camada de lotes, calcule áreas, verifique geometrias inválidas e detecte sobreposições.",
            "read_only",
        )
        self.assertIn("read_only", interp)
        self.assertIn("list_sources_and_layers", tools)
        self.assertIn("calculate_area_perimeter", tools)
        self.assertIn("validate_geometries", tools)
        self.assertIn("detect_overlaps", tools)
        self.assertEqual(len(steps), 4)
        self.assertIn("run_pyqgis_script", BLOCKED_GEOAGENT_TOOLS)

    def test_geoagent_provider_mapping_supports_gemini_and_compatible(self) -> None:
        gemini_cfg = build_geoagent_provider_kwargs(
            provider="gemini",
            model="gemini-2.5-flash",
            base_url="https://generativelanguage.googleapis.com/v1beta",
            api_key="secret-gemini-key",
            temperature=0.1,
            max_tokens=4096,
        )
        self.assertEqual(gemini_cfg["provider"], "gemini")
        self.assertEqual(gemini_cfg["model"], "gemini-2.5-flash")
        self.assertEqual(gemini_cfg["max_tokens"], 4096)

        compat_cfg = build_geoagent_provider_kwargs(
            provider="compatible",
            model="local-llm",
            base_url="http://127.0.0.1:8000/v1/",
            api_key="",
            temperature=None,
            max_tokens=None,
        )
        self.assertEqual(compat_cfg["provider"], "openai-compatible")
        self.assertEqual(compat_cfg["openai_compatible_base_url"], "http://127.0.0.1:8000/v1")

    def test_confirmation_gate_approves_denies_and_safe_denies_on_timeout(self) -> None:
        gate = ConfirmationGate()
        decisions: list[bool] = []

        def _worker(approve: bool) -> None:
            ok = gate.request_confirmation(
                run_id="run-1",
                tool_name="export_results",
                description="Exportar GPKG",
                args={"format": "gpkg"},
                timeout_seconds=5.0,
            )
            decisions.append(ok)

        t1 = threading.Thread(target=_worker, args=(True,))
        t1.start()
        for _ in range(50):
            pending = gate.list_pending("run-1")
            if pending:
                self.assertTrue(gate.resolve(pending[0]["confirmationId"], True))
                break
            time.sleep(0.02)
        t1.join(timeout=3)
        self.assertEqual(decisions, [True])

        # Denial path
        t2 = threading.Thread(target=_worker, args=(False,))
        t2.start()
        for _ in range(50):
            pending = gate.list_pending("run-1")
            if pending:
                self.assertTrue(gate.resolve(pending[0]["confirmationId"], False))
                break
            time.sleep(0.02)
        t2.join(timeout=3)
        self.assertEqual(decisions, [True, False])

        # Timeout must default to False (safe-deny)
        timed_out = gate.request_confirmation(
            run_id="run-timeout",
            tool_name="export_results",
            description="Timeout test",
            args={},
            timeout_seconds=1.0,
        )
        self.assertFalse(timed_out)

    def test_execute_chat_with_mock_gemini_returns_plan_and_never_leaks_api_key(self) -> None:
        srv = HTTPServer(("127.0.0.1", 0), _MockGeminiHandler)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            orch = JanusAiOrchestrator(geoagent_available=False)
            secret = "super-secret-gemini-key-do-not-leak"
            result = orch.execute_chat(
                {
                    "question": "Verifique sobreposições na camada de lotes e calcule áreas.",
                    "provider": "gemini",
                    "model": "gemini-2.5-flash",
                    "base_url": f"http://127.0.0.1:{port}",
                    "api_key": secret,
                    "temperature": 0.2,
                    "max_tokens": 1024,
                    "permission_profile": "read_only",
                    "project_context": {"projeto": "Cidade Teste"},
                }
            )
            self.assertTrue(result["ok"])
            self.assertEqual(result["status"], "done")
            self.assertEqual(_MockGeminiHandler.last_api_key, secret)
            self.assertIn("/models/gemini-2.5-flash:generateContent", _MockGeminiHandler.last_path)
            self.assertIn("2 lotes com sobreposição", result["answer"])
            self.assertNotIn(secret, json.dumps(result))
            self.assertEqual(len(result["steps"]), 4)
            self.assertTrue(all(s["status"] == "done" for s in result["steps"]))
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
