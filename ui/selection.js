import { validateFleetEvidence } from "../runtime/fleet/contracts.js";
import { MAX_FLEET_EVIDENCE_BYTES, fetchSimulatorJSON } from "../runtime/transport/simulator-json.js";
import { renderFleetRows, renderFleetSummary } from "./fleet-view.js";
import { laboratorySubject, markAffectedGuardians, renderContinuityProof, renderReplayReceipt, renderResilienceTimeline } from "./resilience-view.js";
import { asSentence } from "./text.js";
import { SIMULATOR_SCENARIOS } from "../runtime/receipts/contracts.js";
import { RESILIENCE_CONTRACTS } from "../runtime/resilience/contracts.js";

// Keep the requested fault distinct from the ordinary scenario to return to on close.
export function initialSelection(parameters) {
  const scenario = parameters.get("scenario");
  const fault = parameters.get("resilience");
  return {
    scenario: SIMULATOR_SCENARIOS.includes(scenario) ? scenario : "safe",
    fault,
    explicitScenario: SIMULATOR_SCENARIOS.includes(scenario),
    knownFault: Boolean(fault && Object.hasOwn(RESILIENCE_CONTRACTS, fault)),
  };
}

export function showFaultStatus(root, selection, unavailable = false) {
  const missing = unavailable || !selection.knownFault;
  const state = missing ? "Unavailable" : "Pending";
  const code = missing ? "fault_unavailable" : "fault_pending";
  const name = selection.knownFault ? selection.fault.replaceAll("-", " ") : "this unknown fault";
  const write = (selector, text) => { root.querySelector(selector).textContent = text; };
  write(".receipt-source", `Fleet laboratory · ${name}`);
  write(".status-phase", missing ? "Fault replay unavailable" : "Loading fault evidence");
  write(".status-code", code);
  write(".decision-outcome", state);
  delete root.querySelector(".decision-outcome").dataset.outcome;
  write(".decision-code", code);
  root.querySelector(".decision-code").hidden = false;
  write(".decision-reason", missing
    ? `No replay is available for ${name}. Choose a recorded scenario or reload the page.`
    : `Waiting for the recorded ${name} timeline.`);
  write(".adapter-output", "No recorded response");
  for (const field of root.querySelectorAll("[data-receipt]")) field.textContent = state;
  clearRuleResults(root, state.toUpperCase());
  root.querySelector("[data-action='play']").disabled = true;
}

// The fault timeline has no individual rule results. A replay must never inherit
// green passes from the ordinary receipt used to position the scene.
export function clearRuleResults(root, label = "UNAVAILABLE") {
  for (const item of root.querySelectorAll(".rule-stack li")) {
    item.classList.remove("is-failed", "is-monitoring", "is-pass");
    item.classList.add("is-unavailable");
    item.querySelector("strong").textContent = label;
  }
}

// A later Fleet response may satisfy a link, never replace a visitor's own choice.
export function requestedReplay(selection, evidence, userSelected, open) {
  const scenarios = evidence?.resilience?.scenarios;
  if (userSelected || !scenarios?.length) return;
  if (selection.fault) return scenarios.find(({ id }) => id === selection.fault)?.id;
  if (open && !selection.explicitScenario) return scenarios[0].id;
}

export function syncSelection({ scenario, fault, fleet = false }, { location, history } = window) {
  const parameters = new URLSearchParams(location.search);
  if (parameters.get("embed") === "1") return;
  for (const key of ["tour", "step", "scenario", "resilience", "fleet"]) parameters.delete(key);
  if (fault) parameters.set("resilience", fault);
  else parameters.set("scenario", scenario);
  if (fleet) parameters.set("fleet", "1");
  history.replaceState(null, "", `${location.pathname}?${parameters}${location.hash}`);
}

export async function loadLaboratory() {
  const fixture = await fetchSimulatorJSON("./data/bounder-fleet-evidence.v1.json", {
    maxBytes: MAX_FLEET_EVIDENCE_BYTES,
    label: "Fleet evidence"
  });
  return validateFleetEvidence(fixture);
}

// The lab owns the timelines even when the pilot supplies the Fleet rows.
// Preserve object identity on fallback so only the lab rows receive fault marks.
export function prepareFleetSource(laboratory, pilot) {
  if (pilot) {
    const evidence = laboratory ? { ...pilot.evidence, resilience: laboratory.resilience } : pilot.evidence;
    return { evidence, source: pilot.source, sourceLabel: pilot.sourceLabel, warning: pilot.warning };
  }
  if (laboratory) return {
    evidence: laboratory, source: "fallback", sourceLabel: "Recorded Fleet laboratory",
    warning: "100-Guardian pilot unavailable"
  };
}

export async function loadFleetSource(laboratory, loadPilot) {
  let pilot;
  try {
    pilot = await loadPilot({
      configuredURL: document.querySelector('meta[name="bounder-staging-feed"]')?.content ?? "",
      configuredIntegrity: document.querySelector('meta[name="bounder-staging-feed-integrity"]')?.content ?? ""
    });
  } catch (error) {
    console.warn("Bounder staging pilot evidence unavailable", error);
  }
  return prepareFleetSource(laboratory, pilot);
}

export function renderFleetSource(root, { evidence, source, sourceLabel, warning }) {
  const label = root.querySelector("[data-fleet-source]");
  const stage = root.querySelector(".simulator-stage");
  renderFleetSummary(root, evidence);
  renderFleetRows(root.querySelector("[data-fleet-nodes]"), evidence);
  label.textContent = warning ? `${sourceLabel} · ${warning}` : sourceLabel;
  label.dataset.source = source;
  stage.dataset.fleetEvidenceVersion = evidence.version;
  stage.dataset.fleetGuardians = String(evidence.summary.devices);
  stage.dataset.fleetReady = "true";
}

export function selectReplayDetails(view, scenario) {
  clearRuleResults(view.root, "NOT RECORDED");
  const { resilienceScenarios, resilienceFields, resilienceScrubber } = view;
  for (const button of resilienceScenarios.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.resilienceScenario === scenario.id));
  }
  resilienceFields.name.textContent = scenario.name;
  resilienceFields.fault.textContent = scenario.fault;
  resilienceFields.device.textContent = laboratorySubject(scenario.affected_device);
  resilienceFields.expected.textContent = scenario.expected_code;
  resilienceFields.response.textContent = scenario.safe_response;
  resilienceFields.proof.textContent = scenario.proof;
  resilienceScrubber.max = String(scenario.events.at(-1).at_ms);
}

const replayLabels = {
  ready: ["Fault laboratory ready", "Ready"],
  baseline: ["Policy active", "Monitoring"],
  fault: ["Fault injected", "Verifying"],
  decision: ["Bounder held", "Held safely"],
  audit: ["Receipt recorded", "Audit recorded"]
};

// Only an explicit reset (no event) goes back to ready. Recompute the hold on
// every seek, including rewinding from the audit to an earlier fault.
export function replayFrame(scenario, requested) {
  if (!scenario) return;
  const cursor = requested ? scenario.events.findIndex(({ at_ms, code }) => at_ms === requested.at_ms && code === requested.code) : -1;
  if (requested && cursor < 0) return;
  const event = scenario.events[cursor];
  const decision = scenario.events.findIndex(({ kind }) => kind === "decision");
  const held = decision >= 0 && cursor >= decision;
  const [phase, outcome] = replayLabels[event?.kind ?? "ready"];
  return { scenario, cursor, event, held, phase, outcome };
}

export function renderReplayFrame(view, frame, displayed, laboratory) {
  const { cursor, event, scenario, held, phase, outcome } = frame;
  const { resilienceScrubber, resilienceFields, resilienceEvents, continuityProof, fleetNodes,
    receiptSource, receiptFields, phaseElement, outcomeElement, statusCode, decisionCode, reasonElement, adapterOutput } = view;
  const time = event?.at_ms ?? 0;
  const seconds = (time / 1000).toFixed(2);
  resilienceScrubber.value = String(time);
  resilienceScrubber.setAttribute("aria-valuetext", `${seconds} seconds, ${event?.kind ?? "ready"}`);
  resilienceFields.time.textContent = `${seconds} s`;
  const transport = resilienceFields.transport;
  transport.textContent = !event ? "Ready" : event.kind === "audit" ? "Evidence recorded" : asSentence(event.message);
  if (event) transport.dataset.status = event.status;
  else delete transport.dataset.status;
  renderResilienceTimeline(resilienceEvents, scenario, cursor);
  renderContinuityProof(continuityProof, resilienceFields, scenario, cursor);
  markAffectedGuardians(fleetNodes, event ? event.device_id || scenario.affected_device : "", displayed, laboratory);
  receiptSource.textContent = "Fleet resilience evidence";
  renderReplayReceipt(receiptFields, scenario, laboratory, event);
  phaseElement.textContent = phase;
  outcomeElement.textContent = outcome;
  if (held) outcomeElement.dataset.outcome = "held";
  else delete outcomeElement.dataset.outcome;
  adapterOutput.textContent = receiptFields.adapter.textContent;
  statusCode.textContent = event?.code ?? "ready";
  decisionCode.textContent = statusCode.textContent;
  decisionCode.hidden = !event;
  reasonElement.textContent = event ? asSentence(event.message) : scenario.fault;
}
