import json

import pytest
from aiohttp.test_utils import TestClient, TestServer

from tp_engine.protocol import parse_message
from tp_engine.server import create_app

TOKEN = "test-token-123"

import pathlib

WEB_DIR = pathlib.Path(__file__).resolve().parents[2] / "web"


@pytest.fixture
async def client():
    cli = TestClient(TestServer(create_app(TOKEN, web_dir=WEB_DIR)))
    await cli.start_server()
    yield cli
    await cli.close()


async def test_health(client):
    resp = await client.get("/health")
    assert resp.status == 200
    data = await resp.json()
    assert data["ok"] is True


async def test_ws_without_token_rejected(client):
    from aiohttp import ClientResponseError

    with pytest.raises(ClientResponseError) as exc:
        await client.ws_connect("/ws")
    assert exc.value.status == 401


async def test_ws_relay_and_ping(client):
    c1 = await client.ws_connect(f"/ws?token={TOKEN}")
    c2 = await client.ws_connect(f"/ws?token={TOKEN}")
    await c1.send_json({"type": "state", "v": 1, "running": True, "idx": 2})
    got = await c2.receive()
    msg = json.loads(got.data)
    assert msg["type"] == "state" and msg["idx"] == 2

    await c1.send_json({"type": "ping", "v": 1})
    pong = await c1.receive()
    assert json.loads(pong.data)["type"] == "pong"


async def test_invalid_message_dropped(client):
    c1 = await client.ws_connect(f"/ws?token={TOKEN}")
    c2 = await client.ws_connect(f"/ws?token={TOKEN}")
    await c1.send_str("bukan json")
    await c1.send_json({"type": "state", "v": 1, "idx": 9})
    got = await c2.receive()
    assert json.loads(got.data)["idx"] == 9


async def test_web_remote_served(client):
    resp = await client.get("/")
    assert resp.status == 200
    body = await resp.text()
    assert "/static/app.js" in body
    js = await client.get("/static/app.js")
    assert js.status == 200
    font = await client.get("/static/fonts/AtkinsonHyperlegible-Regular.ttf")
    assert font.status == 200
    esc = await client.get("/static/../pyproject.toml")
    assert esc.status == 404


async def test_pair_page_loopback(client):
    resp = await client.get("/pair")
    assert resp.status == 200
    body = await resp.text()
    assert "<svg" in body
    assert TOKEN in body


async def test_idle_watcher_fires_without_clients():
    import asyncio

    from tp_engine.server import idle_watcher

    fired = asyncio.Event()

    async def on_idle():
        fired.set()

    app = create_app(TOKEN)
    await asyncio.wait_for(idle_watcher(app, 0.2, on_idle, interval=0.05), timeout=3)
    assert fired.is_set()


def test_parse_message():
    assert parse_message('{"type":"state","v":1}')["type"] == "state"
    assert parse_message('{"type":"state"}')["v"] == 1
    assert parse_message('{"type":"hantu","v":1}') is None
    assert parse_message('{"type":"state","v":99}') is None
    assert parse_message("[]") is None


async def test_new_client_gets_cached_script_and_state(client):
    c1 = await client.ws_connect(f"/ws?token={TOKEN}")
    await c1.send_json({"type": "script", "v": 1, "rev": 1,
                        "items": [{"idx": 0, "kind": "text", "text": "Halo dunia."}]})
    await c1.send_json({"type": "state", "v": 1, "idx": 0, "running": False})
    await c1.close()

    c2 = await client.ws_connect(f"/ws?token={TOKEN}")
    first = json.loads((await c2.receive()).data)
    second = json.loads((await c2.receive()).data)
    types = {first["type"], second["type"]}
    assert types == {"script", "state"}
    script = first if first["type"] == "script" else second
    assert script["items"][0]["text"] == "Halo dunia."
