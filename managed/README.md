# Managed team reviews

This optional service adds a shared register to the static release-review page. It accepts short decision summaries, signs receipt and deletion events with a service Ed25519 key, and checks the entire team history on each read or write. The service runs behind an existing identity-aware reverse proxy. The browser sends requests only after a reviewer chooses **Team reviews → Connect**. The static studio and local record verification run independently.

## Install in a private directory

Use Python 3.11 or newer on a POSIX host. Run these commands from the repository root. Keep the virtual environment, database, keys, identity policy and connector credentials outside the document root.

```sh
export AEGIS_DATA="$HOME/.aegis-horizon"
mkdir -p -m 700 "$AEGIS_DATA"
python3 -m venv "$AEGIS_DATA/venv"
. "$AEGIS_DATA/venv/bin/activate"
pip install -r managed/requirements.txt
python -m managed.server rotate
python -m unittest discover -s managed -p 'test_*.py'
```

Provision `$AEGIS_DATA/teams.json` with mode 0600. Use stable, case-sensitive subject identifiers from your identity provider. An operator manages this file outside the web app. Replace it atomically. The backend reads membership on every request, so revoking a member takes effect on the next API call.

```json
{
  "platform": {
    "members": {
      "sso-subject-101": "admin",
      "sso-subject-102": "reviewer",
      "sso-subject-103": "viewer"
    }
  }
}
```

After installing the repository’s browser test dependencies, run `node managed/browser-test.mjs` from the repository root with the virtual environment active. This uses an isolated team, a loopback service and stub provider responses.

Viewers can read and export their own team's history. Reviewers can also publish summaries, draft briefings and preview configured service templates and reliability data. Admins can publish a human-approved summary and delete a shared payload. Each team represents a single authorization boundary. Use separate teams when reviewers should have access to different services.

## Connect the authenticating proxy

Set `AEGIS_ORIGIN` to the exact external HTTPS origin without a path or trailing slash. Set `AEGIS_PROXY_SECRET` to a high-entropy random value of at least 32 ASCII characters using a secret manager. Provision the identical value at the trusted proxy. Start the service under an unprivileged account.

```sh
export AEGIS_ORIGIN=https://reviews.example.org
python -m managed.server serve --port 4188
```

The server listens only on `127.0.0.1`. Use a dedicated origin. Terminate TLS, authenticate users, rate-limit requests and enforce request timeouts at the proxy. Route the static pages and API to this listener. The proxy must **replace** these headers, discarding any client-provided values.

| Header | Trusted source |
| --- | --- |
| X-Aegis-Proxy-Secret | Internal secret specific to this proxy and backend |
| X-Aegis-User | Verified identity provider subject |
| X-Aegis-Team | Team selected by trusted identity policy |

Pass through the browser's Origin, X-Aegis-Request and X-Aegis-Expected-Team headers. The last header checks that the active team matches the preview before a write. Disable cross-origin API access and response caching. Strip session cookies and bearer credentials before forwarding the authenticated request to Python. Suppress the internal secret in logs. A proxy that merely forwards identity headers gives callers control over authorization.

Example nginx location assuming a separately configured internal authentication subrequest, a fixed team and a root-readable secret include that sets X-Aegis-Proxy-Secret. The authentication subrequest must validate the enterprise session and return the trusted subject in X-Subject.

```nginx
location / {
    auth_request /internal-identity;
    auth_request_set $aegis_subject $upstream_http_x_subject;
    proxy_set_header X-Aegis-User $aegis_subject;
    proxy_set_header X-Aegis-Team platform;
    include /etc/nginx/private/aegis-proxy-secret.conf;
    proxy_set_header Authorization "";
    proxy_set_header Cookie "";
    proxy_pass http://127.0.0.1:4188;
}
```

Open `/review.html`, save or select a local decision, connect, inspect the summary and click **Share this summary**. The preview includes the service, owner, reason, exercise flag, modeled values, timestamp and record ID. Keep personal data and sensitive incident details out of these fields. The shared signature attests to what the authenticated account submitted. Verify the original local JSON separately to authenticate its contents and replay the evaluation.

## Configure optional adapters

Place these optional sibling objects next to `members` under a single authorized team. The server sends only operator-defined HTTPS requests. It rejects redirects and ignores environment HTTP proxies. Restrict egress to approved provider hosts. The example metric names assume recording rules owned by the operator.

```json
{
  "catalog": {
    "endpoint": "https://catalog.example.org/templates/account-search.json",
    "service": "Account Search",
    "token": "READ_ONLY_CATALOG_TOKEN"
  },
  "prometheus": {
    "endpoint": "https://metrics.example.org/api/v1/query",
    "token": "READ_ONLY_METRICS_TOKEN",
    "service": "Global Sign-in",
    "sloPct": 99.95,
    "windowDays": 30,
    "queries": {
      "rpm": "aegis_signin_eligible_requests_per_minute",
      "requests": "aegis_signin_eligible_requests_30d",
      "spent": "aegis_signin_failed_requests_30d",
      "observedAt": "aegis_signin_window_end_unix_seconds"
    }
  },
  "ai": {
    "endpoint": "https://briefing.example.org/v1/chat/completions",
    "model": "YOUR_APPROVED_MODEL",
    "token": "PROVIDER_API_TOKEN"
  }
}
```

**Preview service catalog** makes one HTTPS GET to the configured URL with an optional read-only bearer token. Point it at a fixed resource with no query string that returns a version 1 [service template](../examples/service.json). The service name must exactly match the configured name. No browser data, release record or team identifiers are forwarded. The server rejects observation packs, extra fields and mismatched services. The browser checks the template using the local import validator and waits for **Apply import** before changing the active review. A service template starts with no reviewed observations. Previewing it writes nothing to the catalog or team history.

**Preview Prometheus** queries one aggregate vector sample per field at a common evaluation time. The counters must be integer request counts over the configured window. The observedAt value is the source's actual window end in Unix seconds. Preserve source age when generating the recording rule. Missing, multiple, nonfinite or ambiguous results reject the preview. The returned object goes through the same local review and confirmation as a reliability file. See the [Prometheus query API](https://prometheus.io/docs/prometheus/latest/querying/api/#instant-queries).

**Draft briefing** optionally sends five approved fields to an OpenAI-compatible chat completions endpoint supporting JSON output. These fields are the disposition, failed requests, release limit, exposure percentage and recovery minutes. The model prioritizes three vetted clauses and chooses a follow-up question about the evidence, recovery drill or release allocation. The server renders values and citations from the saved record. Unsupported output, a timeout or absence of an AI provider uses the local template. The model cannot change a release decision. See the [structured output documentation](https://developers.openai.com/api/docs/guides/structured-outputs/).

## Verify, rotate and recover

Download **Export signed history** and preserve its verified head independently. Verify against an independently provisioned directory of trusted public `.pub` files. Use a private directory with mode 0700. The command checks every event, tenant, signature and retained payload. An independently stored head at the same revision also detects rollback to an older complete ledger.

```sh
python -m managed.server --data /secure/trusted-keys verify platform team-history.json --expect-head "$EXPECTED_HEAD"
python -m managed.server rotate
```

Rotation atomically replaces the active private key and preserves prior public keys. Distribute the new public key to independent verifiers through a trusted channel. An operator with both signing key access and write access to the database is inside the trust boundary. Protect the key directory, log checkpoints externally and use the enterprise backup policy.

For a consistent backup, stop writes, copy `reviews.sqlite`, `active.key`, every `.pub` and `teams.json` into encrypted storage, and record each team's head outside the backup. Restore all files into an isolated private directory. Check membership against current identity policy before reconnecting a restored service. Use an independent public-key directory to verify a fresh export against the recorded checkpoint. The export alone cannot recreate the private signing key. A restored instance must use a separate origin until its history and membership have been checked.

Delete a single summary with the administrator control. For retention, schedule the following command in the deployment environment using the approved retention period. It removes the payloads received before the cutoff and appends signed expiry events. Repeating a purge is safe.

```sh
python -m managed.server purge platform --days 90
```

Event metadata retains timestamps, a pseudonymous actor hash, team, hashed identifier, payload digest, signature and key ID. Existing downloaded exports, separate local browser copies and backups have independent lifecycles. Apply the organization's retention policy to these too. The reference server verifies all history on each request and is intended for bounded pilot volumes. Benchmark and plan archival before larger deployments.
