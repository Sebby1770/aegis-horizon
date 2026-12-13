"""Operator-configured outbound requests. The browser never chooses a URL, query or key."""

from datetime import datetime, timedelta, timezone
import json
import math
from urllib.error import URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request


class Unavailable(Exception):
    """Connector failures must not overwrite the last reviewed observation."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request_json(url, token, *, payload=None):
    dest = urlsplit(url)
    if dest.scheme != "https" or not dest.hostname or dest.username or dest.password or dest.fragment:
        raise ValueError("An HTTPS connector endpoint is required")
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode()
    request = Request(url, data=data, headers=headers)
    with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=5) as response:
        raw = response.read(128 * 1024 + 1)
        if len(raw) > 128 * 1024:
            raise ValueError("Oversized connector response")
        return json.loads(raw)


CONNECTOR_ERRORS = (ValueError, TypeError, KeyError, IndexError, AttributeError, OSError, URLError, OverflowError, RecursionError)


def read_catalog(config):
    """Fetch one preselected service template, without passing any browser data to the catalog."""
    try:
        endpoint, service = config["endpoint"], config["service"]
        if (not isinstance(service, str) or not service.strip() or len(service) > 180
                or urlsplit(endpoint).query):
            raise ValueError("Configure one service and a static catalog URL")
        item = request_json(endpoint, config.get("token"))
        if (item["kind"] != "service" or type(item["version"]) is not int or item["version"] != 1
                or item["service"] != service or type(item["synthetic"]) is not bool):
            raise ValueError("Unexpected service or version")
        # Keep provider metadata, decisions and observation data out of this channel.
        # The shared import preview performs full semantic validation before applying.
        scalar = {"kind", "version", "synthetic", "service", "build", "environment", "owner", "mode",
                  "rpm", "rolloutPct", "sharedPct", "overlapPct", "failurePct", "recoveryMin", "capacityDays"}
        sections = {
            "window": {"start", "end", "requests", "spent", "sloPct"},
            "policy": {"version", "owner", "allocationPct", "effectiveAt", "expiresAt"},
            "sources": {"traffic", "scope", "failure", "recovery", "budget"},
        }

        def check_fields(obj, allowed):
            if not isinstance(obj, dict) or obj.keys() - allowed or any(isinstance(v, (dict, list)) for v in obj.values()):
                raise ValueError("Unexpected catalog fields")

        if item.keys() != scalar | sections.keys() | {"dependencies"}:
            raise ValueError("Expected a service template")
        check_fields({key: item[key] for key in scalar}, scalar)
        for section, allowed in sections.items():
            check_fields(item[section], allowed)
        if not isinstance(item["dependencies"], list) or len(item["dependencies"]) > 200:
            raise ValueError("Unexpected dependency list")
        for dependency in item["dependencies"]:
            check_fields(dependency, {"from", "to", "source", "required", "shared", "fallbackPct"})
        json.dumps(item, allow_nan=False)
        return item
    except CONNECTOR_ERRORS as exc:
        raise Unavailable("The catalog is unavailable or returned an unexpected service template. Your current review is unchanged.") from exc


def read_prometheus(config, *, now=None):
    """Read four instant aggregates at the same evaluation time, never per-user series."""
    now = now or datetime.now(timezone.utc)
    try:
        endpoint = config["endpoint"]
        if urlsplit(endpoint).query:
            raise ValueError("Expected a query endpoint without a query string")

        def sample(field):
            params = urlencode({"query": config["queries"][field], "time": now.timestamp()})
            response = request_json(endpoint + "?" + params, config.get("token"))
            data = response["data"]
            if response["status"] != "success" or response.get("warnings") or data["resultType"] != "vector" or len(data["result"]) != 1:
                raise ValueError("Expected one complete aggregate")
            value = float(data["result"][0]["value"][1])
            if not math.isfinite(value) or value < 0 or value > 2**53 - 1:
                raise ValueError("Invalid aggregate")
            return value

        observed = datetime.fromtimestamp(sample("observedAt"), tz=timezone.utc)
        duration = timedelta(days=config["windowDays"])
        requests, spent, rpm = sample("requests"), sample("spent"), sample("rpm")
        slo = config["sloPct"]
        if not (observed <= now and duration > timedelta(0) and 0 < slo <= 100 and round(slo, 6) == slo
                and 0 < rpm <= 1e9 and requests > 0 and requests.is_integer() and spent.is_integer() and spent <= requests):
            raise ValueError("Invalid measurement window")
        return {
            "kind": "reliability", "version": 1, "service": config["service"],
            "source": "Prometheus aggregate", "synthetic": False, "rpm": math.ceil(rpm * 1_000_000) / 1_000_000,
            "window": {"start": (observed - duration).isoformat().replace("+00:00", "Z"),
                       "end": observed.isoformat().replace("+00:00", "Z"),
                       "requests": int(requests), "spent": int(spent), "sloPct": slo},
            "units": {"rpm": "requests/min", "requests": "requests", "spent": "requests", "sloPct": "percent"}
        }
    except CONNECTOR_ERRORS as exc:
        raise Unavailable("Prometheus is unavailable or returned ambiguous data. Review the last observation before proceeding.") from exc


def draft_brief(summary, config=None):
    """A constrained model arranges source-backed clauses. Only local code renders facts."""
    parts = {
        "decision": f"Recorded disposition: {summary['outcome']}. [outcome]",
        "impact": f"Modeled impact is {summary['failedRequests']:,} failed requests against a limit of {summary['releaseLimit']:,}. [failedRequests, releaseLimit]",
        "scope": f"The scenario exposes {summary['exposurePct']}% of traffic for {summary['recoveryMinutes']} minutes. [exposurePct, recoveryMinutes]",
    }
    questions = {
        "containment": "Which rehearsal established the effective exposure for this release? [exposurePct]",
        "recovery": "How recently did this service demonstrate the modeled recovery time? [recoveryMinutes]",
        "allocation": "Who last reviewed the error-budget allocation for this change? [releaseLimit]"
    }
    order = list(parts)
    selected_question = "containment"
    mode = "Local template"
    if config:
        # Closed vocabulary prevents unsupported claims, contradictory decisions and invented citations.
        facts = {key: summary[key] for key in ("outcome", "failedRequests", "releaseLimit", "exposurePct", "recoveryMinutes")}
        instruction = (
            "Compose an engineering VP's release review. Lead with the most important trade-off, "
            "then choose one question to challenge the assumptions behind that recommendation. "
            "Return a JSON object with exactly two keys. 'order' must list all three clause names "
            "once each: decision, impact, scope. 'question' must be one of: containment (evidence for "
            "exposure), recovery (timing of last drill), allocation (ownership of the failure limit)."
        )
        try:
            body = {"model": config["model"], "response_format": {"type": "json_object"},
                    "messages": [{"role": "system", "content": instruction},
                                 {"role": "user", "content": json.dumps(facts)}]}
            response = request_json(config["endpoint"], config["token"], payload=body)
            plan = json.loads(response["choices"][0]["message"]["content"])
            proposed = plan["order"]
            if (plan.keys() != {"order", "question"} or plan["question"] not in questions
                    or not isinstance(proposed, list) or sorted(proposed) != sorted(parts)):
                raise ValueError("Unsupported draft")
            order = proposed
            selected_question = plan["question"]
            mode = "AI-arranged briefing"
        except CONNECTOR_ERRORS:
            mode = "Local template (AI unavailable or unsupported output)"
    return {"mode": mode, "lines": [parts[key] for key in order] + [questions[selected_question]]}
