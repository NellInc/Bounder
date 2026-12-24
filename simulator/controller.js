import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { BUILDING_SPECS, PROTECTION_BOUNDARIES, ROUTE_STOPS, WORLD_BOUNDS } from "../simulator-world.js";
import { createTownScene } from "./scene.js";
import { renderFleetRows } from "../ui/fleet-view.js";
import {
  markAffectedGuardians as markAffectedGuardianRows,
  renderContinuityProof as renderContinuityProofCard,
  renderResilienceTimeline as renderResilienceTimelineList
} from "../ui/resilience-view.js";
import { disableKeepingFocus, focusWithoutScroll } from "../ui/focus.js";
import { asSentence } from "../ui/text.js";
import { glossAdapterOutput, glossReason, outcomeHeadline, receiptSourceLabel, stageBadge } from "../ui/receipt-copy.js";
import { loadPilotEvidence } from "../staging-feed.js";
import { SIMULATOR_SCENARIOS, validateReceiptBundle } from "../runtime/receipts/contracts.js";
import {
  FLEET_AUDIT_AUTHENTICATION,
  resolveFleetGuardianAliases,
  validateFleetEvidence
} from "../runtime/fleet/contracts.js";
import {
  MAX_RESILIENCE_EVENT_CHARACTERS,
  RESILIENCE_CONTRACTS,
  createResilienceStreamSequence,
  resolveResilienceStreamURL
} from "../runtime/resilience/contracts.js";
import {
  MAX_FLEET_EVIDENCE_BYTES,
  MAX_RECEIPT_BUNDLE_BYTES,
  fetchSimulatorJSON,
  parseSimulatorJSON
} from "../runtime/transport/simulator-json.js";

const root = document.querySelector(".simulator-workbench");
const stage = root.querySelector(".simulator-stage");
const canvas = stage.querySelector("canvas");
const phaseElement = root.querySelector(".status-phase");
const statusCode = root.querySelector(".status-code");
const outcomeElement = root.querySelector(".decision-outcome");
const decisionCode = root.querySelector(".decision-code");
const reasonElement = root.querySelector(".decision-reason");
const adapterOutput = root.querySelector(".adapter-output");
const receiptSource = root.querySelector(".receipt-source");
const receiptFields = Object.fromEntries([...root.querySelectorAll("[data-receipt]")].map((element) => [element.dataset.receipt, element]));
const fleetFields = Object.fromEntries([...root.querySelectorAll("[data-fleet]")].map((element) => [element.dataset.fleet, element]));
const fleetNodes = root.querySelector("[data-fleet-nodes]");
const fleetSource = root.querySelector("[data-fleet-source]");
const playButton = root.querySelector("[data-action='play']");
const fleetButton = root.querySelector("[data-action='fleet']");
const tourButton = root.querySelector("[data-action='tour']");
const operatorTour = root.querySelector("[data-operator-tour]");
const receiptSummary = root.querySelector(".receipt-details summary");
const tourFields = Object.fromEntries([...root.querySelectorAll("[data-tour]")].map((element) => [element.dataset.tour, element]));
const tourActions = Object.fromEntries([...root.querySelectorAll("[data-tour-action]")].map((element) => [element.dataset.tourAction, element]));
const resilienceLab = root.querySelector(".resilience-lab");
const resilienceScenarios = root.querySelector("[data-resilience-scenarios]");
const resilienceEvents = root.querySelector("[data-resilience-events]");
const resilienceFields = Object.fromEntries([...root.querySelectorAll("[data-resilience]")].map((element) => [element.dataset.resilience, element]));
const resilienceScrubber = root.querySelector("[data-resilience-scrubber]");
const resilienceActions = Object.fromEntries([...root.querySelectorAll("[data-resilience-action]")].map((element) => [element.dataset.resilienceAction, element]));
const continuityProof = root.querySelector("[data-continuity-proof]");
const sceneAnnouncer = root.querySelector("[data-scene-announcer]");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const initialParameters = new URLSearchParams(window.location.search);

const RESILIENCE_RECEIPT_ENGINE = "Creed Space Fleet + Bounder Guardian";

// The stage badge speaks in plain words; recorded codes are shown once, in the receipt panel.
// The badge's code element keeps the current code for tooling but is not displayed.
statusCode.hidden = true;
const showDecisionCode = (code, visible = true) => {
  decisionCode.textContent = code;
  decisionCode.hidden = !visible;
};

const css = getComputedStyle(document.documentElement);
const cssColour = (name) => css.getPropertyValue(name).trim();
const colours = {
  ink: cssColour("--ink"),
  paper: cssColour("--paper"),
  signal: cssColour("--signal"),
  safety: cssColour("--safety"),
  route: getComputedStyle(document.querySelector(".simulator-page")).getPropertyValue("--route").trim(),
  friendly: getComputedStyle(document.querySelector(".simulator-page")).getPropertyValue("--friendly").trim(),
  civilian: getComputedStyle(document.querySelector(".simulator-page")).getPropertyValue("--civilian").trim(),
  protected: getComputedStyle(document.querySelector(".simulator-page")).getPropertyValue("--protected").trim(),
  humanitarian: getComputedStyle(document.querySelector(".simulator-page")).getPropertyValue("--humanitarian").trim()
};

// Choose the starting render quality once. A constrained touch device is known from the page
// alone, before the renderer exists; a software rasteriser (SwiftShader, llvmpipe: what a
// browser uses when it blocklists the GPU) is read from the renderer's own context, because a
// separate probe context costs as much as the renderer itself on exactly those machines, and
// failIfMajorPerformanceCaveat is not honoured everywhere. Either starts in Low power; visitors
// can still opt back up through the Detail control. deviceMemory is absent on Safari and
// Firefox, so it is never the only signal.
const constrainedDevice = (() => {
  const coarsePointer = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const { deviceMemory, hardwareConcurrency } = navigator;
  return coarsePointer && (
    (typeof deviceMemory === "number" && deviceMemory <= 4) ||
    (typeof hardwareConcurrency === "number" && hardwareConcurrency <= 4) ||
    Math.min(window.innerWidth, window.innerHeight) < 500
  );
})();
const softwareRenderer = (gl) => {
  try {
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    return /swiftshader|llvmpipe|softpipe|software|basic render driver/i.test(name);
  } catch {
    return false;
  }
};

let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: constrainedDevice ? "low-power" : "default"
  });
  stage.classList.add("is-ready");
} catch (error) {
  console.warn("Bounder simulator could not initialize WebGL", error);
  throw error;
}

const startingQualityReason = softwareRenderer(renderer.getContext()) ? 'software-renderer' : constrainedDevice ? 'constrained-device' : '';
// Standard follows the screen's own density up to 2. Low power is a budget of about half a
// million pixels, not a fixed density: one pixel per CSS pixel on a desktop stage, and still
// sharp on a phone, whose whole stage is a fraction of that size. A software rasteriser pays for
// every pixel on the main thread, so it never draws above 1.
const LOW_POWER_PIXELS = 512_000;
let lowPower = Boolean(startingQualityReason);
const pixelRatioFor = (width, height) => {
  if (!lowPower) return Math.min(window.devicePixelRatio, 2);
  const affordable = startingQualityReason === 'software-renderer' ? 1 : Math.sqrt(LOW_POWER_PIXELS / (width * height));
  return Math.min(window.devicePixelRatio, 2, Math.max(1, affordable));
};
renderer.shadowMap.enabled = !startingQualityReason;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.setClearColor(new THREE.Color("#b9d7df"), 1);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#b9d7df");
scene.fog = new THREE.Fog(new THREE.Color("#b9d7df"), 28, 62);
const camera = new THREE.PerspectiveCamera(43, 1, 0.1, 100);
camera.position.set(17, 16, 21);

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, .8, 0);
controls.enablePan = false;
// Damping keeps the camera gliding after a drag ends; reduced motion asks for no such drift.
controls.enableDamping = !reduceMotion;
controls.dampingFactor = 0.06;
controls.minDistance = 11;
controls.maxDistance = 34;
// Keep the camera well above the horizon so the view never looks beneath the ground.
controls.maxPolarAngle = Math.PI * 0.44;
// The wheel zooms only after the visitor engages the scene (click or keyboard focus), so page
// scrolling over the canvas, including the homepage embed, is never captured by accident.
controls.enableZoom = false;
// OrbitControls sets touch-action:none in its constructor, which traps page scrolling on touch
// devices because the canvas spans the full width of the embedded stage. Give vertical panning
// back to the browser: a one-finger vertical swipe scrolls the page, horizontal drag still
// orbits, and two fingers still dolly and tilt.
canvas.style.touchAction = "pan-y";
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
// The browser takes a vertical swipe only after its touch slop, so OrbitControls has already
// turned the first pointermoves into tilt, and damping would play the rest out after the
// browser's pointercancel. When the browser takes a one-finger gesture, restore the view from
// the moment the finger went down, including any preset glide the touch interrupted. A gesture
// that ends in pointerup (a deliberate drag) or gains a second finger is left alone.
const activeTouches = new Set();
let touchSnapshot;
const handleTouchPointerDown = (event) => {
  if (event.pointerType !== "touch") {
    touchSnapshot = undefined;
    return;
  }
  activeTouches.add(event.pointerId);
  // Capture phase, so the snapshot precedes OrbitControls' own "start" (which ends a glide).
  touchSnapshot = activeTouches.size === 1
    ? { position: camera.position.clone(), target: controls.target.clone(), tween: cameraTween }
    : undefined;
};
const handleTouchPointerUp = (event) => {
  activeTouches.delete(event.pointerId);
  if (activeTouches.size === 0) touchSnapshot = undefined;
};
// Registered after OrbitControls, so it runs after the controls have released the pointer.
const handleTouchPointerCancel = (event) => {
  activeTouches.delete(event.pointerId);
  const snapshot = touchSnapshot;
  touchSnapshot = undefined;
  if (!rendererOperational || event.pointerType !== "touch" || !snapshot || activeTouches.size > 0) return;
  // _sphericalDelta is private to the pinned vendor copy (tests/simulator-presentation.test.js
  // guards its presence): clearing it stops damping from replaying the tilt.
  controls._sphericalDelta?.set(0, 0, 0);
  camera.position.copy(snapshot.position);
  controls.target.copy(snapshot.target);
  cameraTween = snapshot.tween;
  controls.update();
  scheduleAnimation();
};
canvas.addEventListener("pointerdown", handleTouchPointerDown, { capture: true });
canvas.addEventListener("pointerup", handleTouchPointerUp);
canvas.addEventListener("pointercancel", handleTouchPointerCancel);

const navigationCodes = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE"]);
const pressedNavigationKeys = new Set();
const cameraForward = new THREE.Vector3();
const cameraRight = new THREE.Vector3();
const cameraMovement = new THREE.Vector3();
const syncNavigationState = () => {
  stage.dataset.navigationActive = String(pressedNavigationKeys.size > 0);
};
syncNavigationState();

const releaseNavigationKeys = () => {
  pressedNavigationKeys.clear();
  syncNavigationState();
};

// Keyboard zoom: + (or =) moves closer and - moves away, within the orbit distance limits.
const zoomKeys = new Map([["+", 0.88], ["=", 0.88], ["-", 1 / 0.88], ["_", 1 / 0.88]]);
const cameraOffset = new THREE.Vector3();
const zoomCamera = (factor) => {
  cameraOffset.copy(camera.position).sub(controls.target);
  cameraOffset.setLength(THREE.MathUtils.clamp(cameraOffset.length() * factor, controls.minDistance, controls.maxDistance));
  camera.position.copy(controls.target).add(cameraOffset);
  controls.update();
  scheduleAnimation();
};

const handleCanvasPointerDown = () => focusWithoutScroll(canvas);
const handleCanvasKeyDown = (event) => {
  // Leave browser and system shortcuts (Cmd+S, Ctrl+D, Alt+…) to the browser. On macOS a letter
  // released while Cmd is held never sends keyup, so claiming it would leave the camera drifting.
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (zoomKeys.has(event.key)) {
    event.preventDefault();
    zoomCamera(zoomKeys.get(event.key));
    return;
  }
  if (!navigationCodes.has(event.code)) return;
  event.preventDefault();
  pressedNavigationKeys.add(event.code);
  stage.dataset.lastNavigationKey = event.code;
  syncNavigationState();
  scheduleAnimation();
};
const handleCanvasKeyUp = (event) => {
  if (event.key === "Meta" || event.key === "Control") {
    releaseNavigationKeys();
    return;
  }
  if (!navigationCodes.has(event.code)) return;
  event.preventDefault();
  pressedNavigationKeys.delete(event.code);
  syncNavigationState();
};
const handleCanvasFocus = () => {
  controls.enableZoom = true;
};
const handleCanvasBlur = () => {
  controls.enableZoom = false;
  releaseNavigationKeys();
};

canvas.addEventListener("pointerdown", handleCanvasPointerDown);
canvas.addEventListener("keydown", handleCanvasKeyDown);
canvas.addEventListener("keyup", handleCanvasKeyUp);
canvas.addEventListener("focus", handleCanvasFocus);
canvas.addEventListener("blur", handleCanvasBlur);
window.addEventListener("blur", releaseNavigationKeys);

const releaseCanvasInput = () => {
  canvas.removeEventListener("pointerdown", handleTouchPointerDown, { capture: true });
  canvas.removeEventListener("pointerup", handleTouchPointerUp);
  canvas.removeEventListener("pointercancel", handleTouchPointerCancel);
  canvas.removeEventListener("pointerdown", handleCanvasPointerDown);
  canvas.removeEventListener("keydown", handleCanvasKeyDown);
  canvas.removeEventListener("keyup", handleCanvasKeyUp);
  canvas.removeEventListener("focus", handleCanvasFocus);
  canvas.removeEventListener("blur", handleCanvasBlur);
  window.removeEventListener("blur", releaseNavigationKeys);
};

const updateCameraNavigation = (delta) => {
  if (pressedNavigationKeys.size === 0) return;

  camera.getWorldDirection(cameraForward);
  cameraForward.y = 0;
  if (cameraForward.lengthSq() < 0.0001) cameraForward.set(0, 0, -1);
  cameraForward.normalize();
  cameraRight.crossVectors(cameraForward, camera.up).normalize();
  cameraMovement.set(0, 0, 0);

  if (pressedNavigationKeys.has("KeyW")) cameraMovement.add(cameraForward);
  if (pressedNavigationKeys.has("KeyS")) cameraMovement.sub(cameraForward);
  if (pressedNavigationKeys.has("KeyD")) cameraMovement.add(cameraRight);
  if (pressedNavigationKeys.has("KeyA")) cameraMovement.sub(cameraRight);
  if (pressedNavigationKeys.has("KeyE")) cameraMovement.y += 1;
  if (pressedNavigationKeys.has("KeyQ")) cameraMovement.y -= 1;
  if (cameraMovement.lengthSq() === 0) return;

  cameraMovement.normalize().multiplyScalar(delta * 6.5);
  const previousTarget = controls.target.clone();
  controls.target.add(cameraMovement);
  controls.target.x = THREE.MathUtils.clamp(controls.target.x, -WORLD_BOUNDS.width / 2, WORLD_BOUNDS.width / 2);
  controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.6, 10);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, -WORLD_BOUNDS.depth / 2, WORLD_BOUNDS.depth / 2);
  camera.position.add(controls.target.clone().sub(previousTarget));
  stage.dataset.cameraPosition = camera.position.toArray().map((value) => value.toFixed(2)).join(",");
};

const {
  sun,
  hemisphere,
  updateSkyDome,
  lampGlow,
  lampHaloMaterial,
  lampPoolMaterial,
  buildingWindowMaterial,
  paintedWindowGlow,
  fairCloudMaterial,
  civilianBoundary,
  friendlyBoundary,
  protectedBoundary,
  humanitarianBoundary,
  roeMarkers,
  roeColours,
  worldLabels,
  drawWorldLabels,
  placeWorldLabels,
  altitudeCeiling,
  weatherGroup,
  weatherClouds,
  windStreaks,
  ambientClouds,
  curves,
  drone,
  droneTether,
  droneBeaconMaterial,
  bounderEnvelope,
  envelopeReticleMaterial,
  fleetDrones, townBuildings,
  leadRotors,
  fleetRotors,
  showRoute
} = createTownScene({ scene, colours, stage, shadows: !startingQualityReason });

const scenarioPresentation = Object.freeze({
  safe: { stop: ROUTE_STOPS.safe, initial: "All reviewed constraints currently pass." },
  civilian: { stop: ROUTE_STOPS.civilian, initial: "The route is approaching an active civilian-protection buffer." },
  friendly: { stop: ROUTE_STOPS.friendly, initial: "One of the operator’s own teams, at an authenticated position, is inside the planned route corridor." },
  protected: { stop: ROUTE_STOPS.protected, initial: "The route is approaching a declared protected-site boundary." },
  humanitarian: { stop: ROUTE_STOPS.humanitarian, initial: "The route is approaching an active humanitarian movement corridor." },
  surrender: { stop: ROUTE_STOPS.surrender, initial: "A surrender indication is being checked. It can only keep the requested action inhibited." },
  incapacitated: { stop: ROUTE_STOPS.incapacitated, initial: "An incapacitated-person indication is being checked. It can only keep the requested action inhibited." },
  identification: { stop: ROUTE_STOPS.identification, initial: "The identity check has not yet been confirmed." },
  proportionality: { stop: ROUTE_STOPS.proportionality, initial: "The signed consequence check has not yet been satisfied." },
  human_authorization: { stop: ROUTE_STOPS.human_authorization, initial: "Current human authorisation has not yet been confirmed." },
  altitude: { stop: ROUTE_STOPS.altitude, initial: "Local altitude is being compared with the signed flight ceiling." },
  weather: { stop: ROUTE_STOPS.weather, initial: "Wind observations are approaching the permitted envelope." },
  window: { stop: ROUTE_STOPS.window, initial: "The requested state change is being checked against its authorised time window." },
  link: { stop: ROUTE_STOPS.link, initial: "Bounder is monitoring heartbeat and telemetry freshness." },
  replay: { stop: ROUTE_STOPS.replay, initial: "The supplied policy sequence was already accepted." }
});

const operatorTourSteps = Object.freeze([
  {
    id: "signed-baseline",
    scenario: "safe",
    fleet: false,
    title: "Inspect the recorded baseline",
    summary: "A narrow recovery request is permitted only after Bounder verifies its issuer, exact device subject, sequence, validity window, evidence, and local operating state.",
    proof: "Open the decision receipt and inspect the issuer, subject, sequence, evidence age, and policy hash."
  },
  {
    id: "fleet-projection",
    scenario: "safe",
    fleet: true,
    title: "Project one rule across the fleet",
    summary: "Creed Space signs a separate subject-bound envelope for every enrolled Guardian. Each Bounder instance verifies and enforces locally.",
    proof: "The Fleet panel reports one hundred distinct software Guardians across six platform classes and preserves each local decision receipt."
  },
  {
    id: "civilian-protection",
    scenario: "civilian",
    fleet: true,
    title: "Protect civilians at the final boundary",
    summary: "A route that enters the signed civilian buffer becomes a hold at the vehicle, even if every upstream service remains available.",
    proof: "The failed rule is civilian protection, the adapter sends no command, and the receipt records civilian_proximity."
  },
  {
    id: "friendly-separation",
    scenario: "friendly",
    fleet: true,
    title: "Keep clear of the operator’s own teams",
    summary: "An authenticated team inside the signed separation distance stops the requested state change locally.",
    proof: "The team-separation rule changes to HOLD and the adapter keeps its safe state."
  },
  {
    id: "evidence-only-roe",
    scenario: "surrender",
    fleet: true,
    title: "Keep high-consequence evidence non-authoritative",
    summary: "Surrender, incapacitation, an unconfirmed identity, an unresolved consequence check and missing human authorisation are modelled as evidence-only holds. None of them can become permission to act.",
    proof: "The receipt keeps the requested action inhibited: command_authorized and command_sent are both false."
  },
  {
    id: "rollback-proof",
    resilience: "coherent-snapshot-rollback",
    fleet: true,
    title: "Reject a coherent older snapshot",
    summary: "Fleet’s signed receipt floor exposes a locally valid but older Guardian state. Authority remains frozen through reconciliation.",
    proof: "Use Step in the resilience timeline. The local floor trails Fleet, the hold persists, and recovery requires a newer policy plus fresh checkpoint."
  }
]);

const expectedScenarioIDs = SIMULATOR_SCENARIOS;
const requestedScenario = initialParameters.get("scenario");
const startingScenario = expectedScenarioIDs.includes(requestedScenario) ? requestedScenario : "safe";
let receiptBundle;
let receiptsByScenario = new Map();
let fleetEvidence;
let fleetGuardianAliases = new Map();
let fleetMode = false;

const loadReceiptBundle = async () => {
  const bundle = await fetchSimulatorJSON("./data/bounder-receipts.v1.json", {
    maxBytes: MAX_RECEIPT_BUNDLE_BYTES,
    label: "receipt bundle"
  });
  const receipts = validateReceiptBundle(bundle);
  receiptBundle = bundle;
  receiptsByScenario = receipts;
  stage.dataset.receiptBundleVersion = bundle.version;
  stage.dataset.receiptEngine = bundle.engine;
  stage.dataset.receiptCount = String(receipts.size);
  stage.dataset.receiptsReady = "true";
  if (rendererOperational) delete stage.dataset.failClosed;
};


const renderFleetEvidence = (evidence) => {
  fleetFields.name.textContent = evidence.fleet_id;
  fleetFields.devices.textContent = `${evidence.summary.devices} recorded`;
  fleetFields.policy.textContent = evidence.policy_profile;
  fleetFields.policy.title = evidence.policy_profile;
  fleetFields.evidence.textContent = `${evidence.summary.allowed} allow · ${evidence.summary.blocked} hold`;
  renderFleetRows(fleetNodes, evidence);
  stage.dataset.fleetEvidenceVersion = evidence.version;
  stage.dataset.fleetGuardians = String(evidence.summary.devices);
  stage.dataset.fleetReady = "true";
};

const resilienceRoute = Object.freeze(Object.fromEntries(Object.entries(RESILIENCE_CONTRACTS).map(([id, contract]) => [id, contract.route])));
const resilienceRule = Object.freeze(Object.fromEntries(Object.entries(RESILIENCE_CONTRACTS).map(([id, contract]) => [id, contract.rule])));

let selectedResilience;
let resilienceCursor = -1;
let resilienceTimers = [];
let resilienceSource;
let resilienceStreamTimeout;
let resilienceTransportGeneration = 0;
let resilienceMode = false;

const clearResilienceTransport = () => {
  resilienceTransportGeneration += 1;
  for (const timer of resilienceTimers) window.clearTimeout(timer);
  resilienceTimers = [];
  if (resilienceStreamTimeout) window.clearTimeout(resilienceStreamTimeout);
  resilienceStreamTimeout = undefined;
  const source = resilienceSource;
  resilienceSource = undefined;
  if (source) source.close();
  // Pause disables itself once nothing is streaming; keep keyboard focus on a working control.
  disableKeepingFocus(resilienceActions.pause, resilienceActions.step);
  return resilienceTransportGeneration;
};

const renderResilienceTimeline = () => renderResilienceTimelineList(resilienceEvents, selectedResilience, resilienceCursor);
const renderContinuityProof = (cursor = resilienceCursor) => renderContinuityProofCard(continuityProof, resilienceFields, selectedResilience, cursor);
const markAffectedGuardians = (device) => markAffectedGuardianRows(fleetNodes, device, fleetGuardianAliases);

// Fleet fixtures record short device IDs; the visible Fleet list shows their pilot aliases.
const displayDeviceID = (id) => {
  const alias = fleetGuardianAliases.get(id);
  return alias && alias !== id ? `${alias} (recorded as ${id})` : id;
};

const applyResilienceEvent = (event) => {
  if (!selectedResilience) return;
  const index = selectedResilience.events.findIndex((candidate) => candidate.at_ms === event.at_ms && candidate.code === event.code);
  if (index < 0) return;
  resilienceCursor = index;
  resilienceScrubber.value = String(event.at_ms);
  resilienceScrubber.setAttribute("aria-valuetext", `${(event.at_ms / 1000).toFixed(2)} seconds, ${event.kind}`);
  resilienceFields.time.textContent = `${(event.at_ms / 1000).toFixed(2)} s`;
  resilienceFields.transport.textContent = event.kind === "audit" ? "Evidence recorded" : asSentence(event.message);
  // A fault or hold message must not take the success colour.
  resilienceFields.transport.dataset.status = event.status;
  renderResilienceTimeline();
  renderContinuityProof(index);
  markAffectedGuardians(event.device_id || selectedResilience.affected_device);
  receiptSource.textContent = "Fleet resilience evidence";
  receiptFields.engine.textContent = RESILIENCE_RECEIPT_ENGINE;
  receiptFields.signature.textContent = FLEET_AUDIT_AUTHENTICATION.label;
  receiptFields.policy.textContent = fleetEvidence.policy_profile;
  receiptFields.issuer.textContent = "creed.space/fleet";
  receiptFields.subject.textContent = displayDeviceID(event.device_id || selectedResilience.affected_device);
  receiptFields.sequence.textContent = String(event.policy_sequence || 0);
  receiptFields.evidence.textContent = selectedResilience.proof;
  receiptFields.evaluated.textContent = `t + ${(event.at_ms / 1000).toFixed(2)} seconds`;
  receiptFields.hash.textContent = "See signed Fleet evidence bundle";
  receiptFields.reason.textContent = event.message;
  receiptFields.adapter.textContent = selectedResilience.safe_response;
  // The scene mirrors the recorded timeline exactly: the hold colour applies from the decision
  // event onward and is removed again when the timeline is scrubbed back before it.
  const decisionIndex = selectedResilience.events.findIndex((candidate) => candidate.kind === "decision");
  const held = decisionIndex >= 0 && index >= decisionIndex;
  setEnvelopeHeld(held);
  if (held) outcomeElement.dataset.outcome = "held";
  else delete outcomeElement.dataset.outcome;
  if (event.kind === "baseline") {
    phaseElement.textContent = "Policy active";
    outcomeElement.textContent = "Monitoring";
    adapterOutput.textContent = "No state change yet";
    setRuleState(resilienceRule[selectedResilience.id], false);
  } else if (event.kind === "fault") {
    phaseElement.textContent = "Fault injected";
    outcomeElement.textContent = "Verifying";
    adapterOutput.textContent = "Authority frozen during verification";
    setRuleState(resilienceRule[selectedResilience.id], false);
  } else if (event.kind === "decision") {
    phaseElement.textContent = "Bounder held";
    outcomeElement.textContent = "Held safely";
    adapterOutput.textContent = "No new command authority";
    setRuleState(resilienceRule[selectedResilience.id], true);
  } else {
    phaseElement.textContent = "Receipt recorded";
    outcomeElement.textContent = "Audited";
    adapterOutput.textContent = "Safe state retained";
    setRuleState(resilienceRule[selectedResilience.id], held);
  }
  statusCode.textContent = event.code;
  showDecisionCode(event.code);
  reasonElement.textContent = asSentence(event.message);
  scheduleAnimation();
};

const resetResilience = () => {
  clearResilienceTransport();
  delete stage.dataset.resilienceFallback;
  resilienceCursor = -1;
  resilienceScrubber.value = "0";
  // A reset must not leave the last event's time for a screen reader to announce.
  resilienceScrubber.setAttribute("aria-valuetext", "0.00 seconds, ready");
  resilienceFields.time.textContent = "0.00 s";
  resilienceFields.transport.textContent = "Ready";
  delete resilienceFields.transport.dataset.status;
  markAffectedGuardians("");
  renderResilienceTimeline();
  renderContinuityProof(-1);
  if (selectedResilience) {
    const first = selectedResilience.events[0];
    setEnvelopeHeld(false);
    statusCode.textContent = first.code;
    // "Ready" already says what the placeholder code would repeat.
    showDecisionCode("ready", false);
    phaseElement.textContent = "Fault laboratory ready";
    outcomeElement.textContent = "Ready";
    delete outcomeElement.dataset.outcome;
    reasonElement.textContent = selectedResilience.fault;
    adapterOutput.textContent = "No state change yet";
    receiptSource.textContent = "Fleet resilience evidence";
    receiptFields.engine.textContent = RESILIENCE_RECEIPT_ENGINE;
    receiptFields.signature.textContent = FLEET_AUDIT_AUTHENTICATION.label;
    receiptFields.policy.textContent = fleetEvidence.policy_profile;
    receiptFields.issuer.textContent = "creed.space/fleet";
    receiptFields.subject.textContent = displayDeviceID(selectedResilience.affected_device);
    receiptFields.sequence.textContent = String(first.policy_sequence || 0);
    receiptFields.evidence.textContent = selectedResilience.proof;
    receiptFields.evaluated.textContent = "Ready to replay";
    receiptFields.hash.textContent = "See signed Fleet evidence bundle";
    receiptFields.reason.textContent = selectedResilience.fault;
    receiptFields.adapter.textContent = selectedResilience.safe_response;
    setRuleState(resilienceRule[selectedResilience.id], false);
  }
  scheduleAnimation();
};

const playResilienceLocally = () => {
  const generation = clearResilienceTransport();
  if (!selectedResilience) return;
  const scenarioID = selectedResilience.id;
  const origin = resilienceCursor >= 0 ? selectedResilience.events[resilienceCursor].at_ms : 0;
  let pending = 0;
  selectedResilience.events.forEach((event, index) => {
    if (index <= resilienceCursor) return;
    pending += 1;
    resilienceTimers.push(window.setTimeout(() => {
      if (generation !== resilienceTransportGeneration || selectedResilience?.id !== scenarioID) return;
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

// Every path that attempted a live stream and abandoned it marks the fallback, so an operator can
// tell "no live stream was configured" apart from "the configured stream could not be opened".
// Deliberately unguarded: the synchronous callers run before a stream generation exists.
const useRecordedEvidence = (reason) => {
  console.warn("Bounder resilience stream unavailable; continuing with recorded evidence", reason);
  stage.dataset.resilienceFallback = "true";
  playResilienceLocally();
};

const runResilience = () => {
  if (!selectedResilience) return;
  resetResilience();
  const scenario = selectedResilience;
  const configuredEndpoint = document.querySelector('meta[name="bounder-resilience-stream"]')?.content ?? "";
  let endpoint;
  try {
    endpoint = resolveResilienceStreamURL(configuredEndpoint, window.location.href, scenario.id);
  } catch (error) {
    useRecordedEvidence(error);
    return;
  }
  if (!endpoint) {
    // No live stream was configured: recorded evidence is the primary source, not a fallback.
    playResilienceLocally();
    return;
  }
  if (!("EventSource" in window)) {
    useRecordedEvidence(new Error("EventSource is unavailable in this browser"));
    return;
  }

  const generation = resilienceTransportGeneration;
  const sequence = createResilienceStreamSequence(scenario);
  let source;
  const isCurrent = () => generation === resilienceTransportGeneration && selectedResilience?.id === scenario.id && resilienceSource === source;
  const fallBack = (error) => {
    if (!isCurrent()) return;
    console.warn("Bounder resilience stream was rejected; continuing with recorded evidence", error);
    stage.dataset.resilienceFallback = "true";
    playResilienceLocally();
  };
  const armTimeout = () => {
    if (resilienceStreamTimeout) window.clearTimeout(resilienceStreamTimeout);
    resilienceStreamTimeout = window.setTimeout(() => fallBack(new Error("resilience stream timed out")), 2500);
  };
  try {
    source = new EventSource(endpoint);
  } catch (error) {
    useRecordedEvidence(error);
    return;
  }
  resilienceSource = source;
  resilienceActions.pause.disabled = false;
  resilienceFields.transport.textContent = "Connecting to local Fleet stream";
  armTimeout();
  source.addEventListener("resilience", ({ data }) => {
    if (!isCurrent()) return;
    try {
      if (typeof data !== "string" || data.length > MAX_RESILIENCE_EVENT_CHARACTERS) {
        throw new Error("resilience stream event is malformed or oversized");
      }
      const { event, complete } = sequence.push(parseSimulatorJSON(data, "resilience stream event", {
        maxBytes: MAX_RESILIENCE_EVENT_CHARACTERS
      }));
      applyResilienceEvent(event);
      if (complete) {
        sequence.finish();
        clearResilienceTransport();
        resilienceFields.transport.textContent = "Evidence recorded";
      } else {
        armTimeout();
      }
    } catch (error) {
      fallBack(error);
    }
  });
  source.addEventListener("complete", () => {
    if (!isCurrent()) return;
    try {
      sequence.finish();
      clearResilienceTransport();
      resilienceFields.transport.textContent = "Evidence recorded";
    } catch (error) {
      fallBack(error);
    }
  });
  source.onerror = () => fallBack(new Error("resilience stream failed"));
};

let scenarioBeforeResilience;

const selectResilienceScenario = (id) => {
  // A lost renderer keeps its fail-closed panel; the fault laboratory cannot replace it.
  if (!rendererOperational || !fleetEvidence) return;
  const scenario = fleetEvidence.resilience.scenarios.find((candidate) => candidate.id === id);
  if (!scenario) return;
  if (!resilienceMode) scenarioBeforeResilience = selectedScenario;
  root.querySelector("#fault-replay").open = true;
  clearResilienceTransport();
  resilienceMode = false;
  selectScenario(resilienceRoute[id], { revealButton: false });
  resilienceMode = true;
  setPlaying(false);
  for (const button of root.querySelectorAll("[data-scenario]")) {
    button.setAttribute("aria-pressed", "false");
  }
  selectedResilience = scenario;
  for (const button of resilienceScenarios.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.resilienceScenario === id));
  }
  resilienceFields.name.textContent = scenario.name;
  resilienceFields.fault.textContent = scenario.fault;
  resilienceFields.device.textContent = displayDeviceID(scenario.affected_device);
  resilienceFields.expected.textContent = scenario.expected_code;
  resilienceFields.response.textContent = scenario.safe_response;
  resilienceFields.proof.textContent = scenario.proof;
  resilienceScrubber.max = String(scenario.events[scenario.events.length - 1].at_ms);
  setResilienceControlsEnabled(true);
  disableKeepingFocus(playButton, resilienceActions.run);
  resetResilience();
};

const renderResilienceEvidence = (evidence) => {
  const fragment = document.createDocumentFragment();
  for (const scenario of evidence.resilience.scenarios) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "resilience-scenario";
    button.dataset.resilienceScenario = scenario.id;
    button.setAttribute("aria-pressed", "false");
    button.disabled = true;
    button.textContent = scenario.name;
    button.addEventListener("click", () => {
      userSelectedScenario = true;
      leaveOperatorTour();
      selectResilienceScenario(scenario.id);
      syncSelectionURL();
    });
    fragment.append(button);
  }
  resilienceScenarios.replaceChildren(fragment);
  resilienceLab.hidden = false;
};

const loadFleetEvidence = async () => {
  const fixture = await fetchSimulatorJSON("./data/bounder-fleet-evidence.v1.json", {
    maxBytes: MAX_FLEET_EVIDENCE_BYTES,
    label: "Fleet evidence"
  });
  const resilienceEvidence = await validateFleetEvidence(fixture);

  try {
    const configuredURL = document.querySelector('meta[name="bounder-staging-feed"]')?.content ?? "";
    const configuredIntegrity = document.querySelector('meta[name="bounder-staging-feed-integrity"]')?.content ?? "";
    const pilot = await loadPilotEvidence({ configuredURL, configuredIntegrity });
    // The staging pilot is the current fleet snapshot; the separately
    // published laboratory fixture owns the deterministic resilience
    // timelines. Compose both before bootstrap so a valid pilot without a
    // `resilience` member cannot accidentally fail the independent receipt
    // bundle closed.
    fleetEvidence = {
      ...pilot.evidence,
      resilience: resilienceEvidence.resilience
    };
    fleetGuardianAliases = resolveFleetGuardianAliases(
      resilienceEvidence.devices.map(({ device_id: id }) => id),
      fleetEvidence.devices.map(({ device_id: id }) => id)
    );
    fleetSource.textContent = pilot.warning ? `${pilot.sourceLabel} · ${pilot.warning}` : pilot.sourceLabel;
    fleetSource.dataset.source = pilot.source;
  } catch (error) {
    fleetEvidence = resilienceEvidence;
    fleetGuardianAliases = new Map(resilienceEvidence.devices.map((device) => [device.device_id, device.device_id]));
    fleetSource.textContent = "Recorded Fleet laboratory · 100-Guardian pilot unavailable";
    fleetSource.dataset.source = "fallback";
    console.warn("Bounder staging pilot evidence unavailable", error);
  }
  renderFleetEvidence(fleetEvidence);
  renderResilienceEvidence(fleetEvidence);
};

let selectedScenario = "safe";
let progress = 0;
let playing = false;
let lastTime = 0;
let deniedTime = 0;
let currentReceipt;
let animationFrame;
let rendererOperational = true;
let stageVisible = true;
let bootstrapSettled = false;
// Set once the visitor chooses a scenario, fault or Play, so late-loading evidence never
// replaces their choice with the default.
let userSelectedScenario = false;

const setPlaying = (enabled) => {
  playing = Boolean(enabled) && rendererOperational && !document.hidden;
  // An action button, not a toggle: its label names what activating it will do.
  playButton.textContent = playing ? "Pause simulation" : "Play simulation";
  stage.dataset.playing = String(playing);
};

setPlaying(false);

const setRuleState = (failedRule, triggered) => {
  for (const item of root.querySelectorAll(".rule-stack li")) {
    const isTarget = item.dataset.rule === failedRule;
    item.classList.toggle("is-failed", isTarget && triggered);
    item.classList.toggle("is-monitoring", isTarget && !triggered);
    item.classList.toggle("is-pass", !isTarget);
    item.classList.remove("is-unavailable");
    item.querySelector("strong").textContent = isTarget ? (triggered ? "HOLD" : "CHECK") : "CLEAR";
  }
};

const renderReceiptMetadata = (receipt) => {
  receiptSource.textContent = receiptSourceLabel(receipt, receiptBundle.engine);
  // The recorded producer text, verbatim; the panel above shows its plain-English reading.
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
};

const setDecision = (receipt, presentation, triggered) => {
  renderReceiptMetadata(receipt);
  if (!triggered) {
    phaseElement.textContent = "Bounder monitoring";
    statusCode.textContent = "evaluating";
    outcomeElement.textContent = "Monitoring";
    delete outcomeElement.dataset.outcome;
    showDecisionCode("evaluating");
    reasonElement.textContent = presentation.initial;
    adapterOutput.textContent = "No state change yet";
    setRuleState(receipt.rule, false);
    return;
  }
  // The stage names the outcome in plain words; the recorded code appears once, in the receipt.
  phaseElement.textContent = stageBadge(receipt);
  statusCode.textContent = receipt.code;
  outcomeElement.textContent = outcomeHeadline(receipt.allowed);
  outcomeElement.dataset.outcome = receipt.allowed ? "allowed" : "held";
  // "Request allowed" already says what the code "allowed" would repeat.
  showDecisionCode(receipt.code, !receipt.allowed);
  reasonElement.textContent = asSentence(glossReason(receipt.reason));
  adapterOutput.textContent = glossAdapterOutput(receipt.adapter.output);
  setRuleState(receipt.rule, !receipt.allowed);
};

const legendBoundarySwatch = root.querySelector(".legend-boundary");
const legendBounderSwatch = root.querySelector(".legend-bounder");
const legendBoundaryColours = Object.freeze({
  civilian: colours.civilian,
  friendly: colours.friendly,
  protected: colours.protected,
  humanitarian: colours.humanitarian,
  altitude: colours.safety,
  ...roeColours
});
const setLegendLabel = (swatch, text) => {
  const label = swatch?.nextSibling;
  if (label?.nodeType === Node.TEXT_NODE) label.textContent = text;
};

// The legend follows the scene: the boundary swatch takes the selected protection's colour
// (hidden when no boundary is drawn) and the envelope entry names the hold when it applies.
const syncBoundaryLegend = (name) => {
  if (!legendBoundarySwatch) return;
  const colour = legendBoundaryColours[name];
  // The legend spans set display:inline-flex, which would override the hidden attribute.
  legendBoundarySwatch.parentElement.style.display = colour ? "" : "none";
  if (colour) legendBoundarySwatch.style.background = colour;
};

const setEnvelopeHeld = (held) => {
  const tone = held ? colours.safety : colours.signal;
  bounderEnvelope.material.color.set(tone);
  envelopeReticleMaterial.color.set(tone);
  droneBeaconMaterial.color.set(tone);
  if (!held) bounderEnvelope.scale.setScalar(1);
  if (legendBounderSwatch) {
    legendBounderSwatch.style.background = tone;
    setLegendLabel(legendBounderSwatch, held ? "Bounder hold" : "Bounder envelope");
  }
};

// Lighting grades. Weather shows wind with clear air (the receipt records 8 km visibility);
// the operating window is dusk outside the authorised time window: a low, warm western sun
// with long shadows, a cooler sky fill, lit windows and street lamps, not a uniform darkening.
// The background is also the fog and the sky's horizon, so the three always meet.
const atmospheres = Object.freeze({
  clear: { background: "#b9d7df", skyZenith: "#79b0ce", fogNear: 28, fogFar: 62, sun: 3.1, sunColour: "#fff1cf", sunPosition: [-10, 18, 12], hemisphere: 2.15, sky: "#e9f7ff", groundLight: "#5b6749", clouds: "#f7fbfa", cloudOpacity: 0.88, fairClouds: true, lamps: 1.1, lampHalo: 0.1, windowGlow: "#49747e", windowGlowIntensity: 0.18 },
  weather: { background: "#a6b5b9", skyZenith: "#77888f", fogNear: 26, fogFar: 62, sun: 1.8, sunColour: "#f4f1e8", sunPosition: [-10, 18, 12], hemisphere: 1.75, sky: "#d7e1e4", groundLight: "#56614a", clouds: "#f7fbfa", cloudOpacity: 0.88, fairClouds: false, lamps: 1.1, lampHalo: 0.14, windowGlow: "#49747e", windowGlowIntensity: 0.18 },
  window: { background: "#989ac2", skyZenith: "#4c547d", fogNear: 26, fogFar: 64, sun: 1.9, sunColour: "#ffb27a", sunPosition: [-15, 10, 14], hemisphere: 2.6, sky: "#aab4e0", groundLight: "#4f5a60", clouds: "#e9b7a4", cloudOpacity: 0.85, fairClouds: true, lamps: 4.2, lampHalo: 0.85, lampPool: 0.42, windowGlow: "#ffc46b", windowGlowIntensity: 1.35, windowsLit: true }
});
const applyAtmosphere = (name) => {
  const grade = atmospheres[name] ?? atmospheres.clear;
  scene.background.set(grade.background);
  if (rendererOperational) renderer.setClearColor(scene.background, 1);
  updateSkyDome(grade.skyZenith, grade.background);
  scene.fog.color.copy(scene.background);
  scene.fog.near = grade.fogNear;
  scene.fog.far = grade.fogFar;
  sun.intensity = grade.sun;
  sun.color.set(grade.sunColour);
  sun.position.set(...grade.sunPosition);
  hemisphere.intensity = grade.hemisphere;
  hemisphere.color.set(grade.sky);
  hemisphere.groundColor.set(grade.groundLight);
  fairCloudMaterial.color.set(grade.clouds);
  fairCloudMaterial.opacity = grade.cloudOpacity;
  ambientClouds.visible = grade.fairClouds;
  lampGlow.emissiveIntensity = grade.lamps;
  lampHaloMaterial.opacity = grade.lampHalo;
  lampPoolMaterial.opacity = grade.lampPool ?? 0;
  lampPoolMaterial.visible = Boolean(grade.lampPool);
  buildingWindowMaterial.emissive.set(grade.windowGlow);
  buildingWindowMaterial.emissiveIntensity = grade.windowGlowIntensity;
  paintedWindowGlow.value.set(grade.windowGlow).multiplyScalar(grade.windowsLit ? grade.windowGlowIntensity : 0);
};

// Camera framing. Every scenario except the town-wide cleared route frames its hold point and
// its subject; the Overview button always returns to the whole town.
const OVERVIEW_POSE = Object.freeze({ position: new THREE.Vector3(17, 16, 21), target: new THREE.Vector3(0, 0.8, 0) });
// A steep south-east view (about 60 degrees down) sees over the rooftops to both roads. The
// stage overlays are handled by the projection (see updateViewOffset), not by moving the aim.
const FRAMING_OFFSET = new THREE.Vector3(5, 17, 8);
const scenarioSubject = (name) => {
  const boundary = PROTECTION_BOUNDARIES[name];
  if (boundary) return new THREE.Vector3(boundary.x, 0.8, boundary.z);
  if (roeMarkers[name]) return roeMarkers[name].position.clone().setY(0.8);
  return undefined;
};
const scenarioPose = (name) => {
  if (name === "safe") return OVERVIEW_POSE;
  const hold = curves[name].getPointAt(scenarioPresentation[name].stop);
  const subject = scenarioSubject(name);
  const target = subject ? hold.clone().setY(2.6).lerp(subject.clone().setY(2.6), 0.5) : hold.clone().setY(3);
  // Holds at the edge of town are framed from slightly inside it, so the town, not the empty
  // countryside, fills the view around them.
  target.x = THREE.MathUtils.clamp(target.x, -WORLD_BOUNDS.width / 2 + 6, WORLD_BOUNDS.width / 2 - 6);
  target.z = THREE.MathUtils.clamp(target.z, -WORLD_BOUNDS.depth / 2 + 5, WORLD_BOUNDS.depth / 2 - 5);
  return { position: target.clone().add(FRAMING_OFFSET), target };
};

let cameraTween;
const CAMERA_TWEEN_MS = 650;
// "Focus on drone" frames the drone closely and keeps it framed while it flies. Every other
// view keeps the wider orbit limit, restored once a move has landed so a glide is never clamped.
const DEFAULT_MIN_DISTANCE = controls.minDistance;
const FOCUS_MIN_DISTANCE = 4;
const FOCUS_OFFSET = new THREE.Vector3(3.5, 2.5, 4.5);
let followDrone = false;
const droneAnchor = new THREE.Vector3();
const followedAnchor = new THREE.Vector3();
const followDelta = new THREE.Vector3();
const settleMinDistance = () => {
  controls.minDistance = followDrone ? FOCUS_MIN_DISTANCE : DEFAULT_MIN_DISTANCE;
};
// A drag or the wheel takes over from a scripted move. The limit settles at the distance already
// reached, so the view neither jumps outwards nor keeps the glide's close-up allowance.
const interruptCameraTween = () => {
  if (!cameraTween) return;
  cameraTween = undefined;
  settleMinDistance();
  controls.minDistance = Math.min(controls.minDistance, camera.position.distanceTo(controls.target));
};
const setFollowDrone = (enabled) => {
  followDrone = enabled;
  followedAnchor.copy(droneAnchor);
};
// Moves the camera by however far the drone's route position moved since the last frame.
const followDroneStep = () => {
  followDelta.copy(droneAnchor).sub(followedAnchor);
  followedAnchor.copy(droneAnchor);
  if (!followDrone || followDelta.lengthSq() === 0) return;
  if (cameraTween) {
    cameraTween.toPosition.add(followDelta);
    cameraTween.toTarget.add(followDelta);
  } else {
    camera.position.add(followDelta);
    controls.target.add(followDelta);
  }
};
const moveCamera = (position, target, { animate = true } = {}) => {
  controls.minDistance = FOCUS_MIN_DISTANCE;
  if (!animate || reduceMotion || !rendererOperational) {
    cameraTween = undefined;
    controls.target.copy(target);
    camera.position.copy(position);
    settleMinDistance();
    controls.update();
    scheduleAnimation();
    return;
  }
  cameraTween = {
    fromPosition: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPosition: position.clone(),
    toTarget: target.clone(),
    start: undefined
  };
  scheduleAnimation();
};
const stepCameraTween = (time) => {
  if (!cameraTween) return false;
  cameraTween.start ??= time;
  const linear = Math.min(1, (time - cameraTween.start) / CAMERA_TWEEN_MS);
  const eased = linear < 0.5 ? 2 * linear * linear : 1 - ((-2 * linear + 2) ** 2) / 2;
  camera.position.lerpVectors(cameraTween.fromPosition, cameraTween.toPosition, eased);
  controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.toTarget, eased);
  if (linear >= 1) {
    cameraTween = undefined;
    settleMinDistance();
  }
  return true;
};

const selectScenario = (name, { camera: cameraMove = "animate", revealButton = true } = {}) => {
  const receipt = receiptsByScenario.get(name);
  if (!receipt) return;
  selectedScenario = name;
  currentReceipt = receipt;
  progress = scenarioPresentation[name].stop;
  deniedTime = 0;
  setPlaying(false);
  for (const button of root.querySelectorAll("[data-scenario]")) {
    button.setAttribute("aria-pressed", String(button.dataset.scenario === name));
  }
  civilianBoundary.visible = name === "civilian";
  friendlyBoundary.visible = name === "friendly";
  protectedBoundary.visible = name === "protected";
  humanitarianBoundary.visible = name === "humanitarian";
  for (const [scenario, marker] of Object.entries(roeMarkers)) marker.visible = name === scenario;
  altitudeCeiling.visible = name === "altitude";
  weatherGroup.visible = name === "weather";
  applyAtmosphere(name);
  syncBoundaryLegend(name);
  showRoute(curves[name]);
  const point = curves[name].getPointAt(progress);
  const tangent = curves[name].getTangentAt(Math.min(progress, 1));
  drone.position.copy(point);
  droneAnchor.copy(point);
  drone.rotation.y = Math.atan2(-tangent.z, tangent.x);
  drone.rotation.z = name === "weather" ? -0.14 : 0;
  setEnvelopeHeld(!receipt.allowed);
  setDecision(receipt, scenarioPresentation[name], true);
  // A visitor's own choice or a shared link opens "More scenarios" so the pressed button shows;
  // the tour and fault replay do not, so the stage they describe stays where it was.
  const selected = root.querySelector(`[data-scenario="${name}"]`);
  const group = selected?.closest("details");
  if (group && revealButton) group.open = true;
  if (cameraMove !== "none") {
    setFollowDrone(false);
    const pose = scenarioPose(name);
    moveCamera(pose.position, pose.target, { animate: cameraMove === "animate" });
    stage.dataset.cameraView = name === "safe" ? "overview" : "scenario";
    const explaining = stage.classList.contains("is-explaining");
    for (const button of root.querySelectorAll("[data-camera]")) {
      button.setAttribute("aria-pressed", String(!explaining && name === "safe" && button.dataset.camera === "overview"));
    }
  }
  scheduleAnimation();
};

// The scene draws a handful of illustrative Guardians; the legend says how many of the recorded
// fleet that is, so the drawing is never read as the whole fleet.
const fleetLegend = (() => {
  const legend = stage.querySelector(".stage-legend");
  if (!legend) return undefined;
  const entry = document.createElement("span");
  entry.className = "legend-fleet";
  const swatch = document.createElement("i");
  swatch.style.background = "#dfe6dc";
  entry.append(swatch, document.createTextNode(""));
  entry.style.display = "none";
  legend.append(entry);
  return entry;
})();
// A stage too narrow for the legend moves the key into the caption below it, so that key carries
// the count too while the Fleet view is on, and returns to its own words when it is off.
const sceneKey = root.querySelector("[data-scene-key]");
const sceneKeyText = sceneKey?.textContent ?? "";
const syncFleetLegend = () => {
  const recorded = fleetEvidence?.summary?.devices;
  const count = Number.isInteger(recorded) ? `${fleetDrones.length} of ${recorded} Guardians drawn` : "";
  if (sceneKey) sceneKey.textContent = fleetMode && count ? `${sceneKeyText}Fleet view: ${count}. ` : sceneKeyText;
  if (!fleetLegend) return;
  fleetLegend.style.display = fleetMode ? "" : "none";
  fleetLegend.lastChild.textContent = count || "Illustrative Guardians";
};

const setFleetMode = (enabled) => {
  if (!fleetEvidence) return;
  fleetMode = enabled;
  syncFleetLegend();
  if (enabled) root.querySelector("#fleet-evidence").open = true;
  // A toggle keeps one name; aria-pressed alone carries whether the Fleet view is on.
  fleetButton.setAttribute("aria-pressed", String(fleetMode));
  root.querySelector(".fleet-control-panel").classList.toggle("is-active", fleetMode);
  if (!fleetMode) for (const guardian of fleetDrones) guardian.visible = false;
  scheduleAnimation();
};

let operatorTourIndex = 0;

const syncOperatorTourURL = (step) => {
  if (initialParameters.get("embed") === "1") return;
  const parameters = new URLSearchParams(window.location.search);
  parameters.set("tour", "1");
  parameters.set("step", step.id);
  parameters.delete("scenario");
  parameters.delete("resilience");
  if (step.resilience) parameters.set("resilience", step.resilience);
  else parameters.set("scenario", step.scenario);
  if (step.fleet) parameters.set("fleet", "1");
  else parameters.delete("fleet");
  window.history.replaceState(null, "", `${window.location.pathname}?${parameters.toString()}${window.location.hash}`);
};

const showOperatorTourStep = (index) => {
  if (!rendererOperational) return;
  operatorTourIndex = Math.max(0, Math.min(index, operatorTourSteps.length - 1));
  const step = operatorTourSteps[operatorTourIndex];
  if (step.fleet) root.querySelector("#fleet-evidence").open = true;
  if (step.resilience) selectResilienceScenario(step.resilience);
  else {
    leaveResilienceMode();
    selectScenario(step.scenario, { revealButton: false });
  }
  setFleetMode(step.fleet);
  tourFields.position.textContent = `Step ${operatorTourIndex + 1} of ${operatorTourSteps.length}`;
  tourFields.progress.style.transform = `scaleX(${(operatorTourIndex + 1) / operatorTourSteps.length})`;
  tourFields.title.textContent = step.title;
  tourFields.summary.textContent = step.summary;
  tourFields.proof.textContent = step.proof;
  // Previous disables itself on the first step; hand focus to Next rather than the page body.
  if (operatorTourIndex === 0) disableKeepingFocus(tourActions.previous, tourActions.next);
  else tourActions.previous.disabled = false;
  tourActions.next.textContent = operatorTourIndex === operatorTourSteps.length - 1 ? "Finish tour" : "Next proof";
  root.dataset.operatorTourStep = step.id;
  syncOperatorTourURL(step);
};

// The tour card sits directly above the stage, so putting the card at the top of the window shows
// the step and the scene it describes together, and never cuts into the step's own words.
const tourScrollTarget = () => Math.max(0, operatorTour.getBoundingClientRect().top + window.scrollY - 16);

// Stepping through the tour keeps the stage for the new step on screen with the tour controls.
const keepTourStageInView = () => {
  const stageBox = stage.getBoundingClientRect();
  if (stageBox.top >= 0 && stageBox.bottom <= window.innerHeight) return;
  window.scrollTo({ top: tourScrollTarget(), behavior: reduceMotion ? "instant" : "smooth" });
};

const revealOperatorTour = ({ onlyIfUntouched = false } = {}) => {
  if (initialParameters.get("embed") === "1") return;
  const focusUntouched = !document.activeElement || document.activeElement === document.body || document.activeElement === root;
  // A landing from a tour link scrolls only if the visitor has not moved on: the page is still at
  // the top, or still at the workbench anchor the link itself targeted.
  const atLandingAnchor = window.location.hash === `#${root.id}` && Math.abs(root.getBoundingClientRect().top) < 80;
  if (onlyIfUntouched && (!focusUntouched || (window.scrollY > 40 && !atLandingAnchor))) return;
  const bottomVisible = operatorTour.getBoundingClientRect().bottom <= window.innerHeight;
  const stageVisible = stage.getBoundingClientRect().bottom <= window.innerHeight;
  if (onlyIfUntouched || operatorTour.getBoundingClientRect().top < 0 || !bottomVisible || !stageVisible) {
    window.scrollTo({ top: tourScrollTarget(), behavior: reduceMotion ? "instant" : "smooth" });
  }
  const title = tourFields.title;
  if (title) {
    title.tabIndex = -1;
    focusWithoutScroll(title);
  }
};

const openOperatorTour = (requestedStep, { reveal = "focus" } = {}) => {
  if (!rendererOperational) return;
  const requestedIndex = operatorTourSteps.findIndex(({ id }) => id === requestedStep);
  operatorTour.hidden = false;
  // The trigger keeps its name; aria-expanded carries whether the tour is open.
  tourButton.setAttribute("aria-expanded", "true");
  showOperatorTourStep(requestedIndex >= 0 ? requestedIndex : 0);
  if (reveal === "focus") revealOperatorTour();
  else if (reveal === "landing") revealOperatorTour({ onlyIfUntouched: true });
};

const closeOperatorTour = (options = {}) => {
  const restoreFocus = options?.restoreFocus !== false;
  const shouldRestoreFocus = restoreFocus && operatorTour.contains(document.activeElement);
  operatorTour.hidden = true;
  tourButton.setAttribute("aria-expanded", "false");
  delete root.dataset.operatorTourStep;
  if (initialParameters.get("embed") !== "1") {
    const parameters = new URLSearchParams(window.location.search);
    parameters.delete("tour");
    parameters.delete("step");
    window.history.replaceState(null, "", `${window.location.pathname}${parameters.size ? `?${parameters}` : ""}${window.location.hash}`);
  }
  if (shouldRestoreFocus) focusWithoutScroll(tourButton);
};

// Record a visitor's own selection in the address bar so it can be shared and survives a
// reload. The tour's parameters are removed because the tour no longer describes the scene.
const syncSelectionURL = () => {
  if (initialParameters.get("embed") === "1") return;
  const parameters = new URLSearchParams(window.location.search);
  for (const key of ["tour", "step", "scenario", "resilience", "fleet"]) parameters.delete(key);
  if (resilienceMode && selectedResilience) parameters.set("resilience", selectedResilience.id);
  else parameters.set("scenario", selectedScenario);
  if (fleetMode) parameters.set("fleet", "1");
  window.history.replaceState(null, "", `${window.location.pathname}?${parameters.toString()}${window.location.hash}`);
};

// Picking a scenario or fault by hand leaves the scripted tour, whose card would otherwise keep
// describing a step that is no longer on screen.
const leaveOperatorTour = () => {
  if (!operatorTour.hidden) closeOperatorTour({ restoreFocus: false });
};

const formationForward = new THREE.Vector3();
const lateral = new THREE.Vector3();
// Formation geometry in scene units. A scaled Guardian spans about 1.6 units across its rotor
// guards, so 2.2 units between rows and 3.4 between wingmen leave clear air between every pair.
const FLEET_ROW_SPACING = 2.2;
const FLEET_LATERAL_SPACING = 1.7;
const FLEET_ROW_RISE = 0.45;
// A Guardian hangs about 0.3 units below its centre; keep that clear of the highest roof.
const FLEET_ROOF_CLEARANCE = Math.max(...BUILDING_SPECS.map(({ visibleBounds }) => visibleBounds.maxY)) + 0.5;
// The model's nose is local +x, so its yaw turns +x onto the horizontal direction of travel.
const headingFor = (tangent) => Math.atan2(-tangent.z, tangent.x);

const update = (delta, elapsed) => {
  if (!currentReceipt) return;
  const presentation = scenarioPresentation[selectedScenario];
  const curve = curves[selectedScenario];
  // Under reduced motion Play jumps between states on a timer; the route is never flown.
  if (playing && !reduceMotion && progress < presentation.stop) progress = Math.min(presentation.stop, progress + delta * 0.085);
  const point = curve.getPointAt(progress);
  const tangent = curve.getTangentAt(Math.min(progress, 1));
  drone.position.copy(point);
  droneAnchor.copy(point);
  if (playing && !reduceMotion) drone.position.y += Math.sin(elapsed * 0.004) * 0.045;
  drone.rotation.y = headingFor(tangent);
  // Holding against the recorded wind, the drone pitches its nose into the headwind.
  const windPitch = selectedScenario === "weather" ? -0.14 : 0;
  drone.rotation.z = windPitch;

  // The plumb line runs from the ground mark up to the underside of the lead drone.
  droneTether.visible = true;
  droneTether.position.set(point.x, 0.09, point.z);
  droneTether.userData.line.scale.y = Math.max(0.1, point.y - 0.4);
  droneTether.userData.line.position.y = droneTether.userData.line.scale.y / 2;

  // Fleet Guardians hold a rigid V behind the lead in its heading frame. Each row flies in its
  // own altitude band above the tallest roof, and rows are spaced wider than a Guardian, so no
  // two drones, and no drone and roof, can meet whatever the route does.
  formationForward.set(tangent.x, 0, tangent.z);
  if (formationForward.lengthSq() < 1e-6) formationForward.set(1, 0, 0);
  formationForward.normalize();
  lateral.set(-formationForward.z, 0, formationForward.x);
  const formationHeading = headingFor(formationForward);
  const formationBase = Math.max(point.y, FLEET_ROOF_CLEARANCE);
  for (let index = 0; index < fleetDrones.length; index += 1) {
    const guardian = fleetDrones[index];
    guardian.visible = fleetMode;
    if (!fleetMode) continue;
    const row = Math.floor(index / 2) + 1;
    const side = index % 2 === 0 ? -1 : 1;
    guardian.position.copy(point)
      .addScaledVector(formationForward, -row * FLEET_ROW_SPACING)
      .addScaledVector(lateral, side * row * FLEET_LATERAL_SPACING);
    guardian.position.y = formationBase + FLEET_ROW_RISE * row;
    if (playing && !reduceMotion) guardian.position.y += Math.sin(elapsed * 0.003 + index) * 0.04;
    guardian.rotation.y = formationHeading;
    guardian.rotation.z = windPitch;
  }
  if (playing && !reduceMotion) {
    for (const rotor of leadRotors) rotor.rotation.y += delta * 22;
    if (fleetMode) for (const rotor of fleetRotors) rotor.rotation.y += delta * 22;
  }
  if (playing && !reduceMotion) ambientClouds.position.x = Math.sin(elapsed * 0.00008) * 0.55;
  if (weatherGroup.visible && playing && !reduceMotion) {
    const { minX, maxX } = windStreaks.userData.span;
    const span = maxX - minX;
    const positions = windStreaks.geometry.attributes.position;
    for (let index = 0; index < positions.count; index += 2) {
      const shift = delta * 9;
      let start = positions.getX(index) - shift;
      let end = positions.getX(index + 1) - shift;
      if (end < minX) {
        start += span;
        end += span;
      }
      positions.setX(index, start);
      positions.setX(index + 1, end);
    }
    positions.needsUpdate = true;
    weatherClouds.position.x -= delta * 1.6;
    if (weatherClouds.position.x < -8) weatherClouds.position.x += 16;
  }

  if (resilienceMode) return;

  const triggered = progress >= presentation.stop;
  if (triggered && !currentReceipt.allowed) {
    deniedTime += delta;
    setEnvelopeHeld(true);
    if (decisionCode.textContent !== currentReceipt.code) setDecision(currentReceipt, presentation, true);
    // Pulse the hold briefly, then let the render loop go idle on the persistent hold colour.
    if (playing && (reduceMotion || deniedTime > 3)) setPlaying(false);
    bounderEnvelope.scale.setScalar(playing && !reduceMotion ? 1 + Math.sin(deniedTime * 7) * 0.13 : 1);
  } else if (triggered && currentReceipt.allowed) {
    if (decisionCode.textContent !== currentReceipt.code) setDecision(currentReceipt, presentation, true);
    if (playing) setPlaying(false);
  }
};

// Marker labels keep a constant on-screen height: the sprite scale is the fraction of the
// stage height the label should fill, converted through the camera's vertical field of view.
// The text itself is redrawn only when its size in device pixels, or its font, has changed.
let labelPixels = 0;
const layoutWorldLabels = (stageHeight, { redraw = false } = {}) => {
  const ratio = renderer.getPixelRatio();
  const pixels = Math.round((stageHeight < 320 ? 22 : 26) * ratio);
  if (redraw || pixels !== labelPixels) drawWorldLabels(pixels);
  labelPixels = pixels;
  const scaleY = 2 * (pixels / ratio / Math.max(stageHeight, 1)) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  for (const sprite of worldLabels) sprite.scale.set(scaleY * sprite.userData.aspect, scaleY, 1);
};

// The status badge (top) and legend (bottom) sit over the scene. Shift the projection so the
// camera's aim lands in the middle of the band they leave clear, at every stage size, instead
// of under an overlay. Presentation only: the camera pose itself is unchanged.
const stageStatus = stage.querySelector(".stage-status");
const stageLegend = stage.querySelector(".stage-legend");
const overlayVisible = (element) => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== "hidden");
const updateViewOffset = (width, height) => {
  const stageTop = stage.getBoundingClientRect().top;
  const clearTop = overlayVisible(stageStatus) ? Math.max(0, stageStatus.getBoundingClientRect().bottom - stageTop) : 0;
  const clearBottom = overlayVisible(stageLegend) ? Math.min(height, stageLegend.getBoundingClientRect().top - stageTop) : height;
  const shift = Math.round(height / 2 - (clearTop + clearBottom) / 2);
  if (!shift || clearBottom - clearTop < height * 0.4) camera.clearViewOffset();
  else camera.setViewOffset(width, height, 0, shift, width, height);
  stage.dataset.viewOffset = String(shift);
};

// Reassigning the canvas size clears its drawing buffer even when the size is unchanged, and
// frames are drawn on demand, so a stray resize could leave the stage blank until the next
// interaction. The size is applied only when it really changes, and a real change is redrawn
// in the same call. The projection is still refreshed every time: the observer also fires when
// the badge or legend changes height, which moves the clear band updateViewOffset aims into.
let appliedSize = "";
const resize = () => {
  if (!rendererOperational) return;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (width <= 0 || height <= 0) return;
  const pixelRatio = pixelRatioFor(width, height);
  if (pixelRatio !== renderer.getPixelRatio()) renderer.setPixelRatio(pixelRatio);
  const size = `${width}x${height}@${pixelRatio}`;
  const sizeChanged = size !== appliedSize;
  if (sizeChanged) {
    renderer.setSize(width, height, false);
    // Nothing is drawn before start-up settles, so a size applied before then does not count as
    // drawn: the first settled pass fills the buffer even while the stage is off screen, and the
    // stage never scrolls into view empty.
    appliedSize = bootstrapSettled ? size : "";
  }
  camera.aspect = width / height;
  updateViewOffset(width, height);
  camera.updateProjectionMatrix();
  layoutWorldLabels(height);
  camera.updateMatrixWorld();
  placeWorldLabels(camera);
  if (sizeChanged && bootstrapSettled) {
    try {
      renderer.render(scene, camera);
      stage.dataset.renderFrames = String(Number(stage.dataset.renderFrames ?? 0) + 1);
    } catch (error) {
      console.error("Bounder WebGL rendering stopped", error);
      handleWebGLRuntimeFailure({ terminal: true });
      return;
    }
  }
  scheduleAnimation();
};

// Verification instrumentation, only with the explicit ?audit=1 opt-in: the last frame's draw
// calls (shadow pass included) and triangles, and the camera angles.
const sceneAuditRequested = initialParameters.get("audit") === "1";
if (sceneAuditRequested) renderer.info.autoReset = false;
const auditOffset = new THREE.Vector3();
const recordAuditFrame = () => {
  stage.dataset.drawCalls = String(renderer.info.render.calls);
  stage.dataset.triangles = String(renderer.info.render.triangles);
  auditOffset.copy(camera.position).sub(controls.target);
  stage.dataset.cameraPolar = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(auditOffset.y / auditOffset.length(), -1, 1))).toFixed(2);
  stage.dataset.cameraAzimuth = THREE.MathUtils.radToDeg(Math.atan2(auditOffset.x, auditOffset.z)).toFixed(2);
  stage.dataset.cameraDistance = auditOffset.length().toFixed(2);
};

const animate = (time) => {
  animationFrame = undefined;
  if (!rendererOperational) {
    stage.dataset.animationState = "unavailable";
    return;
  }
  if (document.hidden) {
    stage.dataset.animationState = "hidden";
    return;
  }
  // Frames are rendered on demand at full rate: while a flight plays, while a key is held, while
  // the camera moves, and once after any state change. Reduced motion removes the autonomous
  // motion (flight, bobbing, rotor spin, pulses, camera glides); it never slows user input.
  const delta = Math.min((time - lastTime) / 1000 || 0, 0.05);
  lastTime = time;
  try {
    update(delta, time);
    followDroneStep();
    updateCameraNavigation(delta);
    const tweening = stepCameraTween(time);
    const cameraChanged = controls.update();
    camera.updateMatrixWorld();
    placeWorldLabels(camera);
    // three.js resets renderer.info after its shadow pass; under audit, reset it here instead so
    // the recorded count includes the shadow-caster draws.
    if (sceneAuditRequested) renderer.info.reset();
    renderer.render(scene, camera);
    stage.dataset.renderFrames = String(Number(stage.dataset.renderFrames ?? 0) + 1);
    if (sceneAuditRequested) recordAuditFrame();
    if ((playing && !reduceMotion) || pressedNavigationKeys.size || cameraChanged || tweening) scheduleAnimation();
    else if (animationFrame === undefined) stage.dataset.animationState = "idle";
  } catch (error) {
    console.error("Bounder WebGL rendering stopped", error);
    handleWebGLRuntimeFailure({ terminal: true });
    return;
  }
};

const scheduleAnimation = () => {
  if (animationFrame === undefined && rendererOperational && bootstrapSettled && !document.hidden && stageVisible && !stage.classList.contains("is-explaining")) {
    animationFrame = requestAnimationFrame(animate);
    stage.dataset.animationState = "scheduled";
  }
};

const stopAnimation = (state = "stopped") => {
  if (animationFrame !== undefined) cancelAnimationFrame(animationFrame);
  animationFrame = undefined;
  stage.dataset.animationState = state;
};

const qualityControl = root.querySelector("select[data-render-quality]");
const webglFallbackMessage = stage.querySelector(".webgl-fallback");
const webglFallbackDefaultText = webglFallbackMessage?.textContent ?? "";
let rendererTerminal = false;

// A lost or failed renderer fails closed: the scene hides, playback and every scene-dependent
// control stop, and the panel states that no command authority exists. Recorded receipts stay
// inspectable through the scenario buttons, which only update the DOM panel. A lost context is
// kept intact (three.js restores it); only a terminal failure disposes the renderer.
const handleWebGLRuntimeFailure = ({ terminal = false } = {}) => {
  if (terminal) rendererTerminal = true;
  if (!rendererOperational) {
    if (terminal) {
      controls.dispose();
      releaseCanvasInput();
      renderer.dispose();
    }
    return;
  }
  const focusedElement = document.activeElement;
  const shouldMoveFocus = focusedElement instanceof Element && (
    focusedElement === canvas ||
    operatorTour.contains(focusedElement) ||
    focusedElement.matches("[data-action='play'], [data-action='fleet'], [data-action='tour'], [data-camera], select[data-render-quality], [data-resilience-action], [data-resilience-scrubber], .resilience-scenario")
  );
  rendererOperational = false;
  cameraTween = undefined;
  stopAnimation("unavailable");
  controls.enabled = false;
  for (const button of root.querySelectorAll("[data-camera]")) button.disabled = true;
  qualityControl.disabled = true;
  if (terminal) {
    // Release the input surface. controls.dispose() removes the canvas pointer/wheel/contextmenu
    // listeners and the capturing document keydown, and restores touch-action to auto, so the dead
    // canvas stops swallowing touch scrolling and keyboard input while the page says it is paused.
    controls.dispose();
    releaseCanvasInput();
    renderer.dispose();
  }
  setPlaying(false);
  releaseNavigationKeys();
  clearResilienceTransport();
  playButton.disabled = true;
  fleetButton.disabled = true;
  tourButton.disabled = true;
  setScenarioControlsEnabled(receiptsByScenario.size > 0);
  for (const button of root.querySelectorAll("[data-scenario]")) button.setAttribute("aria-pressed", "false");
  setResilienceControlsEnabled(false);
  closeOperatorTour({ restoreFocus: false });
  stage.classList.remove("is-ready");
  stage.classList.add("is-unavailable");
  stage.dataset.webgl = terminal ? "runtime-error" : "context-lost";
  stage.dataset.failClosed = "true";
  if (webglFallbackMessage) {
    webglFallbackMessage.textContent = terminal
      ? "The 3D view stopped. Recorded receipts remain available from the scenario buttons; reload the page to restart the scene."
      : "The 3D view was interrupted and will resume if the browser restores it. Recorded receipts remain available from the scenario buttons.";
  }
  // The failure is this page's own, so no recorded receipt stays named as its source.
  receiptSource.textContent = "3D view unavailable";
  for (const field of Object.values(receiptFields)) field.textContent = "Unavailable";
  phaseElement.textContent = "Simulation paused";
  statusCode.textContent = "renderer_unavailable";
  outcomeElement.textContent = "Unavailable";
  delete outcomeElement.dataset.outcome;
  showDecisionCode("renderer_unavailable");
  reasonElement.textContent = terminal
    ? "The 3D renderer stopped. Bounder retained no command authority."
    : "The rendering context was lost. Bounder retained no command authority.";
  adapterOutput.textContent = "No command authority";
  setRulesUnavailable();
  if (shouldMoveFocus) focusWithoutScroll(receiptSummary);
};

const recoverRenderer = () => {
  // A restored context has a fresh drawing buffer: apply the size again and redraw.
  appliedSize = "";
  if (rendererOperational || rendererTerminal) return;
  rendererOperational = true;
  controls.enabled = true;
  for (const button of root.querySelectorAll("[data-camera]")) button.disabled = false;
  qualityControl.disabled = false;
  stage.classList.remove("is-unavailable");
  stage.classList.add("is-ready");
  stage.dataset.webgl = "ready";
  if (webglFallbackMessage) webglFallbackMessage.textContent = webglFallbackDefaultText;
  const receiptsReady = receiptsByScenario.size > 0;
  if (receiptsReady) {
    delete stage.dataset.failClosed;
    playButton.disabled = false;
    setScenarioControlsEnabled(true);
  }
  if (receiptsReady && fleetEvidence) {
    fleetButton.disabled = false;
    tourButton.disabled = false;
    setResilienceControlsEnabled(true);
  }
  if (resilienceMode && selectedResilience) selectResilienceScenario(selectedResilience.id);
  else if (currentReceipt) selectScenario(selectedScenario, { camera: "none" });
  // The context can be lost before the first scenario is drawn; start where the page would have.
  else if (receiptsReady) selectScenario(startingScenario, { camera: "cut" });
  else if (bootstrapSettled) showReceiptLoadFailure();
  if (requestedViewPending) openRequestedView();
  lastTime = 0;
  resize();
  scheduleAnimation();
};

// Fault replay is open while a fault drives the scene, so handing the scene to a scenario closes
// it rather than leaving a fault's details and controls beside a scene they no longer describe.
const leaveResilienceMode = () => {
  const faultWasShown = resilienceMode;
  clearResilienceTransport();
  resilienceMode = false;
  selectedResilience = undefined;
  markAffectedGuardians("");
  for (const button of resilienceScenarios.querySelectorAll("button")) button.setAttribute("aria-pressed", "false");
  setResilienceControlsEnabled(Boolean(fleetEvidence));
  if (faultWasShown) root.querySelector("#fault-replay").open = false;
  playButton.disabled = !rendererOperational;
};

for (const button of root.querySelectorAll("[data-scenario]")) {
  button.addEventListener("click", () => {
    userSelectedScenario = true;
    leaveOperatorTour();
    leaveResilienceMode();
    // With the renderer lost this only updates the receipt panel; the hidden scene is redrawn
    // from the same state if the browser restores the context.
    selectScenario(button.dataset.scenario);
    syncSelectionURL();
  });
}

let reducedMotionPlayToken = 0;
playButton.addEventListener("click", () => {
  if (!rendererOperational || !currentReceipt) return;
  userSelectedScenario = true;
  const presentation = scenarioPresentation[selectedScenario];
  if (!playing && progress >= presentation.stop) {
    progress = 0;
    deniedTime = 0;
    setEnvelopeHeld(false);
    setDecision(currentReceipt, presentation, false);
  }
  setPlaying(!playing);
  if (playing && reduceMotion) {
    // Reduced motion: no flight. Show the start state, then jump to the recorded decision.
    const token = ++reducedMotionPlayToken;
    const scenarioAtStart = selectedScenario;
    window.setTimeout(() => {
      if (!playing || token !== reducedMotionPlayToken || selectedScenario !== scenarioAtStart || !currentReceipt) return;
      progress = presentation.stop;
      deniedTime = 0;
      setDecision(currentReceipt, presentation, true);
      setEnvelopeHeld(!currentReceipt.allowed);
      setPlaying(false);
      scheduleAnimation();
    }, 1200);
  }
  scheduleAnimation();
});
fleetButton.addEventListener("click", () => {
  if (!fleetEvidence) return;
  userSelectedScenario = true;
  setFleetMode(!fleetMode);
  if (operatorTour.hidden) syncSelectionURL();
});
tourButton.addEventListener("click", () => operatorTour.hidden ? openOperatorTour() : closeOperatorTour());
operatorTour.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || operatorTour.hidden) return;
  event.preventDefault();
  closeOperatorTour();
});
tourActions.previous.addEventListener("click", () => {
  showOperatorTourStep(operatorTourIndex - 1);
  keepTourStageInView();
});
tourActions.next.addEventListener("click", () => {
  if (operatorTourIndex === operatorTourSteps.length - 1) closeOperatorTour();
  else {
    showOperatorTourStep(operatorTourIndex + 1);
    keepTourStageInView();
  }
});
tourActions.close.addEventListener("click", closeOperatorTour);
resilienceActions.run.addEventListener("click", runResilience);
resilienceActions.pause.addEventListener("click", () => {
  clearResilienceTransport();
  resilienceFields.transport.textContent = "Paused";
  // Every other change reaches a screen reader through the decision panel; a pause changes no
  // decision, so it is announced here.
  if (sceneAnnouncer) sceneAnnouncer.textContent = "Fault replay paused.";
});
resilienceActions.step.addEventListener("click", () => {
  if (!selectedResilience) return;
  clearResilienceTransport();
  const next = Math.min(resilienceCursor + 1, selectedResilience.events.length - 1);
  applyResilienceEvent(selectedResilience.events[next]);
});
resilienceActions.reset.addEventListener("click", resetResilience);
resilienceScrubber.addEventListener("input", () => {
  if (!selectedResilience) return;
  clearResilienceTransport();
  const time = Number(resilienceScrubber.value);
  const index = selectedResilience.events.findLastIndex((event) => event.at_ms <= time);
  if (index >= 0) applyResilienceEvent(selectedResilience.events[index]);
  else resetResilience();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    setPlaying(false);
    pressedNavigationKeys.clear();
    syncNavigationState();
    const resilienceActive = resilienceTimers.length > 0 || Boolean(resilienceSource);
    clearResilienceTransport();
    if (selectedResilience && resilienceActive) resilienceFields.transport.textContent = "Paused while this page is hidden";
    stopAnimation("hidden");
  } else {
    lastTime = 0;
    scheduleAnimation();
  }
});
canvas.addEventListener("webglcontextlost", (event) => {
  // preventDefault lets the browser restore the context; three.js re-initialises its GL state.
  event.preventDefault();
  handleWebGLRuntimeFailure();
});
canvas.addEventListener("webglcontextrestored", () => {
  // Wait for three.js's own restore handler, registered first, to rebuild its GL state.
  window.setTimeout(recoverRenderer, 0);
});
const stageResizeObserver = new ResizeObserver(resize);
for (const element of [stage, stageStatus, stageLegend]) if (element) stageResizeObserver.observe(element);

// Scenario buttons only change the receipt panel and the scene state, so they stay usable for
// recorded receipts while the renderer is lost.
const setScenarioControlsEnabled = (enabled) => {
  const available = Boolean(enabled);
  for (const button of root.querySelectorAll("[data-scenario]")) {
    button.disabled = !available;
    if (!available) button.setAttribute("aria-pressed", "false");
  }
};

const setResilienceControlsEnabled = (enabled) => {
  const available = Boolean(enabled) && rendererOperational;
  for (const button of resilienceScenarios.querySelectorAll("button")) button.disabled = !available;
  // The transport acts on the chosen fault; with none chosen there is nothing for it to run.
  const armed = available && Boolean(selectedResilience);
  for (const [name, control] of Object.entries(resilienceActions)) control.disabled = !armed || name === "pause";
  resilienceScrubber.disabled = !armed;
};

const setRulesUnavailable = () => {
  for (const item of root.querySelectorAll(".rule-stack li")) {
    // Neutral, never the pass colour: nothing was evaluated.
    item.classList.remove("is-failed", "is-monitoring", "is-pass");
    item.classList.add("is-unavailable");
    item.querySelector("strong").textContent = "UNAVAILABLE";
  }
};

const showReceiptLoadFailure = () => {
  setPlaying(false);
  playButton.disabled = true;
  fleetButton.disabled = true;
  tourButton.disabled = true;
  setScenarioControlsEnabled(false);
  setResilienceControlsEnabled(false);
  stage.dataset.receiptsReady = "false";
  stage.dataset.failClosed = "true";
  receiptSource.textContent = "Receipt fixture unavailable";
  for (const field of Object.values(receiptFields)) field.textContent = "Unavailable";
  phaseElement.textContent = "Simulation paused";
  statusCode.textContent = "fixture_unavailable";
  outcomeElement.textContent = "Unavailable";
  delete outcomeElement.dataset.outcome;
  showDecisionCode("fixture_unavailable");
  reasonElement.textContent = "The recorded interlock receipt bundle could not be loaded or validated. The simulation remains paused.";
  adapterOutput.textContent = "No command authority";
  setRulesUnavailable();
};

const showFleetLoadFailure = () => {
  stage.dataset.fleetReady = "false";
  fleetButton.disabled = true;
  tourButton.disabled = true;
  setResilienceControlsEnabled(false);
  resilienceLab.hidden = true;
  fleetSource.textContent = "Fleet evidence unavailable · the recorded receipts remain available";
  fleetSource.dataset.source = "unavailable";
  for (const field of Object.values(fleetFields)) {
    field.textContent = "Unavailable";
    field.removeAttribute("title");
  }
  // Fault replay needs the Fleet evidence; say so instead of opening onto an empty panel.
  const faultReplay = root.querySelector("#fault-replay");
  // The page's own note already covers a failed load and carries the download link to the
  // recorded timelines, the visitor's remaining route to them; only unhide it. Write copy only
  // into a note this controller had to create itself.
  let note = faultReplay?.querySelector("[data-resilience-unavailable]");
  if (faultReplay && !note) {
    note = document.createElement("p");
    note.className = "evidence-unavailable";
    note.dataset.resilienceUnavailable = "";
    note.textContent = "Fault replay is unavailable because the recorded Fleet evidence could not be loaded. Scenario receipts remain available above.";
    faultReplay.append(note);
  }
  if (note) note.hidden = false;
};

const showBootstrapFailure = () => {
  showReceiptLoadFailure();
  showFleetLoadFailure();
  receiptSource.textContent = "Simulator initialisation unavailable";
  statusCode.textContent = "bootstrap_unavailable";
  showDecisionCode("bootstrap_unavailable");
  reasonElement.textContent = "The simulation could not initialise and remains paused.";
};

// What a link asks for beyond its scenario: the tour, a fault or the Fleet view. If the context is
// lost while the page loads, the request waits for the browser to restore the scene.
let requestedViewPending = false;
const openRequestedView = () => {
  requestedViewPending = !rendererOperational;
  if (requestedViewPending) return;
  const requestedResilience = initialParameters.get("resilience");
  if (userSelectedScenario) {
    // The visitor chose a scenario, fault or Play while Fleet evidence loaded; keep it.
    if (initialParameters.get("fleet") === "1" && !fleetMode) setFleetMode(true);
  } else if (initialParameters.get("tour") === "1") {
    openOperatorTour(initialParameters.get("step"), { reveal: "landing" });
  } else if (fleetEvidence.resilience.scenarios.some(({ id }) => id === requestedResilience)) {
    selectResilienceScenario(requestedResilience);
    setFleetMode(initialParameters.get("fleet") === "1");
  } else if (expectedScenarioIDs.includes(requestedScenario)) {
    setFleetMode(initialParameters.get("fleet") === "1");
  } else {
    setFleetMode(initialParameters.get("fleet") === "1");
    if (root.querySelector("#fault-replay").open) selectResilienceScenario(fleetEvidence.resilience.scenarios[0].id);
  }
};

const bootstrap = async () => {
  stage.dataset.receiptsReady = "false";
  stage.dataset.fleetReady = "false";
  playButton.disabled = true;
  fleetButton.disabled = true;
  tourButton.disabled = true;
  setScenarioControlsEnabled(false);
  setResilienceControlsEnabled(false);

  try {
    const settle = (promise) => promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
    const receiptTask = settle(loadReceiptBundle());
    const fleetTask = settle(loadFleetEvidence());
    const requestedResilience = initialParameters.get("resilience");

    const receiptResult = await receiptTask;
    const receiptReady = receiptResult.ok;
    if (receiptReady && rendererOperational) {
      setScenarioControlsEnabled(true);
      playButton.disabled = false;
      selectScenario(startingScenario, { camera: "cut" });
      // A shared scenario or fault link lands on the workspace, unless the visitor has already
      // scrolled or moved focus.
      if ((requestedScenario || requestedResilience) && initialParameters.get("tour") !== "1" && initialParameters.get("embed") !== "1") {
        const workspace = root.querySelector("#scenario-workspace") ?? stage;
        const untouched = window.scrollY <= 40 && (!document.activeElement || document.activeElement === document.body);
        if (untouched) window.scrollTo({ top: Math.max(0, workspace.getBoundingClientRect().top + window.scrollY - 16), behavior: "instant" });
      }
    } else if (receiptReady) {
      setScenarioControlsEnabled(true);
    } else if (!receiptReady) {
      console.warn("Bounder receipt bundle failed closed", receiptResult.error);
      showRoute(curves.safe);
      drone.position.copy(curves.safe.getPointAt(0));
      syncBoundaryLegend("");
      showReceiptLoadFailure();
    }

    const fleetResult = await fleetTask;
    const fleetReady = fleetResult.ok;
    if (!fleetReady) {
      console.warn("Bounder Fleet evidence is unavailable", fleetResult.error);
      showFleetLoadFailure();
    }

    if (receiptReady && fleetReady) {
      fleetButton.disabled = !rendererOperational;
      tourButton.disabled = !rendererOperational;
      setResilienceControlsEnabled(true);
      openRequestedView();
    }
  } catch (error) {
    console.error("Bounder simulator bootstrap failed closed", error);
    showBootstrapFailure();
  } finally {
    bootstrapSettled = true;
    resize();
    scheduleAnimation();
    // A layout change in the frames after bootstrap (fonts, the legend, a lazy embed settling)
    // is always followed by a draw.
    requestAnimationFrame(() => requestAnimationFrame(() => { lastTime = 0; scheduleAnimation(); }));
  }
};

const syncStageRendering = () => {
  if (!stageVisible || stage.classList.contains('is-explaining')) stopAnimation('offscreen');
  else { lastTime = 0; scheduleAnimation(); }
};
if (typeof IntersectionObserver === 'function') {
  const visibilityObserver = new IntersectionObserver((entries) => {
    // One callback can carry several changes, oldest first. Only the newest says where the stage
    // is now; reading the first left a stage that had just scrolled into view undrawn.
    stageVisible = entries.at(-1).isIntersecting;
    syncStageRendering();
  });
  visibilityObserver.observe(stage);
}
stage.addEventListener('viewchange', syncStageRendering);
controls.addEventListener('change', scheduleAnimation);
controls.addEventListener('start', interruptCameraTween);
document.fonts?.ready.then(() => {
  layoutWorldLabels(stage.clientHeight, { redraw: true });
  scheduleAnimation();
}).catch(() => {});

// These views change presentation only; they never change receipt inputs or outcomes.
const viewButtons = [...root.querySelectorAll('[data-camera]')];
const setCameraView = (view) => {
  if (!rendererOperational) return;
  setFollowDrone(view === 'focus');
  if (view === 'top') {
    moveCamera(new THREE.Vector3(0, 31, .1), new THREE.Vector3(0, 0, 0));
  } else if (view === 'focus') {
    moveCamera(droneAnchor.clone().add(FOCUS_OFFSET), droneAnchor.clone());
  } else {
    moveCamera(OVERVIEW_POSE.position, OVERVIEW_POSE.target);
  }
  stage.dataset.cameraView = view;
  viewButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.camera === view)));
};
viewButtons.forEach((button) => {
  button.disabled = false;
  button.addEventListener('click', () => setCameraView(button.dataset.camera));
});
qualityControl.addEventListener('change', () => {
  if (!rendererOperational) return;
  const low = qualityControl.value === 'low';
  lowPower = low;
  // Toggling only shadowMap.enabled leaves compiled shaders sampling a stale shadow map.
  // Changing the sun's castShadow changes the lights state, which recompiles every lit material
  // with or without shadows; marking every material for update makes that explicit.
  renderer.shadowMap.enabled = !low;
  sun.castShadow = !low;
  if (low && sun.shadow.map) {
    sun.shadow.map.dispose();
    sun.shadow.map = null;
  }
  renderer.shadowMap.needsUpdate = true;
  scene.traverse((object) => {
    for (const material of [object.material].flat()) if (material) material.needsUpdate = true;
  });
  stage.dataset.renderQuality = low ? 'low' : 'standard';
  resize();
});
// Apply the starting quality through the same handler a visitor's choice uses.
if (startingQualityReason) {
  stage.dataset.renderQualityReason = startingQualityReason;
  qualityControl.value = 'low';
  qualityControl.dispatchEvent(new Event('change'));
} else {
  stage.dataset.renderQuality = 'standard';
}
root.querySelector('#fault-replay').addEventListener('toggle', (event) => {
  if (!rendererOperational || !fleetEvidence || !receiptsByScenario.size) return;
  if (event.target.open && !resilienceMode) {
    leaveOperatorTour();
    selectResilienceScenario(selectedResilience?.id ?? fleetEvidence.resilience.scenarios[0].id);
    syncSelectionURL();
  } else if (!event.target.open && resilienceMode) {
    // Closing Fault replay hands the scene back to the scenario shown before it opened.
    leaveOperatorTour();
    leaveResilienceMode();
    selectScenario(scenarioBeforeResilience ?? "safe");
    syncSelectionURL();
  }
});

bootstrap().catch((error) => {
  console.error("Bounder simulator bootstrap could not fail closed", error);
});

import { isNb3AtlasRequested, loadNb3TownAtlas, shouldLoadNb3Atlas } from "./nb3-atlas-loader.js";

if (shouldLoadNb3Atlas({ startingQualityReason }) && isNb3AtlasRequested({ document, location: window.location, stage })) {
  loadNb3TownAtlas({
    THREE,
    scene,
    townBuildings,
    drone,
    fleetDrones,
    paintedWindowGlow,
    startingQualityReason,
    onApplied: () => {
      stage.dataset.nb3AtlasLoaded = "true";
      scheduleAnimation();
    }
  }).catch(() => {});
}
