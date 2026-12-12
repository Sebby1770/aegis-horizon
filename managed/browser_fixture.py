"""Ephemeral data and fake external services used only by the managed browser test."""

from datetime import datetime, timedelta, timezone
import json
import secrets
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from .ledger import Ledger, private_directory, rotate
from .server import TeamServer
from .test_managed import AI, CATALOG, METRICS
from tools.serve import public_file


def sample_response(url, token, *, payload=None):
    if url == CATALOG["endpoint"] and token == CATALOG["token"] and payload is None:
        template = json.loads(public_file("/examples/service.json").read_bytes())
        end = datetime.now(timezone.utc) - timedelta(minutes=1)
        template["window"].update(start=(end - timedelta(days=30)).isoformat(), end=end.isoformat())
        return template
    if url == AI["endpoint"] and token == AI["token"]:
        return {"choices": [{"message": {"content": '{"order":["impact","scope","decision"],"question":"recovery"}'}}]}
    if url.startswith(METRICS["endpoint"] + "?") and token == METRICS["token"]:
        query = parse_qs(urlsplit(url).query)["query"][0]
        now = datetime.now(timezone.utc).timestamp()
        samples = {"requests": 4320000000, "spent": 1980000, "last_sample": now - 60, "rpm": 120000}
        return {"status": "success", "data": {"resultType": "vector", "result": [{"value": [now, str(samples[query])]}]}}
    raise AssertionError("Unexpected outbound request")


def main():
    with TemporaryDirectory() as tmp, patch("managed.connectors.request_json", sample_response):
        directory = private_directory(tmp)
        rotate(directory)
        teams = {"test-team": {"members": {"fixture-user": "admin"}, "prometheus": METRICS, "catalog": CATALOG, "ai": AI}}
        (directory / "teams.json").write_text(json.dumps(teams))
        secret = secrets.token_hex(32)
        with TeamServer(Ledger(directory), secret, "http://127.0.0.1", 0) as server:
            server.origin = f"http://127.0.0.1:{server.server_port}"
            Thread(target=server.serve_forever, daemon=True).start()
            print(json.dumps({"origin": server.origin, "secret": secret}), flush=True)
            sys.stdin.read()
            server.shutdown()


if __name__ == "__main__":
    main()
