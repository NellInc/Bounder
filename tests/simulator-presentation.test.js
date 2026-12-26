import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { glossAdapterOutput, glossReason, glossScenario, outcomeHeadline, reasonLabel, receiptSourceLabel, stageBadge } from "../ui/receipt-copy.js";
import { initialSelection, prepareFleetSource, replayFrame, requestedReplay, showFaultStatus, syncSelection } from "../ui/selection.js";
import { asSentence } from "../ui/text.js";

const bundle = JSON.parse(await readFile(new URL("../data/bounder-receipts.v1.json", import.meta.url), "utf8"));
const receipts = Object.values(bundle.receipts);

test("the stage badge names every recorded outcome in plain words, never the raw code", () => {
  for (const receipt of receipts) {
    const badge = stageBadge(receipt);
    assert.match(badge, receipt.allowed ? /^Allowed · / : /^Held · /, receipt.code);
    assert.doesNotMatch(badge, /_/, `${receipt.code} badge must not show a snake_case code`);
    assert.ok(!badge.includes(receipt.code), receipt.code);
  }
  assert.equal(stageBadge({ allowed: false, code: "unknown_future_code" }), "Held");
  assert.equal(stageBadge({ allowed: true, code: "unknown_future_code" }), "Allowed");
  assert.equal(stageBadge(undefined), "Held");
});

test("the headline uses the same vocabulary as the recorded outcome", () => {
  assert.equal(outcomeHeadline(true), "Request allowed");
  assert.equal(outcomeHeadline(false), "Request held");
});

test("adapter and reason glosses read in British English and leave unknown text untouched", () => {
  for (const receipt of receipts) {
    const adapter = glossAdapterOutput(receipt.adapter.output);
    const reason = glossReason(receipt.reason);
    for (const value of [adapter, reason]) {
      assert.doesNotMatch(value, /authoriz/i, `${receipt.code}: ${value}`);
      assert.doesNotMatch(value, /fixture generation|vehicle channel/, `${receipt.code}: ${value}`);
    }
  }
  // Matching is exact, so a changed producer string is shown as recorded rather than glossed.
  assert.equal(glossAdapterOutput("Await authorized window soon"), "Await authorized window soon");
  assert.equal(glossReason("  policy is not active  "), "the policy is not active: its operating window is closed");
  assert.equal(glossReason(undefined), "");
});

test("visible decision text for the identity, consequence and team-separation holds uses restraint wording", () => {
  for (const code of ["positive_identification_required", "proportionality_unconfirmed", "friendly_force_proximity"]) {
    const receipt = receipts.find((candidate) => candidate.code === code);
    assert.ok(receipt, code);
    // What the stage, decision panel and text view show; the raw strings stay in the evidence rows.
    for (const visible of [stageBadge(receipt), asSentence(glossReason(receipt.reason)), glossAdapterOutput(receipt.adapter.output)]) {
      assert.doesNotMatch(visible, /positive identification|proportionality|friendly/i, `${code}: ${visible}`);
    }
    assert.match(receipt.reason, /positive identification|proportionality|friendly/i, `${code}: the producer bytes are unchanged`);
  }
  assert.equal(glossReason("friendly-force distance is below the signed minimum separation"), "one of the operator’s own teams is closer than the signed minimum separation");
  assert.equal(glossAdapterOutput("Hold pending positive identification"), "Hold until identity is confirmed");
  assert.equal(glossAdapterOutput("Hold pending a satisfied proportionality condition"), "Hold until the consequence check is satisfied");
});

test("reason labels are shared with the Fleet rows and fall back to the recorded code", () => {
  assert.equal(reasonLabel("friendly_force_proximity"), "Own team too close");
  assert.equal(reasonLabel("inside_exclusion_zone"), "Inside an exclusion zone");
  assert.equal(reasonLabel("policy_expired"), "Policy expired");
  assert.equal(reasonLabel("unknown_future_code"), "unknown_future_code");
  assert.equal(glossScenario("positive identification"), "identity check");
  assert.equal(glossScenario("civilian protection"), "civilian protection");
});

test("the allowed receipt gloss stays truthful about authorisation and sending", () => {
  const allowed = receipts.find((receipt) => receipt.allowed);
  assert.equal(allowed.adapter.command_authorized, true);
  assert.equal(allowed.adapter.command_sent, false);
  assert.match(glossAdapterOutput(allowed.adapter.output), /^Loiter authorised\. No command was sent/);
});

test("a receipt names whoever recorded it, so a lost link is never shown as the engine's own decision", () => {
  const byEngine = receipts.filter((receipt) => receipt.decision_source === bundle.engine);
  const byAdapter = receipts.filter((receipt) => receipt.decision_source !== bundle.engine);
  assert.deepEqual(byAdapter.map(({ code }) => code), ["transport_unavailable"]);
  for (const receipt of byEngine) {
    assert.equal(receiptSourceLabel(receipt, bundle.engine), "Recorded interlock receipt (Go engine)", receipt.code);
  }
  assert.equal(receiptSourceLabel(byAdapter[0], bundle.engine), "Recorded adapter receipt after Go engine verification");
});

test("source guard: the touch-scroll restore relies on a private field the pinned OrbitControls still has", async () => {
  const [vendor, controller] = await Promise.all([
    readFile(new URL("../vendor/three/OrbitControls.js", import.meta.url), "utf8"),
    readFile(new URL("../simulator/controller.js", import.meta.url), "utf8")
  ]);
  // Damping replays _sphericalDelta after pointercancel; the controller clears it to undo the tilt.
  assert.match(vendor, /this\._sphericalDelta = new Spherical\(\);/);
  assert.match(vendor, /this\.domElement\.addEventListener\( 'pointercancel', this\._onPointerUp \);/);
  assert.match(controller, /controls\._sphericalDelta\?\.set\(0, 0, 0\);/);
  assert.match(controller, /canvas\.addEventListener\("pointercancel", handleTouchPointerCancel\);/);
  assert.match(controller, /canvas\.removeEventListener\("pointercancel", handleTouchPointerCancel\);/);
});

test("source guard: starting quality comes from the page and the renderer's own context, applied through Detail", async () => {
  const controller = await readFile(new URL("../simulator/controller.js", import.meta.url), "utf8");
  // No second probe context: on a software rasteriser it costs as much as the renderer itself.
  assert.doesNotMatch(controller, /failIfMajorPerformanceCaveat:/);
  assert.equal((controller.match(/getContext\(/g) ?? []).length, 1);
  assert.match(controller, /softwareRenderer\(renderer\.getContext\(\)\)/);
  assert.match(controller, /UNMASKED_RENDERER_WEBGL/);
  assert.match(controller, /qualityControl\.dispatchEvent\(new Event\('change'\)\);/);
  // Low power really drops shadows: the lights state changes and every material recompiles.
  assert.match(controller, /sun\.castShadow = !low;/);
  assert.match(controller, /material\.needsUpdate = true;/);
});

test("requested faults keep neutral decisions until their own evidence arrives", () => {
  const nodes = new Map();
  const root = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { dataset: {} });
      return nodes.get(selector);
    },
    querySelectorAll: () => []
  };
  const selection = initialSelection(new URLSearchParams("scenario=weather&resilience=continuity-lease-expiry"));
  assert.equal(selection.scenario, "weather");
  assert.equal(selection.knownFault, true);
  showFaultStatus(root, selection);
  assert.equal(nodes.get(".decision-code").textContent, "fault_pending");
  assert.equal(nodes.get(".decision-outcome").textContent, "Pending");
  assert.match(nodes.get(".receipt-source").textContent, /continuity lease expiry/);
  showFaultStatus(root, selection, true);
  assert.equal(nodes.get(".decision-code").textContent, "fault_unavailable");
  assert.equal(nodes.get(".decision-outcome").textContent, "Unavailable");
  assert.equal(nodes.get("[data-action='play']").disabled, true);
  const invalid = initialSelection(new URLSearchParams("resilience=unknown"));
  showFaultStatus(root, invalid);
  assert.equal(nodes.get(".decision-code").textContent, "fault_unavailable");
});

const laboratory = JSON.parse(await readFile(new URL("../data/bounder-fleet-evidence.v1.json", import.meta.url), "utf8"));

test("late evidence respects user selection and never substitutes a different fault for a shared link", () => {
  const intent = (query) => initialSelection(new URLSearchParams(query));
  const linked = intent("scenario=weather&resilience=continuity-lease-expiry");
  assert.equal(requestedReplay(linked, undefined, false, true), undefined);
  assert.equal(requestedReplay(linked, laboratory, false, false), "continuity-lease-expiry");
  assert.equal(requestedReplay(linked, laboratory, true, true), undefined);
  assert.equal(requestedReplay(intent("resilience=missing"), laboratory, false, true), undefined);
  assert.equal(requestedReplay(intent("scenario=weather"), laboratory, false, true), undefined);
  assert.equal(requestedReplay(intent(""), laboratory, false, true), laboratory.resilience.scenarios[0].id);
});

test("manual selection leaves the tour, preserves presentation and hash, and never rewrites embeds", () => {
  const location = new URL("https://site.test/simulator.html?view=text&tour=1&step=rollback-proof&fleet=1&resilience=audit-outage#scenario-lab");
  const writes = [];
  const history = { replaceState: (_state, _title, url) => writes.push(url) };
  syncSelection({ scenario: "weather" }, { location, history });
  syncSelection({ scenario: "safe", fault: "network-partition", fleet: true }, { location, history });
  location.searchParams.set("embed", "1");
  syncSelection({ scenario: "safe" }, { location, history });
  assert.deepEqual(writes, [
    "/simulator.html?view=text&scenario=weather#scenario-lab",
    "/simulator.html?view=text&resilience=network-partition&fleet=1#scenario-lab"
  ]);
});

test("Fleet source retains lab ownership of timelines and never marks the pilot as the lab", () => {
  const pilot = { evidence: { devices: [], summary: { devices: 100 } }, source: "recorded", sourceLabel: "Recorded software pilot", warning: "Offline" };
  const combined = prepareFleetSource(laboratory, pilot);
  assert.equal(combined.evidence.devices, pilot.evidence.devices);
  assert.equal(combined.evidence.resilience, laboratory.resilience);
  assert.equal(combined.sourceLabel, pilot.sourceLabel);
  assert.equal(combined.warning, pilot.warning);
  assert.equal(prepareFleetSource(undefined, pilot).evidence, pilot.evidence);
  assert.equal(prepareFleetSource(laboratory).evidence, laboratory);
  assert.equal(prepareFleetSource(laboratory).source, "fallback");
  assert.equal(prepareFleetSource(), undefined);
});

test("replay frames use the recorded event and preserve the hold only from the decision onward", () => {
  for (const scenario of laboratory.resilience.scenarios) {
    for (const [cursor, held, outcome] of [
      [-1, false, "Ready"], [0, false, "Monitoring"], [1, false, "Verifying"],
      [2, true, "Held safely"], [3, true, "Audit recorded"], [1, false, "Verifying"], [-1, false, "Ready"]
    ]) {
      const event = scenario.events[cursor];
      const frame = replayFrame(scenario, event && { at_ms: event.at_ms, code: event.code });
      assert.equal(frame.cursor, cursor, scenario.id);
      assert.equal(frame.event, event);
      assert.equal(frame.held, held);
      assert.equal(frame.outcome, outcome);
    }
    assert.equal(replayFrame(scenario, { at_ms: 0, code: "missing" }), undefined);
  }
});

test("a laboratory replay cannot inherit individual rule passes from its display route", async () => {
  const { selectReplayDetails } = await import("../ui/selection.js");
  const classes = new Set(["is-pass", "is-failed", "is-monitoring"]);
  const label = { textContent: "CLEAR" };
  const row = {
    classList: { add: (key) => classes.add(key), remove: (...keys) => keys.forEach((key) => classes.delete(key)) },
    querySelector: () => label
  };
  const view = {
    root: { querySelectorAll: () => [row] },
    resilienceScenarios: { querySelectorAll: () => [] },
    resilienceFields: Object.fromEntries(["name", "fault", "device", "expected", "response", "proof"].map((key) => [key, {}])),
    resilienceScrubber: {}
  };
  selectReplayDetails(view, laboratory.resilience.scenarios[0]);
  assert.deepEqual([...classes], ["is-unavailable"]);
  assert.equal(label.textContent, "NOT RECORDED");
});
