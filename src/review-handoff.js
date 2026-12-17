import { previewImport } from "./release-model.js";
import { now } from "./review-view.js";

const channel = "aegis-review-1";
const deadline = 12000;

// Ephemeral, one-way transfer. No release input is placed in a URL or persisted.
export function openWorkingReview(scenario, fallback) {
  const destination = new URL("./review.html#handoff", location.href);
  const tab = window.open(destination.href, "_blank");
  if (!tab) return fallback("Allow a new tab to open this review, or transfer it as JSON.");
  let sent = false;
  function finish(reason) {
    clearTimeout(timer);
    window.removeEventListener("message", listener);
    if (reason) fallback(reason);
  }
  function listener(event) {
    if (event.source !== tab || event.origin !== location.origin || event.data?.channel !== channel) return;
    const { type } = event.data;
    if (type === "ready" && !sent) {
      try {
        if (tab.location.href !== destination.href) return;
        sent = true;
        tab.postMessage({ channel, type: "review", scenario }, destination.origin);
      } catch {
        finish("The review tab changed before transfer.");
      }
    } else if (sent && type === "received") finish();
    else if (sent && type === "failed") finish("The release could not be opened. Check the selected inputs.");
  }
  const timer = setTimeout(() => finish("The review tab did not confirm receipt."), deadline);
  window.addEventListener("message", listener);
}

export function receiveWorkingReview(apply, report) {
  if (location.hash !== "#handoff") return;
  const sender = window.opener;
  const fail = "The working copy did not arrive. Showing the synthetic demo. Open the release again from Command center.";
  function finish(message) {
    clearTimeout(timer);
    window.removeEventListener("message", listener);
    history.replaceState(null, "", "#review");
    window.opener = null;
    report(message);
  }
  function listener(event) {
    if (!sender || event.source !== sender || event.origin !== location.origin ||
        event.data?.channel !== channel || event.data.type !== "review") return;
    let received = false;
    try {
      const preview = previewImport(event.data.scenario, now());
      if (preview.scenario && !document.querySelector("dialog[open]") && location.hash === "#handoff") {
        apply(preview.scenario);
        received = true;
      }
    } finally {
      sender.postMessage({ channel, type: received ? "received" : "failed" }, location.origin);
      finish(received ? "Working copy from Command center. Changes made here stay separate from the portfolio." : fail);
    }
  }
  const timer = setTimeout(() => finish(fail), deadline);
  if (!sender) return finish(fail);
  window.addEventListener("message", listener);
  sender.postMessage({ channel, type: "ready" }, location.origin);
}
