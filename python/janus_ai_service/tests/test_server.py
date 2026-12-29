"""Unit and integration tests for the JanusAI loopback sidecar service."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
import urllib.error
import urllib.request
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[2]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from janus_ai_service.server import create_server  # noqa: E402


class TestJanusAiSidecar(unittest.TestCase):
    def test_rejects_non_loopback_host_and_short_token(self) -> None:
        with self.assertRaises(ValueError):
            create_server(host="0.0.0.0", port=0, session_token="a" * 64)
        with self.assertRaises(ValueError):
            create_server(host="127.0.0.1", port=0, session_token="short")

    def test_subprocess_handshake_auth_health_tools_and_shutdown(self) -> None:
        token = "0123456789abcdef" * 4
        env = dict(os.environ)
        env["PYTHONPATH"] = str(SERVICE_ROOT)
        env["JANUS_AI_SESSION_TOKEN"] = token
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
            line = proc.stdout.readline().strip()
            handshake = json.loads(line)
            self.assertEqual(handshake["status"], "ready")
            port = int(handshake["port"])
            self.assertGreater(port, 0)

            # Unauthenticated request must fail with 401
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5)
            self.assertEqual(ctx.exception.code, 401)

            # Authenticated /health
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/health",
                headers={"X-Janus-Token": token},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                health = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(health["ok"])
            self.assertEqual(health["service"], "janus-ai")
            self.assertEqual(health["permission_profile"], "read_only")

            # Authenticated /tools
            req_tools = urllib.request.Request(
                f"http://127.0.0.1:{port}/tools",
                headers={"X-Janus-Token": token},
            )
            with urllib.request.urlopen(req_tools, timeout=5) as resp:
                tools_data = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(tools_data["ok"])
            self.assertEqual(len(tools_data["tools"]), 9)

            # Authenticated /shutdown
            req_stop = urllib.request.Request(
                f"http://127.0.0.1:{port}/shutdown",
                data=b"{}",
                method="POST",
                headers={"X-Janus-Token": token},
            )
            with urllib.request.urlopen(req_stop, timeout=5) as resp:
                stop_data = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(stop_data["ok"])
            proc.wait(timeout=5)
            self.assertEqual(proc.returncode, 0)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
