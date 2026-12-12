"""Tenant-scoped decisions. Private signing keys and trusted public keys live outside SQLite."""

import base64
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import sqlite3
import tempfile

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

ROOT = Path(__file__).resolve().parents[1]
FIELDS = {"synthetic", "recordId", "service", "owner", "outcome", "exposurePct", "recoveryMinutes",
          "failedRequests", "releaseLimit", "evaluatedAt", "reason"}
OUTCOMES = ("Hold", "Defer", "Eligible for owner review", "Approved")
ZERO = "0" * 64


class InvalidLedger(Exception):
    """Stored or exported data could not be authenticated."""


class Conflict(Exception):
    """An immutable record ID cannot be reused for this revision."""


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def validate(summary):
    if not isinstance(summary, dict) or summary.keys() != FIELDS:
        raise ValueError("Only the review summary fields are accepted")
    for key in ("recordId", "service", "owner", "outcome", "evaluatedAt", "reason"):
        value = summary[key]
        limit = 1200 if key == "reason" else 180
        if not isinstance(value, str) or not value.strip() or len(value) > limit:
            raise ValueError(f"Missing or invalid {key}")
    if type(summary["synthetic"]) is not bool:
        raise ValueError("Missing data provenance")
    if summary["outcome"] not in OUTCOMES:
        raise ValueError("Invalid outcome")
    if datetime.fromisoformat(summary["evaluatedAt"].replace("Z", "+00:00")).tzinfo is None:
        raise ValueError("Timestamp must have a time zone")
    for key in ("exposurePct", "recoveryMinutes", "failedRequests", "releaseLimit"):
        number = summary[key]
        if type(number) not in (float, int) or not 0 <= number <= 2**53 - 1 or not math.isfinite(number):
            raise ValueError(f"Invalid {key}")
    if summary["exposurePct"] > 100:
        raise ValueError("Invalid exposure")
    if summary["outcome"] in ("Approved", "Eligible for owner review") and summary["failedRequests"] > summary["releaseLimit"]:
        raise ValueError("A review above its release limit must be held or deferred")


def key_id(public):
    return hashlib.sha256(public).hexdigest()


def private_directory(path):
    path = Path(path).expanduser().resolve()
    if path.is_relative_to(ROOT):
        raise ValueError("Keep private state outside the application directory")
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_mode & 0o077:
        raise ValueError("Private state directory must be mode 0700")
    return path


def rotate(directory):
    """Install a new active key atomically. Retain public keys for historical verification."""
    key = Ed25519PrivateKey.generate()
    public = key.public_key().public_bytes_raw()
    kid = key_id(public)
    with (directory / (kid + ".pub")).open("xb") as out:
        out.write(public)
    with tempfile.NamedTemporaryFile(dir=directory, delete=False) as out:
        out.write(key.private_bytes_raw())
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, directory / "active.key")
    return kid


def verify(bundle, directory, team, expected_head=None):
    """Reconstruct the live records from signed events and check every retained payload."""
    try:
        if (bundle.keys() != {"format", "team", "events", "records", "head"}
                or bundle["format"] != "aegis-team-v1" or bundle["team"] != team):
            raise InvalidLedger("Unexpected team or export version")
        previous = ZERO
        active, seen, keys = {}, set(), {}
        for seq, entry in enumerate(bundle["events"], 1):
            if entry.keys() != {"event", "signature"}:
                raise InvalidLedger("Unexpected event properties")
            event = entry["event"]
            if event["team"] != team or event["seq"] != seq or event["prev"] != previous:
                raise InvalidLedger("Broken event chain")
            kid = event["key"]
            if kid not in keys:
                if not isinstance(kid, str) or len(kid) != 64 or any(ch not in "0123456789abcdef" for ch in kid):
                    raise InvalidLedger("Invalid signing key identifier")
                public = (directory / (kid + ".pub")).read_bytes()
                if key_id(public) != kid:
                    raise InvalidLedger("Untrusted signing key")
                keys[kid] = Ed25519PublicKey.from_public_bytes(public)
            keys[kid].verify(base64.b64decode(entry["signature"], validate=True), encoded(event))
            ref = event["ref"]
            if event["action"] == "saved" and ref not in seen:
                active[ref] = event["digest"]
                seen.add(ref)
            elif event["action"] in ("deleted", "expired") and active.get(ref) == event["digest"]:
                del active[ref]
            else:
                raise InvalidLedger("Invalid record transition")
            previous = digest(entry)
        if previous != bundle["head"] or (expected_head is not None and expected_head != previous):
            raise InvalidLedger("Ledger head mismatch")
        if active != {ref: digest(item) for ref, item in bundle["records"].items()}:
            raise InvalidLedger("Record payloads do not match signed history")
    except (ValueError, TypeError, KeyError, AttributeError, InvalidSignature, OSError) as exc:
        raise InvalidLedger("Invalid event, signature or trusted key") from exc


SCHEMA = """
CREATE TABLE IF NOT EXISTS event (
    team TEXT NOT NULL, seq INTEGER NOT NULL, entry TEXT NOT NULL,
    PRIMARY KEY(team, seq)
);
CREATE TRIGGER IF NOT EXISTS event_immutable BEFORE UPDATE ON event
BEGIN SELECT RAISE(ABORT, 'events are immutable'); END;
CREATE TRIGGER IF NOT EXISTS event_retained BEFORE DELETE ON event
BEGIN SELECT RAISE(ABORT, 'events are retained'); END;
CREATE TABLE IF NOT EXISTS payload (
    team TEXT NOT NULL, ref TEXT NOT NULL, summary TEXT NOT NULL,
    PRIMARY KEY(team, ref)
);
"""


class Ledger:
    def __init__(self, path):
        self.directory = private_directory(path)
        self.database = self.directory / "reviews.sqlite"
        if not (self.directory / "active.key").is_file():
            raise ValueError("Run the rotate command before serving reviews")
        with closing(sqlite3.connect(self.database)) as db:
            db.executescript(SCHEMA)

    @contextmanager
    def transaction(self, team, *, write=False):
        with closing(sqlite3.connect(self.database, timeout=10)) as db, db:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            rows = db.execute("SELECT seq,entry FROM event WHERE team=? ORDER BY seq", (team,))
            events = []
            for index, (seq, data) in enumerate(rows, 1):
                if index != seq:
                    raise InvalidLedger("Missing event")
                events.append(json.loads(data))
            rows = db.execute("SELECT ref,summary FROM payload WHERE team=?", (team,))
            bundle = {"format": "aegis-team-v1", "team": team, "events": events,
                      "records": {ref: json.loads(data) for ref, data in rows},
                      "head": digest(events[-1]) if events else ZERO}
            verify(bundle, self.directory, team)
            yield db, bundle

    def export(self, team):
        with self.transaction(team) as (_, bundle):
            return bundle

    def append(self, db, bundle, actor, action, ref, summary):
        team = bundle["team"]
        key = Ed25519PrivateKey.from_private_bytes((self.directory / "active.key").read_bytes())
        kid = key_id(key.public_key().public_bytes_raw())
        if (self.directory / (kid + ".pub")).read_bytes() != key.public_key().public_bytes_raw():
            raise InvalidLedger("Signing key does not match the trusted public key")
        seq = len(bundle["events"]) + 1
        event = {"seq": seq, "prev": bundle["head"], "team": team, "key": kid,
                 "at": datetime.now(timezone.utc).isoformat(), "action": action,
                 "actor": digest([team, actor]), "ref": ref, "digest": digest(summary)}
        signature = base64.b64encode(key.sign(encoded(event))).decode()
        entry = {"event": event, "signature": signature}
        db.execute("INSERT INTO event VALUES (?,?,?)", (team, seq, encoded(entry)))
        bundle["events"].append(entry)
        bundle["head"] = digest(entry)

    def save(self, team, actor, summary):
        validate(summary)
        ref = digest([team, summary["recordId"]])
        with self.transaction(team, write=True) as (db, bundle):
            if any(e["event"]["ref"] == ref for e in bundle["events"]):
                if digest(bundle["records"].get(ref)) == digest(summary):
                    return ref
                raise Conflict("Save a new revision before sharing a changed or removed record")
            db.execute("INSERT INTO payload VALUES (?,?,?)", (team, ref, encoded(summary)))
            self.append(db, bundle, actor, "saved", ref, summary)
        return ref

    def remove(self, team, actor, *, ref=None, before=None):
        if (ref is None) == (before is None):
            raise ValueError("Specify a record or retention cutoff")
        with self.transaction(team, write=True) as (db, bundle):
            if before is not None:
                remove = [e["event"]["ref"] for e in bundle["events"] if e["event"]["action"] == "saved"
                          and datetime.fromisoformat(e["event"]["at"]) < before]
            else:
                remove = [ref]
            count = 0
            for item in remove:
                if item in bundle["records"]:
                    self.append(db, bundle, actor, "expired" if before else "deleted", item, bundle["records"][item])
                    db.execute("DELETE FROM payload WHERE team=? AND ref=?", (team, item))
                    count += 1
            return count
