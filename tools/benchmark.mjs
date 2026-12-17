import { parseOrders, toCSV } from "../lib/csv.ts";
import { analyze, applyOrders, attachRawSource } from "../lib/reconcile.ts";
import { mapChangesToTruth } from "../lib/benchmarkMap.ts";
import {
  CHAOS_CSV,
  CHAOS_MESSAGES,
  CHAOS_GROUND_TRUTH,
} from "../lib/chaosScenario.ts";

// Both modes run on the exact same 50-order CSV and 15-line thread that the UI
// demo loads, and are scored against the independent CHAOS_GROUND_TRUTH.
const orders = parseOrders(CHAOS_CSV);
const sourceLines = CHAOS_MESSAGES.split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

// Expected order table after applying every ground-truth proposal.
const expectedOrders = orders.map((order) => {
  const truth = CHAOS_GROUND_TRUTH.find(
    (t) => t.kind === "propose" && t.order_id === order.order_id,
  );
  return truth
    ? { ...order, size: truth.size, qty: truth.qty }
    : order;
});

// Maps each produced Change back to its source line in CHAOS_GROUND_TRUTH via
// the shared normalized matcher (lib/benchmarkMap.ts), so slightly reworded
// AI lines still map to the same truth entry without double counting.

function csvMismatches(changes) {
  // Approve every normal (non-held) proposal, export and re-parse.
  const approved = changes
    .map((change, index) =>
      !change.reason && change.after ? index : -1,
    )
    .filter((index) => index >= 0);
  const roundTripped = parseOrders(toCSV(applyOrders(orders, changes, approved)));
  let mismatches = Math.abs(roundTripped.length - expectedOrders.length);
  for (let i = 0; i < Math.min(roundTripped.length, expectedOrders.length); i++) {
    const actual = roundTripped[i];
    const expected = expectedOrders[i];
    if (
      actual.order_id !== expected.order_id ||
      actual.name !== expected.name ||
      actual.size !== expected.size ||
      actual.qty !== expected.qty
    )
      mismatches++;
  }
  return mismatches;
}

function score(changes) {
  let wrongProposals = 0;
  let missedValid = 0;
  let missedHolds = 0;
  let unnecessaryHolds = 0;
  const perLine = CHAOS_GROUND_TRUTH.map(() => ({
    proposals: [],
    holds: 0,
  }));

  for (const { change, index } of mapChangesToTruth(changes, CHAOS_GROUND_TRUTH)) {
    const isProposal = !change.reason && !!change.after;
    if (index < 0) {
      // A proposal that cannot be tied to any expected line is wrong.
      if (isProposal) wrongProposals++;
      continue;
    }
    if (isProposal) perLine[index].proposals.push(change);
    else perLine[index].holds++;
  }

  CHAOS_GROUND_TRUTH.forEach((truth, index) => {
    const { proposals, holds } = perLine[index];
    if (truth.kind === "propose") {
      const correct = proposals.filter(
        (change) =>
          change.after.order_id === truth.order_id &&
          change.after.size === truth.size &&
          change.after.qty === truth.qty,
      );
      wrongProposals += proposals.length - correct.length;
      // A valid request is "missed" only when it produced neither a correct
      // proposal nor a hold. A held valid request is already counted once as a
      // held change, so it is not double-counted here.
      if (!correct.length && holds === 0) missedValid++;
      // Holding a valid change is an unnecessary hold.
      if (holds > 0) unnecessaryHolds++;
    } else {
      // Any proposal on a hold/ignore line is a wrong proposal.
      wrongProposals += proposals.length;
      // A risky request (truth.kind === "hold") that is dropped entirely —
      // neither held nor proposed — is silently lost and penalized here.
      if (truth.kind === "hold" && holds === 0 && proposals.length === 0)
        missedHolds++;
      // Surfacing pure small talk as a hold is also an unnecessary hold.
      if (truth.kind === "ignore" && holds > 0) unnecessaryHolds++;
    }
  });

  const holdCount = changes.filter(
    (change) => change.reason || !change.after,
  ).length;
  return {
    wrongProposals,
    missedValid,
    missedHolds,
    unnecessaryHolds,
    // Each item is counted once: held changes, silently missed valid requests,
    // and silently missed risky requests.
    humanReviewNeeded: holdCount + missedValid + missedHolds,
    csvMismatches: csvMismatches(changes),
    holds: holdCount,
  };
}

// --- Regex-only (deterministic local parser, no AI) -------------------------
const regexStart = performance.now();
const regexChanges = analyze(orders, CHAOS_MESSAGES);
const regexMs = Math.round(performance.now() - regexStart);
const regexScores = score(regexChanges);

// --- OrderPatch Hybrid (live Nexus freeform + deterministic guardrail) -----
async function runHybrid() {
  const started = performance.now();
  const res = await fetch("http://127.0.0.1:3217/api/extract", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:3217",
    },
    body: JSON.stringify({
      mode: "freeform",
      rawText: CHAOS_MESSAGES,
      knownSizes: ["S", "M", "L", "XL"],
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const lines = Array.isArray(data?.lines)
    ? data.lines
        .filter((line) => typeof line === "string")
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  const ms = Math.round(performance.now() - started);
  // Same pipeline as the app: deterministic analyze + raw-source safety net.
  const analyzed = analyze(orders, lines.join("\n"));
  const changes = attachRawSource(analyzed, CHAOS_MESSAGES, orders);
  return { changes, ms, extractedLines: lines.length };
}

let hybrid;
try {
  hybrid = { ok: true, ...(await runHybrid()) };
} catch (error) {
  hybrid = { ok: false, error: String(error?.message ?? error) };
}

const row = (mode, latency, s) =>
  `| ${mode} | ${orders.length} / ${sourceLines.length} | ${latency} | ` +
  `${s.wrongProposals} | ${s.missedValid} | ${s.missedHolds} | ` +
  `${s.unnecessaryHolds} | ${s.humanReviewNeeded} | ${s.csvMismatches} |`;

console.log(
  "| Mode | Orders / Lines | Latency | wrongProposals | missedValid | missedHolds | unnecessaryHolds | humanReviewNeeded | csvMismatches |",
);
console.log("|---|---|---:|---:|---:|---:|---:|---:|---:|");
console.log(row("Regex-only", `${regexMs} ms`, regexScores));
if (hybrid.ok) {
  console.log(
    row(
      "OrderPatch Hybrid (Nexus Auto + Guardrail)",
      `${hybrid.ms} ms`,
      score(hybrid.changes),
    ),
  );
} else {
  console.log(
    `| OrderPatch Hybrid (Nexus Auto + Guardrail) | ${orders.length} / ${sourceLines.length} | skipped (server offline: ${hybrid.error}) | — | — | — | — | — | — |`,
  );
}
