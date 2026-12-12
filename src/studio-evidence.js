/** UTC calendar dates are inclusive, so a review expires at the end of its last valid day. */
function calendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const limits = {
  mission: 48, claim: 160, scope: 48, source: 200, owner: 80, reviewer: 80, reason: 280
};

/** Only well-formed records are usable. An incomplete latest review blocks an earlier approval. */
export function normalizeReview(raw) {
  if (!raw || typeof raw !== "object") return null;
  const entry = {};
  for (const [property, limit] of Object.entries(limits)) {
    const value = raw[property];
    if (typeof value !== "string" || !value.trim() || value.length > limit) return null;
    entry[property] = value.trim();
  }
  if (!calendarDate(raw.observedOn) || !calendarDate(raw.expiresOn) || raw.observedOn > raw.expiresOn ||
      !["Accepted", "Conflict", "Rejected"].includes(raw.disposition) ||
      typeof raw.reviewedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(raw.reviewedAt) ||
      !calendarDate(raw.reviewedAt.slice(0, 10)) || !Number.isFinite(Date.parse(raw.reviewedAt))) return null;
  const reviewedAt = new Date(raw.reviewedAt).toISOString();
  if (raw.observedOn > reviewedAt.slice(0, 10)) return null;
  return { ...entry, observedOn: raw.observedOn, expiresOn: raw.expiresOn, disposition: raw.disposition, reviewedAt };
}

export function normalizeEvidenceLog(log, missions) {
  if (!Array.isArray(log) || !missions) return [];
  const reviews = [];
  for (const raw of log) {
    if (typeof raw?.mission !== "string" || !Object.hasOwn(missions, raw.mission) ||
        !missions[raw.mission].evidence.includes(raw.claim)) continue;
    reviews.push(normalizeReview(raw) ?? { mission: raw.mission, claim: raw.claim, disposition: "Invalid" });
  }
  return reviews;
}

function reviewStatus(review, code, day) {
  if (!review) return "Missing";
  if (!normalizeReview(review) || !calendarDate(day)) return "Invalid";
  if (review.scope !== code) return "Wrong scope";
  if (review.reviewedAt.slice(0, 10) > day) return "Future";
  if (review.disposition !== "Accepted") return review.disposition;
  return review.expiresOn < day ? "Expired" : "Current";
}

/** Every claim has an independent history. Later reviews supersede earlier ones in append order. */
export function evidenceLedger(state, mission) {
  return mission.evidence.map(claim => {
    const history = (Array.isArray(state.evidenceLog) ? state.evidenceLog : []).filter(row => row?.mission === state.mission && row.claim === claim);
    const review = history.at(-1);
    return { claim, status: reviewStatus(review, mission.code, state.evaluatedOn), history };
  });
}
