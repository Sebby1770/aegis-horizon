"""Optional same-origin review service, behind an authenticating reverse proxy."""

import argparse
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import sqlite3
from urllib.parse import urlsplit

from tools.serve import public_file

from .connectors import draft_brief, read_catalog, read_prometheus, Unavailable
from .ledger import Conflict, InvalidLedger, Ledger, private_directory, rotate, verify


class Denied(Exception):
    pass


class TeamServer(ThreadingHTTPServer):
    request_queue_size = 128

    def __init__(self, ledger, secret, origin, port=4188):
        address = urlsplit(origin)
        if not secret.isascii() or len(secret) < 32:
            raise ValueError("Set AEGIS_PROXY_SECRET to a random secret of at least 32 ASCII characters")
        if (not address.hostname or address.username or address.password or address.path or address.query or address.fragment
                or not (address.scheme == "https" or (address.scheme == "http" and address.hostname in {"localhost", "127.0.0.1"}))):
            raise ValueError("Set AEGIS_ORIGIN to the exact external HTTPS origin without a trailing slash")
        self.ledger, self.secret, self.origin = ledger, secret, origin
        super().__init__(("127.0.0.1", port), Handler)


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def send_data(self, code, obj, media="application/json"):
        raw = obj if isinstance(obj, bytes) else json.dumps(obj, allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def require_header(self, key):
        values = self.headers.get_all(key, [])
        if len(values) != 1 or not values[0] or not values[0].isascii():
            raise Denied()
        return values[0]

    def identity(self):
        if not secrets.compare_digest(self.require_header("X-Aegis-Proxy-Secret"), self.server.secret):
            raise Denied()
        if self.require_header("X-Aegis-Request") != "review":
            raise Denied()
        if self.command == "POST" and self.require_header("Origin") != self.server.origin:
            raise Denied()
        user = self.require_header("X-Aegis-User")
        team = self.require_header("X-Aegis-Team")
        if self.command == "POST" and self.require_header("X-Aegis-Expected-Team") != team:
            raise Denied()
        try:
            # Re-read on each API request so a removed member loses their next access.
            path = self.server.ledger.directory / "teams.json"
            conf = json.loads(path.read_text())[team]
            role = conf["members"][user]
        except (OSError, KeyError, ValueError, TypeError) as err:
            raise Denied() from err
        if role not in ("viewer", "reviewer", "admin"):
            raise Denied()
        return team, user, role, conf

    def read_body(self):
        if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
            raise ValueError()
        size = int(self.require_header("Content-Length"))
        if not 0 <= size <= 16384:
            raise ValueError()
        obj = json.loads(self.rfile.read(size))
        if not isinstance(obj, dict):
            raise ValueError()
        return obj

    def api(self, path):
        team, user, role, conf = self.identity()
        ledger = self.server.ledger
        if self.command in ("GET", "HEAD"):
            if path == "/api/team/export":
                return self.send_data(200, ledger.export(team))
            if path == "/api/team":
                bundle = ledger.export(team)
                return self.send_data(200, {"team": team, "role": role, "head": bundle["head"],
                                            "events": len(bundle["events"]), "records": bundle["records"],
                                            "catalog": bool(conf.get("catalog")),
                                            "metrics": bool(conf.get("prometheus")), "ai": bool(conf.get("ai"))})
        elif self.command == "POST":
            if role == "viewer":
                raise Denied()
            body = self.read_body()
            if path == "/api/team/reviews":
                if body.get("outcome") == "Approved" and role != "admin":
                    raise Denied()
                return self.send_data(200, {"ref": ledger.save(team, user, body)})
            if path == "/api/team/remove":
                if role != "admin":
                    raise Denied()
                return self.send_data(200, {"removed": ledger.remove(team, user, ref=body.get("ref"))})
            if path == "/api/team/catalog" and conf.get("catalog"):
                if body:
                    raise ValueError("Catalog requests accept no parameters")
                return self.send_data(200, read_catalog(conf["catalog"]))
            if path == "/api/team/metrics" and conf.get("prometheus"):
                return self.send_data(200, read_prometheus(conf["prometheus"]))
            if path == "/api/team/brief":
                summary = ledger.export(team)["records"].get(body.get("ref"))
                if summary:
                    return self.send_data(200, draft_brief(summary, conf.get("ai")))
        self.send_data(404, {"error": "Team resource unavailable"})

    def handle_request(self):
        path = self.path.split("?", 1)[0]
        if not path.startswith("/api/"):
            file = public_file(path)
            if file and self.command in ("GET", "HEAD"):
                return self.send_data(200, file.read_bytes(), mimetypes.guess_type(file.name)[0])
            return self.send_data(404, {"error": "Unknown resource"})
        try:
            self.api(path)
        except Denied:
            self.send_data(403, {"error": "This request needs an authorized team member and a trusted sign-in proxy."})
        except Conflict as exc:
            self.send_data(409, {"error": str(exc)})
        except Unavailable as exc:
            self.send_data(503, {"error": str(exc)})
        except (InvalidLedger, sqlite3.Error, OSError):
            self.send_data(503, {"error": "The ledger could not be verified or stored. Contact your team administrator."})
        except (ValueError, TypeError, OverflowError, RecursionError):
            self.send_data(400, {"error": "Check the decision summary, units, owner and evaluation time."})

    do_GET = do_HEAD = do_POST = handle_request


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--data", default=os.getenv("AEGIS_DATA", "~/.aegis-horizon"))
    commands = cli.add_subparsers(dest="command", required=True)
    commands.add_parser("rotate")
    commands.add_parser("serve").add_argument("--port", type=int, default=4188)
    check = commands.add_parser("verify")
    check.add_argument("team")
    check.add_argument("file", type=Path)
    check.add_argument("--expect-head")
    prune = commands.add_parser("purge")
    prune.add_argument("team")
    prune.add_argument("--days", type=int, required=True)
    args = cli.parse_args()
    directory = private_directory(args.data)
    if args.command == "rotate":
        print("Active Ed25519 key", rotate(directory))
    elif args.command == "verify":
        bundle = json.loads(args.file.read_bytes())
        verify(bundle, directory, args.team, args.expect_head)
        print("Verified team export", args.team, bundle["head"])
    elif args.command == "purge":
        if args.days <= 0:
            cli.error("Retention days must be positive")
        cutoff = datetime.now(timezone.utc) - timedelta(days=args.days)
        print("Expired payloads", Ledger(directory).remove(args.team, "retention", before=cutoff))
    else:
        with TeamServer(Ledger(directory), os.getenv("AEGIS_PROXY_SECRET", ""), os.getenv("AEGIS_ORIGIN", ""), args.port) as server:
            print(f"Serving on http://127.0.0.1:{server.server_port} behind the configured proxy", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
