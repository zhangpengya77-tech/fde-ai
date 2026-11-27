from __future__ import annotations

import argparse
import ipaddress
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class FrontendRequestHandler(SimpleHTTPRequestHandler):
    server_version = "FDE-AI-YOLO-Frontend/1.0"

    def do_GET(self) -> None:  # noqa: N802 - stdlib handler API
        if self.path.split("?", 1)[0] == "/__health":
            payload = json.dumps(
                {"status": "ok", "product": "fde-ai-yolo-frontend"},
                separators=(",", ":"),
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def log_message(self, format: str, *args: object) -> None:
        print(f"frontend access: {self.address_string()} {format % args}", flush=True)

    def log_error(self, format: str, *args: object) -> None:
        print(f"frontend error: {self.address_string()} {format % args}", flush=True)


def create_server(root: Path, host: str, port: int) -> ThreadingHTTPServer:
    root = root.resolve()
    try:
        address = ipaddress.ip_address(host)
    except ValueError as error:
        raise ValueError("host must be a loopback or all interfaces IP address") from error
    if not (address.is_loopback or address.is_unspecified):
        raise ValueError("host must be a loopback or all interfaces IP address")
    if not (root / "index.html").is_file():
        raise ValueError(f"frontend root must contain index.html: {root}")

    handler = partial(FrontendRequestHandler, directory=str(root))
    return ThreadingHTTPServer((host, port), handler)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Serve the packaged FDE-AI YOLO UI")
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5173)
    args = parser.parse_args(argv)

    server = create_server(args.root, args.host, args.port)
    print(f"frontend ready: http://{args.host}:{server.server_address[1]}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
