// The static app makes no managed requests until the user chooses Connect.
const fields = {
  service: "Service", synthetic: "Synthetic exercise", outcome: "Disposition", owner: "Owner",
  exposurePct: "Exposure (%)", recoveryMinutes: "Recovery (min)", failedRequests: "Failed requests",
  releaseLimit: "Release limit", reason: "Rationale", evaluatedAt: "Evaluated at", recordId: "Record ID"
};

function showSummary(node, summary) {
  node.replaceChildren();
  for (const [key, label] of Object.entries(fields)) {
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = label;
    value.textContent = typeof summary[key] === "number" ? summary[key].toLocaleString("en-US", { maximumFractionDigits: 8 }) : String(summary[key]);
    node.append(term, value);
  }
}

async function request(path, signal, payload, expectedTeam) {
  const headers = { "X-Aegis-Request": "review" };
  const init = { signal, headers, credentials: "same-origin", redirect: "error", cache: "no-store" };
  if (payload !== undefined) {
    init.method = "POST";
    headers["Content-Type"] = "application/json";
    headers["X-Aegis-Expected-Team"] = expectedTeam;
    init.body = JSON.stringify(payload);
  }
  const response = await fetch("/api/team" + path, init);
  if (!response.headers.get("Content-Type")?.includes("application/json") || response.status === 404) {
    throw new Error("Team reviews require a managed Aegis server. Your local workspace is available offline.");
  }
  if (!response.ok) throw new Error((await response.json()).error || "The team request failed.");
  return path === "/export" ? response.blob() : response.json();
}

export function bindManagedReviews(button, getSummary, onImportPreview, onConnectorFailure) {
  const dialog = document.createElement("dialog");
  dialog.id = "teamReviews";
  dialog.setAttribute("aria-labelledby", "teamTitle");
  dialog.innerHTML = `
    <div class="team-line">
      <h2 id="teamTitle">Team reviews</h2>
      <form method="dialog"><button>Close</button></form>
    </div>
    <p>Connect to the managed service on this site to verify team history. Sharing a decision requires a separate action.</p>
    <div class="team-line">
      <button data-connect>Connect</button>
      <button data-export hidden>Export signed history</button>
      <button data-catalog hidden>Preview service catalog</button>
      <button data-metrics hidden>Preview Prometheus</button>
    </div>
    <p role="status" aria-live="polite"></p>
    <section data-publish hidden>
      <h3>Summary to share</h3>
      <p data-empty>Save or select a decision in Release review to share a summary.</p>
      <dl data-preview></dl>
      <button data-save>Share this summary</button>
    </section>
    <section data-history hidden>
      <h3>Team history</h3>
      <p data-identity></p>
      <label>Saved decisions<select data-select></select></label>
      <dl data-summary></dl>
      <p data-disclosure></p>
      <div class="team-line">
        <button data-brief>Draft briefing</button>
        <button data-delete hidden>Delete summary</button>
      </div>
      <div data-draft aria-live="polite"></div>
      <details><summary>Verified ledger head</summary><code data-head></code></details>
    </section>`;
  document.body.append(dialog);
  const el = key => dialog.querySelector("[data-" + key + "]");
  const status = dialog.querySelector('[role="status"]');
  let pending, preview, team;

  function current() {
    const selected = team.records[el("select").value];
    el("draft").replaceChildren();
    el("summary").replaceChildren();
    el("delete").hidden = !selected || team.role !== "admin";
    el("brief").hidden = !selected || team.role === "viewer";
    el("disclosure").hidden = el("brief").hidden || !team.ai;
    el("disclosure").textContent = "AI drafting sends the disposition, exposure, recovery time, failed requests and release limit to your team’s configured provider. The service supplies the facts and citations.";
    if (selected) showSummary(el("summary"), selected);
  }

  function disconnect() {
    team = null;
    for (const key of ["history", "publish", "catalog", "metrics", "export"]) el(key).hidden = true;
    for (const key of ["select", "preview", "summary", "draft", "identity", "head"]) el(key).replaceChildren();
    el("connect").textContent = "Connect";
  }

  async function load(signal, ref = el("select").value) {
    team = await request("", signal);
    const canShare = team.role !== "viewer";
    el("connect").textContent = "Refresh and verify";
    el("history").hidden = el("export").hidden = false;
    el("publish").hidden = !canShare;
    for (const key of ["catalog", "metrics"]) el(key).hidden = !canShare || !team[key] || !onImportPreview;
    el("empty").hidden = !!preview;
    el("save").hidden = !preview;
    if (preview && canShare) {
      showSummary(el("preview"), preview);
      if (preview.outcome === "Approved" && team.role !== "admin") {
        el("save").hidden = true;
        status.textContent = "An administrator must share approved decisions.";
      }
    }
    el("head").textContent = team.head;
    el("identity").textContent = team.team + " · " + team.role + " · " + team.events + " verified events";
    const list = el("select");
    list.replaceChildren();
    const records = Object.entries(team.records).sort((a, b) => Date.parse(b[1].evaluatedAt) - Date.parse(a[1].evaluatedAt));
    for (const [id, record] of records) {
      list.add(new Option(record.service + " · " + record.outcome + " · " + record.recordId, id));
    }
    if (team.records[ref]) list.value = ref;
    if (!records.length) list.add(new Option("No shared decisions", ""));
    current();
  }

  function action(key, work) {
    el(key).addEventListener("click", async () => {
      if (pending) return;
      pending = new AbortController();
      const { signal } = pending;
      const controls = dialog.querySelectorAll("button:not(form button), select");
      controls.forEach(control => control.disabled = true);
      status.textContent = "Working…";
      try {
        const message = await work(signal);
        if (!signal.aborted && status.textContent === "Working…") status.textContent = message ?? "Team history verified.";
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof TypeError ? "Team service unavailable. Check your connection and sign-in." : error.message;
        disconnect();
        status.textContent = message;
        if (key === "metrics") onConnectorFailure?.(message);
      } finally {
        if (!signal.aborted) pending = null;
        controls.forEach(control => control.disabled = false);
      }
    });
  }

  el("select").addEventListener("change", current);
  action("connect", signal => load(signal));
  action("save", async signal => {
    const result = await request("/reviews", signal, preview, team.team);
    await load(signal, result.ref);
    return "Summary shared and verified.";
  });
  action("delete", async signal => {
    if (!confirm("Delete this shared summary? Its signed audit entry will remain.")) return "Deletion cancelled.";
    await request("/remove", signal, { ref: el("select").value }, team.team);
    await load(signal);
    return "Shared summary deleted.";
  });
  action("brief", async signal => {
    const result = await request("/brief", signal, { ref: el("select").value }, team.team);
    el("draft").replaceChildren();
    for (const line of result.lines) {
      const p = document.createElement("p");
      p.textContent = line;
      el("draft").append(p);
    }
    return result.mode;
  });
  action("export", async signal => {
    const blob = await request("/export", signal);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "aegis-team-history.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return "Signed history downloaded.";
  });
  for (const key of ["catalog", "metrics"]) {
    action(key, async signal => {
      const data = await request("/" + key, signal, {}, team.team);
      dialog.close();
      onImportPreview(data);
    });
  }
  button.addEventListener("click", () => {
    const summary = getSummary();
    preview = summary && Object.fromEntries(Object.keys(fields).map(key => [key, summary[key]]));
    dialog.showModal();
  });
  dialog.addEventListener("close", () => {
    pending?.abort();
    pending = preview = null;
    status.textContent = "";
    disconnect();
  });
}
