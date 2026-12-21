"""Integration checks use an isolated state directory and no production endpoints."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import sqlite3
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch

from managed.connectors import draft_brief, read_catalog, read_prometheus, request_json, Unavailable
from managed.ledger import Conflict, InvalidLedger, Ledger, private_directory, rotate, validate, verify
from managed.server import TeamServer
from tools.serve import StudioFiles, StudioServer, public_file

SUMMARY = {"recordId": "review-1", "service": "Global Sign-in", "owner": "Release lead",
           "synthetic": True, "outcome": "Hold", "exposurePct": 40, "recoveryMinutes": 15,
           "failedRequests": 120000, "releaseLimit": 45000,
           "evaluatedAt": "2026-12-06T00:00:00Z", "reason": "Impact exceeds policy."}
ORIGIN = "https://review.example.org"
SECRET = "random-test-only-token-for-trusted-proxy"
AI = {"token": "private", "endpoint": "https://ai.example.org/v1/chat/completions", "model": "example"}
CATALOG = {"token": "catalog-read-only", "endpoint": "https://catalog.example.org/account-search", "service": "Account Search"}
METRICS = {"token": "private", "endpoint": "https://metrics.example.org/api/v1/query", "service": "Global Sign-in",
           "sloPct": 99.95, "windowDays": 30, "queries": {"rpm": "rpm", "spent": "spent", "requests": "requests", "observedAt": "last_sample"}}


class Fixture(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = private_directory(tmp.name)
        self.first_key = rotate(self.directory)
        self.ledger = Ledger(self.directory)

    def save(self):
        return self.ledger.save("blue", "one", SUMMARY)


class LedgerTests(Fixture):
    def test_parallel_retries_share_one_id_and_never_replace_a_revision(self):
        with ThreadPoolExecutor(4) as pool:
            results = [pool.submit(self.save) for _ in range(8)]
        self.assertEqual(len({f.result() for f in results}), 1)
        self.assertEqual(len(self.ledger.export("blue")["events"]), 1)
        with self.assertRaises(Conflict):
            self.ledger.save("blue", "one", {**SUMMARY, "owner": "Someone else"})

    def test_rotation_keeps_old_records_verifiable_and_recovery_preserves_head(self):
        self.save()
        second_key = rotate(self.directory)
        self.ledger.save("blue", "one", {**SUMMARY, "recordId": "review-2"})
        bundle = self.ledger.export("blue")
        self.assertEqual([entry["event"]["key"] for entry in bundle["events"]], [self.first_key, second_key])
        backup = self.directory / "backup"
        shutil.copytree(self.directory, backup)
        self.assertEqual(Ledger(backup).export("blue"), bundle)
        verify(json.loads(json.dumps(bundle)), backup, "blue", bundle["head"])
        with self.assertRaises(InvalidLedger):
            verify(bundle, backup, "blue", "older-checkpoint")

    def test_payload_removal_appends_a_tombstone_and_purge_is_idempotent(self):
        ref = self.save()
        self.assertEqual(self.ledger.remove("blue", "admin", ref=ref), 1)
        self.assertEqual(self.ledger.remove("blue", "admin", ref=ref), 0)
        with self.assertRaises(Conflict):
            self.save()
        self.ledger.save("blue", "two", {**SUMMARY, "recordId": "second"})
        cutoff = datetime.now(timezone.utc) + timedelta(days=1)
        self.assertEqual(self.ledger.remove("blue", "retention", before=cutoff), 1)
        self.assertEqual(self.ledger.remove("blue", "retention", before=cutoff), 0)
        bundle = self.ledger.export("blue")
        self.assertEqual(bundle["records"], {})
        self.assertNotIn(SUMMARY["owner"], json.dumps(bundle))
        self.assertEqual([e["event"]["action"] for e in bundle["events"]], ["saved", "deleted", "saved", "expired"])

    def test_tampering_with_a_payload_sequence_or_signature_is_detected(self):
        ref = self.save()
        original = self.ledger.export("blue")
        for changed in ("owner", "seq", "signature", "team", "key"):
            bad = deepcopy(original)
            if changed == "owner":
                bad["records"][ref]["owner"] = "Another owner"
            elif changed == "signature":
                bad["events"][0]["signature"] = "AAAA"
            else:
                bad["events"][0]["event"][changed] = "../untrusted"
            with self.assertRaises(InvalidLedger):
                verify(bad, self.directory, "blue")
        with closing(sqlite3.connect(self.ledger.database)) as db, db:
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("UPDATE event SET seq=99")
            db.execute("UPDATE payload SET summary='{}'")
        with self.assertRaises(InvalidLedger):
            self.ledger.export("blue")

    def test_failed_signature_write_never_leaves_a_partial_summary(self):
        (self.directory / "active.key").unlink()
        with self.assertRaises(OSError):
            self.save()
        self.assertEqual(self.ledger.export("blue")["records"], {})

    def test_invalid_data_and_extra_fields_are_rejected(self):
        for invalid in [{"token": "secret"}, {"exposurePct": 105}, {"exposurePct": True},
                        {"releaseLimit": float("nan")}, {"synthetic": "false"}, {"outcome": "Approved"},
                        {"evaluatedAt": "2026-12-05"}, {"owner": ""}]:
            with self.assertRaises(ValueError):
                validate({**SUMMARY, **invalid})


class ServerTests(Fixture):
    def setUp(self):
        super().setUp()
        self.config = self.directory / "teams.json"
        self.config.write_text(json.dumps({"blue": {"members": {"one": "admin", "two": "reviewer", "three": "viewer"}},
                                           "green": {"members": {"one": "admin"}}}))
        self.server = TeamServer(self.ledger, SECRET, ORIGIN, 0)
        worker = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        worker.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        logs = patch("managed.server.Handler.log_message")
        logs.start()
        self.addCleanup(logs.stop)

    def request(self, path="", body=None, user="one", team="blue", origin=ORIGIN, secret=SECRET, expected=None):
        headers = {"X-Aegis-Proxy-Secret": secret, "X-Aegis-User": user, "X-Aegis-Team": team,
                   "Origin": origin, "X-Aegis-Expected-Team": expected or team, "X-Aegis-Request": "review", "Content-Type": "application/json"}
        with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)) as client:
            client.request("POST" if body is not None else "GET", "/api/team" + path,
                           json.dumps(body) if body is not None else None, headers)
            response = client.getresponse()
            return response.status, json.loads(response.read())

    def test_revocation_invalid_proxy_and_origin_fail_closed(self):
        self.assertEqual(self.request()[0], 200)
        self.assertEqual(self.request(secret="forged")[0], 403)
        self.assertEqual(self.request(user="stranger")[0], 403)
        self.assertEqual(self.request("/reviews", SUMMARY, origin="https://untrusted.example.org")[0], 403)
        self.assertEqual(self.request("/reviews", SUMMARY, team="green", expected="blue")[0], 403)
        self.config.write_text("{}")
        self.assertEqual(self.request("/export")[0], 403)
        self.config.write_text("broken")
        self.assertEqual(self.request()[0], 403)

    def test_access_roles_and_cross_tenant_boundaries(self):
        self.assertEqual(self.request("/reviews", SUMMARY, user="three")[0], 403)
        code, item = self.request("/reviews", SUMMARY, user="two")
        self.assertEqual(code, 200)
        self.assertEqual(self.request("/reviews", {**SUMMARY, "failedRequests": 15, "outcome": "Approved"}, user="two")[0], 403)
        self.assertEqual(self.request("/reviews", {**SUMMARY, "reason": "revised"})[0], 409)
        self.assertEqual(self.request("/export", user="three")[1]["records"][item["ref"]], SUMMARY)
        self.assertEqual(self.request("/export", team="green")[1]["records"], {})
        self.assertEqual(self.request("/brief", item, team="green")[0], 404)
        self.assertEqual(self.request("/remove", item, team="green")[1]["removed"], 0)
        self.assertEqual(self.request("/remove", item, user="two")[0], 403)
        self.assertEqual(self.request("/brief", item)[1]["mode"], "Local template")
        self.assertEqual(self.request("/remove", item)[1]["removed"], 1)

    @patch("managed.connectors.build_opener")
    def test_catalog_is_a_team_scoped_get_without_local_data_or_writes(self, opener):
        config = json.loads(self.config.read_text())
        config["blue"]["catalog"] = CATALOG
        self.config.write_text(json.dumps(config))
        history = self.ledger.export("blue")
        self.assertTrue(self.request()[1]["catalog"])
        self.assertFalse(self.request(team="green")[1]["catalog"])
        self.assertEqual(self.request("/catalog", {}, team="green")[0], 404)
        self.assertEqual(self.request("/catalog", {}, user="three")[0], 403)
        self.assertEqual(self.request("/catalog", {"url": "https://attacker.example.org"})[0], 400)
        opener.assert_not_called()
        fixture = public_file("/examples/service.json").read_bytes()
        opener.return_value.open.return_value.__enter__.return_value.read.return_value = fixture
        self.assertEqual(self.request("/catalog", {}, user="two"), (200, json.loads(fixture)))
        opener.return_value.open.assert_called_once()
        req = opener.return_value.open.call_args.args[0]
        self.assertEqual(req.get_method(), "GET")
        self.assertEqual(req.full_url, CATALOG["endpoint"])
        self.assertIsNone(req.data)
        self.assertEqual(dict(req.header_items()), {"Accept": "application/json", "Authorization": "Bearer " + CATALOG["token"]})
        self.assertEqual(history, self.ledger.export("blue"))
        opener.return_value.open.side_effect = TimeoutError("sensitive details")
        code, result = self.request("/catalog", {})
        self.assertEqual(code, 503)
        self.assertNotIn("sensitive details", result["error"])

    @patch.object(StudioFiles, "log_message")
    def test_both_servers_publish_only_the_application(self, _log):
        static = StudioServer(("127.0.0.1", 0), StudioFiles)
        threading.Thread(target=static.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(static.server_close)
        self.addCleanup(static.shutdown)
        allowed = ("/", "/review.html", "/studio.html", "/examples/command-center.html", "/src/review.js?v=3", "/managed/client.js",
                   "/examples/reliability.json", "/examples/decision-meeting.pdf", "/assets/aegis-mark.svg")
        denied = ("/.git/config", "/managed/teams.json", "/managed/server.py", "/managed/active.key",
                  "/src/../managed/client.js", "/src/%2e%2e/managed/client.js", "/src/", "/src/private.json")
        for server in (static, self.server):
            for path in allowed + denied:
                with self.subTest(port=server.server_port, path=path):
                    with closing(HTTPConnection("127.0.0.1", server.server_port, timeout=5)) as client:
                        client.request("GET", path)
                        response = client.getresponse()
                        self.assertEqual(response.status, 200 if path in allowed else 404)
                        if path in allowed:
                            self.assertEqual(response.read(), public_file(path.split("?", 1)[0]).read_bytes())

    def test_server_does_not_accept_unsafe_configuration(self):
        with self.assertRaises(ValueError):
            private_directory(Path(__file__).parent)
        for secret, origin in [("", ORIGIN), (SECRET, ""), (SECRET, "http://example.org")]:
            with self.assertRaises(ValueError):
                TeamServer(self.ledger, secret, origin, 0)


class ConnectorTests(unittest.TestCase):
    @patch("managed.connectors.request_json")
    def test_catalog_rejects_other_services_evidence_and_provider_metadata(self, send):
        template = json.loads(public_file("/examples/service.json").read_bytes())
        for extra in [{"kind": "rehearsal"}, {"version": True}, {"service": "Other"}, {"evidence": []},
                      {"authorization": "private"}, {"policy": {**template["policy"], "token": "private"}},
                      {"dependencies": [{"from": {"other": "private"}}]}, {"rpm": float("nan")}]:
            send.return_value = {**template, **extra}
            with self.assertRaises(Unavailable):
                read_catalog(CATALOG)
        send.reset_mock()
        with self.assertRaises(Unavailable):
            read_catalog({**CATALOG, "endpoint": CATALOG["endpoint"] + "?q=parameter"})
        send.assert_not_called()

    @patch("managed.connectors.request_json")
    def test_ai_cannot_invent_values_and_receives_only_allowlisted_fields(self, send):
        send.return_value = {"choices": [{"message": {"content": '{"order":["impact","scope","decision"],"question":"recovery"}'}}]}
        result = draft_brief(SUMMARY, AI)
        self.assertEqual(result["mode"], "AI-arranged briefing")
        self.assertIn("120,000", result["lines"][0])
        self.assertIn("recovery time", result["lines"][-1])
        payload = json.loads(send.call_args.kwargs["payload"]["messages"][1]["content"])
        self.assertEqual(set(payload), {"exposurePct", "recoveryMinutes", "failedRequests", "releaseLimit", "outcome"})
        for invalid in ['{"order":["impact","scope","decision"],"question":"Approve now"}',
                        '{"order":["impact","scope","Approved"],"question":"recovery"}', '{"order":["scope","scope","impact"]}',
                        '{"order":["impact","scope","decision"],"decision":"Ship now"}', "arbitrary output"]:
            send.return_value["choices"][0]["message"]["content"] = invalid
            self.assertEqual(draft_brief(SUMMARY, AI)["lines"], draft_brief(SUMMARY)["lines"])
        send.side_effect = TimeoutError()
        self.assertIn("Local template", draft_brief(SUMMARY, AI)["mode"])

    @patch("managed.connectors.request_json")
    def test_fixed_queries_preserve_real_sample_age_and_reject_ambiguous_results(self, send):
        now = datetime(2026, 12, 6, tzinfo=timezone.utc)

        def sample(value):
            return {"status": "success", "data": {"resultType": "vector", "result": [{"value": [now.timestamp(), str(value)]}]}}

        send.side_effect = [sample((now - timedelta(days=2)).timestamp()), sample(4320000000), sample(1980000), sample(100000.1234561)]
        result = read_prometheus(METRICS, now=now)
        self.assertEqual(result["window"]["end"], "2026-12-04T00:00:00Z")
        self.assertEqual(result["units"]["rpm"], "requests/min")
        self.assertFalse(result["synthetic"])
        self.assertEqual(result["rpm"], 100000.123457)
        self.assertTrue(all(call.args[0].startswith(METRICS["endpoint"] + "?query=") for call in send.call_args_list))
        many = sample(1)
        many["data"]["result"].append(sample(2))
        for bad in [sample("NaN"), sample(2**54), many, {"status": "error"}, TimeoutError()]:
            send.side_effect = [bad]
            with self.assertRaises(Unavailable):
                read_prometheus(METRICS, now=now)

    def test_outbound_secrets_require_https(self):
        for url in ["file:///example", "http://example.com", "https://user:token@example.org"]:
            with self.assertRaises(ValueError):
                request_json(url, "secret")
