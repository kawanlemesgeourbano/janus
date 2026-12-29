"""CLI entrypoint for `python -m janus_ai_service`."""

from __future__ import annotations

import argparse
import sys

from .server import run_server


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="JanusAI local loopback sidecar service")
    parser.add_argument("--host", default="127.0.0.1", help="Loopback host (must be 127.0.0.1)")
    parser.add_argument("--port", type=int, default=0, help="Port to bind (0 for ephemeral)")
    args = parser.parse_args(argv)
    return run_server(host=args.host, port=args.port)


if __name__ == "__main__":
    sys.exit(main())
