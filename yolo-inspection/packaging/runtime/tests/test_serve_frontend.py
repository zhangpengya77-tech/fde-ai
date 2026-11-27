from __future__ import annotations

import json
import importlib.util
import threading
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

import pytest

MODULE_PATH = Path(__file__).resolve().parents[1] / "serve_frontend.py"
SPEC = importlib.util.spec_from_file_location("fde_ai_serve_frontend", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Cannot load {MODULE_PATH}")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
create_server = MODULE.create_server


@pytest.fixture
def web_root(tmp_path: Path) -> Path:
    (tmp_path / "index.html").write_text("<main>FDE-AI</main>", encoding="utf-8")
    (tmp_path / "app.js").write_text("console.log('ok')", encoding="utf-8")
    return tmp_path


def test_serves_health_and_static_files(web_root: Path) -> None:
    server = create_server(web_root, "127.0.0.1", 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        port = server.server_address[1]
        with urlopen(f"http://127.0.0.1:{port}/__health") as response:
            assert json.load(response) == {
                "status": "ok",
                "product": "fde-ai-yolo-frontend",
            }
        with urlopen(f"http://127.0.0.1:{port}/") as response:
            assert response.read().decode() == "<main>FDE-AI</main>"
        with urlopen(f"http://127.0.0.1:{port}/app.js") as response:
            assert response.headers.get_content_type() in {
                "text/javascript",
                "application/javascript",
            }
        with pytest.raises(HTTPError) as error:
            urlopen(f"http://127.0.0.1:{port}/missing")
        assert error.value.code == 404
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_rejects_missing_index(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="index.html"):
        create_server(tmp_path, "127.0.0.1", 0)


def test_accepts_all_interfaces_for_local_network_access(web_root: Path) -> None:
    server = create_server(web_root, "0.0.0.0", 0)
    server.server_close()


@pytest.mark.parametrize("host", ["192.168.1.2", "example.com"])
def test_rejects_specific_non_loopback_host(web_root: Path, host: str) -> None:
    with pytest.raises(ValueError, match="loopback or all interfaces"):
        create_server(web_root, host, 0)
