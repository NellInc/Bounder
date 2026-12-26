import { resolveAffectedGuardianIDs } from "../runtime/resilience/contracts.js";

export const laboratorySubject = (id) => `${id} · Fleet laboratory`;

export const fleetTourProof = (evidence, source) => {
  const classes = Object.values(evidence.summary.platform_counts ?? {}).filter((count) => count > 0).length;
  const platforms = classes ? ` across ${classes} platform classes` : "";
  return `${source} · ${evidence.summary.devices} Guardians${platforms}. Open a row to inspect its recorded decision.`;
};

// A timeline event supplies no adapter telemetry or policy hash. The scenario's
// expected response belongs in the fault description, separate from this record.
export const renderReplayReceipt = (fields, scenario, laboratory, event) => {
  fields.engine.textContent = "Creed Space Fleet + Bounder Guardian";
  fields.signature.textContent = "Event signature unavailable";
  fields.policy.textContent = laboratory.policy_profile;
  fields.issuer.textContent = "Not recorded in timeline";
  fields.subject.textContent = laboratorySubject(event?.device_id ?? scenario.affected_device);
  fields.sequence.textContent = event ? String(event.policy_sequence) : "Awaiting replay";
  fields.evidence.textContent = scenario.proof;
  fields.evaluated.textContent = event ? `Replay offset +${(event.at_ms / 1000).toFixed(2)} seconds` : "Ready to replay";
  fields.hash.textContent = "Not recorded in timeline";
  fields.reason.textContent = event?.message ?? "Awaiting replay";
  fields.adapter.textContent = "Not recorded in timeline";
};

// Recorded codes break only after an underscore, so a narrow timeline never splits a word.
// The element's text stays exactly the recorded code.
export const appendBreakableCode = (element, value) => {
  String(value).split(/(?<=_)/).forEach((part, index) => {
    if (index) element.append(document.createElement("wbr"));
    element.append(part);
  });
};

export const renderResilienceTimeline = (container, scenario, cursor) => {
  if (!scenario) return;
  const fragment = document.createDocumentFragment();
  scenario.events.forEach((event, index) => {
    const item = document.createElement("li");
    item.className = "resilience-event";
    item.classList.toggle("is-reached", index <= cursor);
    item.classList.toggle("is-current", index === cursor);
    if (index === cursor) item.setAttribute("aria-current", "step");
    item.classList.toggle("is-fault", event.status === "fault");
    item.classList.toggle("is-held", event.status === "held");
    const time = document.createElement("time");
    time.textContent = `${(event.at_ms / 1000).toFixed(2)} s`;
    const label = document.createElement("b");
    label.textContent = event.kind;
    const code = document.createElement("code");
    appendBreakableCode(code, event.code);
    item.title = event.message;
    item.append(time, label, code);
    fragment.append(item);
  });
  container.replaceChildren(fragment);
};

export const renderContinuityProof = (container, fields, scenario, cursor) => {
  container.hidden = !["coherent-snapshot-rollback", "continuity-lease-expiry"].includes(scenario?.id);
  const event = container.hidden ? undefined : scenario.events[cursor];
  container.classList.toggle("is-held", event?.status === "held");
  container.dataset.checkpointState = event?.status ?? "ready";
  fields["checkpoint-status"].textContent = event?.status ?? "Ready";
  fields["checkpoint-code"].textContent = event?.code ?? "None";
  fields["checkpoint-message"].textContent = event?.message ?? "Awaiting replay";
};

// Matching device strings (or a group such as "all guardians") mean something
// only within the exercise that produced the fault.
export const markAffectedGuardians = (fleetNodes, device, displayed, laboratory) => {
  const nodes = [...fleetNodes.querySelectorAll(".fleet-node")];
  const guardianIDs = nodes.map((node) => node.dataset.deviceId);
  const affected = new Set(device && laboratory && displayed === laboratory
    ? resolveAffectedGuardianIDs(device, guardianIDs) : []);
  for (const node of nodes) {
    const isAffected = affected.has(node.dataset.deviceId);
    node.classList.toggle("is-affected", isAffected);
    node.setAttribute("aria-label", `${node.dataset.baseLabel}${isAffected ? "; affected by selected fault" : ""}`);
  }
};
