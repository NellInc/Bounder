import {
  MAX_RECEIPT_BUNDLE_BYTES,
  fetchSimulatorJSON,
  validateReceiptBundle
} from "./simulator-contracts.js";
import { showFleetUnavailable } from "./ui/fleet-view.js";
import { markAffectedGuardians } from "./ui/resilience-view.js";
import { disableKeepingFocus } from "./ui/focus.js";
import { asSentence } from "./ui/text.js";
import {
  initialSelection, loadFleetSource, loadLaboratory, renderFleetSource, renderReplayFrame,
  clearRuleResults, replayFrame, requestedReplay, selectReplayDetails, showFaultStatus, syncSelection
} from "./ui/selection.js";
import { glossAdapterOutput, glossReason, outcomeHeadline, receiptSourceLabel, stageBadge } from "./ui/receipt-copy.js";

// Must stay the first statement of the module body. Static imports evaluate before it, so
// the mark proves every dependency loaded and this view began running; the bootstrap only
// retries this entry when the mark is absent.
document.querySelector(".simulator-stage").dataset.fallbackStarted = "true";

const root = document.querySelector(".simulator-workbench");
const stage = root.querySelector(".simulator-stage");
const phaseElement = root.querySelector(".status-phase");
const statusCode = root.querySelector(".status-code");
const outcomeElement = root.querySelector(".decision-outcome");
const decisionCode = root.querySelector(".decision-code");
const reasonElement = root.querySelector(".decision-reason");
const adapterOutput = root.querySelector(".adapter-output");
const receiptSource = root.querySelector(".receipt-source");
const receiptFields = Object.fromEntries(
  [...root.querySelectorAll("[data-receipt]")].map((element) => [element.dataset.receipt, element])
);
const fleetNodes = root.querySelector("[data-fleet-nodes]");
const resilienceLab = root.querySelector(".resilience-lab");
const resilienceScenarios = root.querySelector("[data-resilience-scenarios]");
const resilienceEvents = root.querySelector("[data-resilience-events]");
const resilienceFields = Object.fromEntries(
  [...root.querySelectorAll("[data-resilience]")].map((element) => [element.dataset.resilience, element])
);
const resilienceScrubber = root.querySelector("[data-resilience-scrubber]");
const resilienceActions = Object.fromEntries(
  [...root.querySelectorAll("[data-resilience-action]")].map((element) => [element.dataset.resilienceAction, element])
);
const continuityProof = root.querySelector("[data-continuity-proof]");
const replayView = {
  root, resilienceScenarios, resilienceScrubber, resilienceFields, resilienceEvents, continuityProof, fleetNodes,
  receiptSource, receiptFields, phaseElement, outcomeElement, statusCode, decisionCode, reasonElement, adapterOutput
};
const faultReplay = root.querySelector("#fault-replay");
const sceneAnnouncer = root.querySelector("[data-scene-announcer]");
const scenarioButtons = [...root.querySelectorAll("[data-scenario]")];
const playButton = root.querySelector("[data-action='play']");
const fleetButton = root.querySelector("[data-action='fleet']");
const tourButton = root.querySelector("[data-action='tour']");
const initialParameters = new URLSearchParams(window.location.search);
const selection = initialSelection(initialParameters);
const requestedResilience = selection.fault;

let bundle;
let receiptsByScenario = new Map();
let selectedScenario = selection.scenario;
// Set once the visitor chooses a scenario or a fault, so late-loading evidence never replaces it.
let userSelectedScenario = false;
let fleetEvidence;
let laboratoryEvidence;
let resilienceMode = false;
let selectedResilience;
let scenarioBeforeResilience;
let resilienceCursor = -1;
let resilienceTimers = [];
let resilienceGeneration = 0;

const syncSelectionURL = () => syncSelection({
  scenario: selectedScenario, fault: resilienceMode && selectedResilience?.id
});

const setRuleState = (failedRule, triggered = true) => {
  for (const item of root.querySelectorAll(".rule-stack li")) {
    const isTarget = failedRule !== "all" && item.dataset.rule === failedRule;
    const failed = triggered && isTarget;
    const monitoring = !triggered && isTarget;
    item.classList.toggle("is-failed", failed);
    item.classList.toggle("is-monitoring", monitoring);
    item.classList.toggle("is-pass", !failed && !monitoring);
    item.classList.remove("is-unavailable");
    item.querySelector("strong").textContent = failed ? "HOLD" : monitoring ? "CHECK" : "CLEAR";
  }
};

const clearResilienceTimers = () => {
  resilienceGeneration += 1;
  for (const timer of resilienceTimers) window.clearTimeout(timer);
  resilienceTimers = [];
  if (resilienceActions.pause) disableKeepingFocus(resilienceActions.pause, resilienceActions.step);
  return resilienceGeneration;
};

// The transport acts on the chosen fault; with none chosen there is nothing for it to run.
const armResilienceTransport = () => {
  for (const control of [resilienceActions.run, resilienceActions.step, resilienceActions.reset, resilienceScrubber]) {
    if (control) control.disabled = !selectedResilience;
  }
};

// As in the 3D view, fault replay is open while a fault is shown, so handing the receipt back to a
// scenario closes it instead of leaving a fault's details beside another decision.
const leaveResilienceMode = () => {
  const faultWasShown = resilienceMode;
  clearResilienceTimers();
  resilienceMode = false;
  selectedResilience = undefined;
  if (fleetNodes) markAffectedGuardians(fleetNodes, "", fleetEvidence, laboratoryEvidence);
  for (const button of resilienceScenarios?.querySelectorAll("button") ?? []) {
    button.setAttribute("aria-pressed", "false");
  }
  armResilienceTransport();
  if (faultWasShown && faultReplay) faultReplay.open = false;
};

const renderReceipt = (scenario, { revealButton = true } = {}) => {
  const receipt = receiptsByScenario.get(scenario);
  if (!receipt) return;
  selectedScenario = scenario;
  for (const button of scenarioButtons) button.setAttribute("aria-pressed", String(button.dataset.scenario === scenario));
  receiptSource.textContent = receiptSourceLabel(receipt, bundle.engine);
  // Same words as the 3D view: a plain stage label, the recorded code once in the receipt.
  phaseElement.textContent = stageBadge(receipt);
  statusCode.textContent = receipt.code;
  statusCode.hidden = true;
  outcomeElement.textContent = outcomeHeadline(receipt.allowed);
  outcomeElement.dataset.outcome = receipt.allowed ? "allowed" : "held";
  decisionCode.textContent = receipt.code;
  decisionCode.hidden = receipt.allowed;
  reasonElement.textContent = asSentence(glossReason(receipt.reason));
  adapterOutput.textContent = glossAdapterOutput(receipt.adapter.output);
  receiptFields.reason.textContent = receipt.reason;
  receiptFields.adapter.textContent = receipt.adapter.output;
  receiptFields.engine.textContent = receipt.decision_source;
  receiptFields.signature.textContent = receipt.signature_verified ? "Recorded as verified by Go engine" : "Recorded verification failed";
  receiptFields.policy.textContent = receipt.policy_id;
  receiptFields.issuer.textContent = receipt.issuer;
  receiptFields.subject.textContent = receipt.subject;
  receiptFields.sequence.textContent = String(receipt.sequence);
  receiptFields.evidence.textContent = `${receipt.evidence.tier} · ${receipt.evidence.auditor} · ${receipt.evidence.age_seconds}s old`;
  // The recorded timestamp, unchanged, marked up as a machine-readable time.
  const evaluatedTime = document.createElement("time");
  evaluatedTime.dateTime = receipt.evaluated_at;
  evaluatedTime.textContent = receipt.evaluated_at;
  receiptFields.evaluated.replaceChildren(evaluatedTime);
  receiptFields.hash.textContent = receipt.policy_hash;
  setRuleState(receipt.allowed ? "all" : receipt.rule, true);
  const group = root.querySelector(`[data-scenario="${scenario}"]`)?.closest("details");
  if (group && revealButton) group.open = true;
};

const applyResilienceEvent = (event) => {
  const frame = replayFrame(selectedResilience, event);
  if (!frame) return;
  resilienceCursor = frame.cursor;
  renderReplayFrame(replayView, frame, fleetEvidence, laboratoryEvidence);
};

const resetResilience = () => {
  clearResilienceTimers();
  applyResilienceEvent();
};

const playResilienceLocally = () => {
  const generation = clearResilienceTimers();
  if (!selectedResilience) return;
  const scenarioID = selectedResilience.id;
  const origin = resilienceCursor >= 0 ? selectedResilience.events[resilienceCursor].at_ms : 0;
  let pending = 0;
  selectedResilience.events.forEach((event, index) => {
    if (index <= resilienceCursor) return;
    pending += 1;
    resilienceTimers.push(window.setTimeout(() => {
      if (generation !== resilienceGeneration || selectedResilience?.id !== scenarioID) return;
      applyResilienceEvent(event);
      if (index === selectedResilience.events.length - 1) {
        // Nothing is pending any more, so hiding the page must not relabel a finished replay.
        resilienceTimers = [];
        disableKeepingFocus(resilienceActions.pause, resilienceActions.run);
      }
    }, Math.max(0, event.at_ms - origin)));
  });
  resilienceActions.pause.disabled = pending === 0;
  resilienceFields.transport.textContent = pending === 0 ? "Evidence recorded" : "Deterministic evidence replay";
};

const selectResilienceScenario = (id) => {
  if (!fleetEvidence?.resilience) return;
  const scenario = fleetEvidence.resilience.scenarios.find((candidate) => candidate.id === id);
  if (!scenario) return;
  if (!resilienceMode) scenarioBeforeResilience = selectedScenario;
  faultReplay.open = true;
  clearResilienceTimers();
  resilienceMode = true;
  selectedResilience = scenario;
  for (const button of scenarioButtons) button.setAttribute("aria-pressed", "false");
  selectReplayDetails(replayView, scenario);
  armResilienceTransport();
  resetResilience();
};

const failClosed = (message) => {
  stage.dataset.receiptsReady = "false";
  stage.dataset.failClosed = "true";
  receiptSource.textContent = "Receipt fixture unavailable";
  phaseElement.textContent = "Evidence unavailable";
  statusCode.textContent = "fixture_unavailable";
  outcomeElement.textContent = "Unavailable";
  delete outcomeElement.dataset.outcome;
  decisionCode.textContent = "fixture_unavailable";
  decisionCode.hidden = false;
  reasonElement.textContent = message;
  for (const field of Object.values(receiptFields)) field.textContent = "Unavailable";
  adapterOutput.textContent = "No command authority";
  for (const button of scenarioButtons) {
    button.disabled = true;
    button.setAttribute("aria-pressed", "false");
  }
  clearRuleResults(root);
};
const failReceiptsClosed = () => failClosed("The recorded interlock receipt bundle could not be loaded or validated. The simulation remains paused.");

root.querySelector("[data-render-quality]").disabled = true;
playButton.disabled = true;
fleetButton.disabled = true;
tourButton.disabled = true;
for (const control of root.querySelectorAll("[data-resilience-action], [data-resilience-scrubber]")) control.disabled = true;
for (const button of scenarioButtons) button.disabled = true;
for (const button of scenarioButtons) {
  button.addEventListener("click", () => {
    userSelectedScenario = true;
    leaveResilienceMode();
    renderReceipt(button.dataset.scenario);
    syncSelectionURL();
  });
}

if (resilienceActions.run) {
  resilienceActions.run.addEventListener("click", () => {
    resetResilience();
    playResilienceLocally();
  });
}
if (resilienceActions.pause) {
  resilienceActions.pause.addEventListener("click", () => {
    clearResilienceTimers();
    resilienceFields.transport.textContent = "Paused";
    // A pause changes no decision, so the decision panel's announcements say nothing about it.
    if (sceneAnnouncer) sceneAnnouncer.textContent = "Fault replay paused.";
  });
}
if (resilienceActions.step) {
  resilienceActions.step.addEventListener("click", () => {
    if (!selectedResilience) return;
    clearResilienceTimers();
    const next = Math.min(resilienceCursor + 1, selectedResilience.events.length - 1);
    applyResilienceEvent(selectedResilience.events[next]);
  });
}
if (resilienceActions.reset) resilienceActions.reset.addEventListener("click", resetResilience);
if (resilienceScrubber) {
  resilienceScrubber.addEventListener("input", () => {
    if (!selectedResilience) return;
    clearResilienceTimers();
    const time = Number(resilienceScrubber.value);
    const index = selectedResilience.events.findLastIndex((event) => event.at_ms <= time);
    if (index >= 0) applyResilienceEvent(selectedResilience.events[index]);
    else resetResilience();
  });
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && selectedResilience && resilienceTimers.length > 0) {
    clearResilienceTimers();
    resilienceFields.transport.textContent = "Paused while this page is hidden";
  }
});

try {
  bundle = await fetchSimulatorJSON("./data/bounder-receipts.v1.json", {
    maxBytes: MAX_RECEIPT_BUNDLE_BYTES,
    label: "receipt bundle"
  });
  receiptsByScenario = validateReceiptBundle(bundle);
  if (requestedResilience) showFaultStatus(root, selection);
  else renderReceipt(selection.scenario);
  for (const button of scenarioButtons) button.disabled = false;
  stage.dataset.receiptsReady = "true";
  delete stage.dataset.failClosed;
} catch (error) {
  // The raw error ("Failed to fetch", a validator path) is diagnostic, not a decision reason;
  // it goes to the console and the visitor reads the same sentence as the 3D view.
  console.error(error);
  failReceiptsClosed();
}

// Fleet evidence and deterministic fault replay are plain DOM, so this view renders both
// without WebGL. They remain independent of receipts: a Fleet failure resolves those panels
// to an explicit unavailable state and never touches the receipt controls.
const loadFleetEvidence = async () => {
  try {
    laboratoryEvidence = await loadLaboratory();
  } catch (error) {
    console.warn("Bounder resilience timelines unavailable in the accessible evidence view", error);
    if (requestedResilience && !userSelectedScenario && receiptsByScenario.size) {
      showFaultStatus(root, selection, true);
    }
  }

  const prepared = await loadFleetSource(laboratoryEvidence, async (options) => {
    const { loadPilotEvidence } = await import("./staging-feed.js");
    return loadPilotEvidence(options);
  });
  if (!prepared) {
    showFleetUnavailable(root, "Fleet evidence unavailable · the recorded receipts remain available");
    return;
  }
  fleetEvidence = prepared.evidence;
  renderFleetSource(root, prepared);

  if (!fleetEvidence?.resilience || !resilienceLab || !resilienceScenarios) return;
  const fragment = document.createDocumentFragment();
  for (const scenario of fleetEvidence.resilience.scenarios) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "resilience-scenario";
    button.dataset.resilienceScenario = scenario.id;
    button.setAttribute("aria-pressed", "false");
    button.textContent = scenario.name;
    button.addEventListener("click", () => {
      userSelectedScenario = true;
      selectResilienceScenario(scenario.id);
      syncSelectionURL();
    });
    fragment.append(button);
  }
  resilienceScenarios.replaceChildren(fragment);
  resilienceLab.hidden = false;

  faultReplay?.addEventListener("toggle", (event) => {
    if (!fleetEvidence?.resilience) return;
    if (event.target.open && !resilienceMode) {
      selectResilienceScenario(selectedResilience?.id ?? fleetEvidence.resilience.scenarios[0].id);
      syncSelectionURL();
    } else if (!event.target.open && resilienceMode) {
      leaveResilienceMode();
      // Without receipts the panel returns to its fail-closed state, never the fault's last words.
      if (receiptsByScenario.size > 0) renderReceipt(scenarioBeforeResilience ?? "safe");
      else failReceiptsClosed();
      syncSelectionURL();
    }
  });

  const replay = requestedReplay(selection, fleetEvidence, userSelectedScenario, faultReplay?.open);
  if (replay) selectResilienceScenario(replay);
};
loadFleetEvidence();
