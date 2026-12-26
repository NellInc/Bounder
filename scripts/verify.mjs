import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { DERIVATION_VERSION, PRODUCER_REPOSITORY, PUBLISHED_OUTPUTS, SHARED_CONTRACTS,
  validateRecordInventory, verifyRecordInventory } from "./verify-producer-derivation.mjs";
import { isMainModule, repositoryRoot } from "./lib/system-model.mjs";

export const CHECKOUT_INTEGRATION_LIMIT = Object.freeze({
  proof_class: "checkout_integration",
  reason: "outside this receipt, required separately by Site quality and Pages verification"
});

export const DEFAULT_VERIFICATION_PHASES = Object.freeze([
  Object.freeze({ id: "descriptor", command: "npm", args: ["run", "system:check"], timeout_ms: 60_000 }),
  Object.freeze({ id: "contracts", command: "npm", args: ["run", "test:observability"], timeout_ms: 180_000 }),
  Object.freeze({ id: "observability-performance", command: "npm", args: ["run", "benchmark:observability"], timeout_ms: 180_000 }),
  Object.freeze({ id: "unit-coverage", command: "npm", args: ["run", "test:coverage"], timeout_ms: 900_000 }),
  Object.freeze({ id: "publication-build", command: "npm", args: ["run", "build"], timeout_ms: 300_000 }),
  Object.freeze({ id: "browser", command: "npm", args: ["run", "test:browser"], timeout_ms: 1_200_000 }),
  Object.freeze({ id: "atlas", command: "npm", args: ["run", "test:atlas"], timeout_ms: 180_000 }),
  Object.freeze({ id: "design-lint", command: "node_modules/.bin/impeccable", args: ["detect", "."], timeout_ms: 300_000 }),
  Object.freeze({ id: "documentation", command: "npm", args: ["run", "docs:check"], timeout_ms: 60_000 })
]);

export const COMPLETE_VERIFICATION_CLAIMS = Object.freeze([
  "source_behavior", "browser_behavior", "publisher_integrity", "runtime_observability", "observability_performance"
]);
export const PRODUCER_VERIFICATION_CLAIMS = Object.freeze(["producer_derivation", "cross_repository_compatibility"]);

// Complete means every default phase ran, whatever else a caller added (verify:changed inserts
// producer derivation into the same list).
export function isCompletePhaseSet(phases) {
  const ids = new Set(phases.map(({ id }) => id));
  return DEFAULT_VERIFICATION_PHASES.every(({ id }) => ids.has(id));
}

// Inspection and sealing must agree about each recorded phase, including optional ones.
export function phaseFailure(records) {
  const ids = new Set();
  for (const phase of Array.isArray(records) ? records : []) {
    const id = phase?.id;
    if (typeof id !== "string" || !id || ids.has(id)) return "has an invalid or duplicate phase";
    ids.add(id);
    if (phase.exit_code !== 0 || phase.timed_out !== false || phase.signal) return `records a failed ${id} phase`;
  }
  const missing = DEFAULT_VERIFICATION_PHASES.find(({ id }) => !ids.has(id));
  return missing ? `did not run the ${missing.id} phase` : null;
}

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const FAILURE_LOG_TAIL_LINES = 60;

// CI runners discard the receipt directory with the job, so a failed phase must also surface
// the end of its own log on the runner's console or the failure is undiagnosable from outside.
export const FAILURE_EXCERPT_LINES = 24;
export const FAILURE_EXCERPT_LIMIT = 8;
export const FAILURE_STDERR_TAIL_LINES = 20;
export const LOG_STDERR_MARKER = "\n[stderr]\n";

// Node's test runner prints its summary and the coverage table last, and Playwright prints its
// failure details before the web server's access log, so the tail alone can hide which test
// failed. Pull every TAP `not ok` block and every Playwright failure heading forward, bounded so
// a mass failure cannot flood the console.
export function extractFailureExcerpts(log, { lines = FAILURE_EXCERPT_LINES, limit = FAILURE_EXCERPT_LIMIT } = {}) {
  const rows = log.split("\n");
  const excerpts = [];
  for (let index = 0; index < rows.length && excerpts.length < limit; index += 1) {
    if (!/^not ok \d+/.test(rows[index]) && !/^\s+\d+\) .+›/.test(rows[index]) && !/^::error /.test(rows[index])) continue;
    excerpts.push(rows.slice(index, index + lines).join("\n"));
    index += lines - 1;
  }
  return excerpts;
}

const tailOf = (text, lines) => {
  const trimmed = text.trimEnd();
  return trimmed ? trimmed.split("\n").slice(-lines) : [];
};

export function reportPhaseFailure(logger, phaseId, log, { lines = FAILURE_LOG_TAIL_LINES, stderrLines = FAILURE_STDERR_TAIL_LINES } = {}) {
  const marker = log.indexOf(LOG_STDERR_MARKER);
  const stdout = marker >= 0 ? log.slice(0, marker) : log;
  const stderr = marker >= 0 ? log.slice(marker + LOG_STDERR_MARKER.length) : "";
  const stdoutTail = tailOf(stdout, lines);
  const stderrTail = tailOf(stderr, stderrLines);
  const excerpts = extractFailureExcerpts(stdout);
  const sections = [`verify:${phaseId} failed; last ${stdoutTail.length || 1} stdout line(s):\n${stdoutTail.length ? stdoutTail.join("\n") : "(no output)"}`];
  if (stderrTail.length) sections.push(`verify:${phaseId} last ${stderrTail.length} stderr line(s):\n${stderrTail.join("\n")}`);
  if (excerpts.length) sections.push(`verify:${phaseId} failing test excerpt(s):\n${excerpts.join("\n---\n")}`);
  try {
    logger?.error?.(sections.join("\n"));
  } catch {
    // A broken diagnostic sink must not hide the failing phase status.
  }
}

function validatePhase(phase) {
  if (!phase || typeof phase !== "object" || !/^[a-z][a-z0-9-]*$/.test(phase.id) || typeof phase.command !== "string" || !Array.isArray(phase.args)) {
    throw new Error("verification phase is invalid");
  }
  if (!Number.isSafeInteger(phase.timeout_ms) || phase.timeout_ms < 1 || phase.timeout_ms > 7_200_000) {
    throw new Error(`verification phase timeout is invalid: ${phase.id}`);
  }
}

export const PHASE_KILL_ESCALATION_MS = 5_000;
export const FORWARDED_PHASE_SIGNALS = Object.freeze(["SIGINT", "SIGTERM"]);

const asBuffer = (chunk) => (Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));

export async function executeVerificationPhase(phase, {
  root = repositoryRoot,
  spawnImpl = spawn,
  clock = () => Date.now(),
  timers = globalThis,
  killImpl = (pid, signal) => process.kill(pid, signal),
  escalationMs = PHASE_KILL_ESCALATION_MS,
  processApi = process
} = {}) {
  validatePhase(phase);
  const started = clock();
  return new Promise((resolvePromise, rejectPromise) => {
    // Chunks are concatenated and decoded once. Decoding each Buffer independently turns any
    // multi-byte sequence that straddles a chunk boundary into U+FFFD, which would make the
    // log digests this receipt pins depend on stream chunking rather than on the phase output.
    const stdoutChunks = [];
    const stderrChunks = [];
    let timedOut = false;
    let settled = false;
    let escalation = null;
    const child = spawnImpl(phase.command, phase.args, {
      cwd: root,
      env: { ...process.env, CI: process.env.CI || "1" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true
    });
    // Every phase is a wrapper process (npm, node, a bin shim) around the work, so signalling
    // only the direct child leaves grandchildren alive holding the stdio pipes open and "close"
    // never fires. The child leads its own group, so signal the group and escalate to SIGKILL.
    const signalPhase = (signal) => {
      try {
        if (Number.isInteger(child.pid)) killImpl(-child.pid, signal);
        else child.kill?.(signal);
      } catch {
        try {
          child.kill?.(signal);
        } catch {
          // The phase already exited; nothing is left to signal.
        }
      }
    };
    const timeout = timers.setTimeout(() => {
      timedOut = true;
      signalPhase("SIGTERM");
      escalation = timers.setTimeout(() => signalPhase("SIGKILL"), escalationMs);
    }, phase.timeout_ms);
    // The phase runs in its own process group, so an interactive Ctrl-C reaches this runner but
    // not the work. Forwarding stops the phase, including the Playwright runner. Playwright starts
    // its web server in a separate session that a forwarded signal cannot reach; that server exits
    // through serve-site's parent watch (exitWithParent) once the runner is gone, not through the
    // forwarded signal.
    let forwarders = null;
    function stopForwarding() {
      if (!forwarders) return;
      for (const [signal, handler] of forwarders) processApi.off(signal, handler);
      forwarders = null;
    }
    forwarders = FORWARDED_PHASE_SIGNALS.map((signal) => [signal, () => {
      stopForwarding();
      signalPhase(signal);
      processApi.kill(processApi.pid, signal);
    }]);
    for (const [signal, handler] of forwarders) processApi.on(signal, handler);
    const clearTimers = () => {
      timers.clearTimeout(timeout);
      if (escalation !== null) timers.clearTimeout(escalation);
      stopForwarding();
    };
    child.stdout?.on("data", (chunk) => { stdoutChunks.push(asBuffer(chunk)); });
    child.stderr?.on("data", (chunk) => { stderrChunks.push(asBuffer(chunk)); });
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimers();
      rejectPromise(new Error(`verification phase ${phase.id} could not start: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolvePromise({
        exit_code: Number.isInteger(code) ? code : 1,
        signal: signal || null,
        timed_out: timedOut,
        duration_ms: Math.max(0, clock() - started),
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8")
      });
    });
  });
}

export const VERIFICATION_VERSION = "bounder-verification/v2";
export const NO_PRODUCER_RECEIPT_REASON = "no producer-derivation receipt is present";

// Detected drift, an unreadable receipt, and an absent run are three different provenance
// facts. Returning the distinguishing reason keeps the verification receipt from describing a
// caught drift with the same words it uses for a producer run that never happened.
export async function readProducerReceiptStatus(root, publisherCommit) {
  let producerReceipt, source;
  try {
    source = await readFile(join(root, "artifacts", "producer-derivation", "latest.json"));
    producerReceipt = JSON.parse(source.toString("utf8"));
  } catch (error) {
    const absent = error?.code === "ENOENT";
    return {
      present: false,
      producer_commits: [],
      reason: absent ? NO_PRODUCER_RECEIPT_REASON : `producer-derivation receipt could not be read: ${error.message}`
    };
  }
  try {
    const statement = producerReceipt?.producer_statement;
    const legacy = producerReceipt?.version === "bounder-producer-derivation-verification/v1";
    if (producerReceipt?.success !== true || (!legacy && producerReceipt.version !== DERIVATION_VERSION) ||
        statement?.version !== "bounder-evidence-provenance/v1") {
      throw new Error("producer receipt is not successful and complete");
    }
    const producer = statement.producer_source;
    const publisher = producerReceipt.publisher;
    if (!/^[a-f0-9]{40}$/u.test(producer?.commit) || producerReceipt.producer?.commit !== producer.commit ||
        producer.repository !== PRODUCER_REPOSITORY || producerReceipt.producer.repository !== PRODUCER_REPOSITORY ||
        producer.clean !== true || !/^[a-f0-9]{40}$/u.test(publisher?.commit) ||
        publisher.repository !== "https://github.com/NellInc/Bounder") {
      throw new Error("producer receipt source identity mismatch");
    }
    validateRecordInventory(statement.inputs, "producer inputs");
    validateRecordInventory(statement.outputs, "producer outputs");
    const outputs = statement.outputs.filter(({ path }) => path.startsWith("data/"));
    if (SHARED_CONTRACTS.some((name) => !statement.contracts.some(({ path }) => path === `schemas/${name}`)) ||
        PUBLISHED_OUTPUTS.some((name) => !outputs.some(({ path }) => path === name))) {
      throw new Error("producer receipt lacks required published records");
    }
    await verifyRecordInventory(root, statement.contracts, "producer contracts", "producer receipt drift");
    await verifyRecordInventory(root, outputs, "producer outputs", "producer receipt drift");
    const fresh = !legacy && publisher.commit === publisherCommit;
    return {
      present: true, producer_commits: fresh ? [producer.commit] : [],
      classification: fresh ? "fresh_derivation" : "equivalent_bytes",
      publisher_commit: publisher.commit, producer_commit: producer.commit, receipt_sha256: hash(source),
      reason: fresh ? null : legacy ? "legacy receipt did not verify declared inputs" : "derivation belongs to a different publisher commit"
    };
  } catch (error) {
    return { present: true, producer_commits: [], reason: error.message };
  }
}

export function hasFreshDerivation(candidate) {
  const status = candidate?.producer_receipt_status;
  return candidate?.dirty === false && status?.present === true && status.classification === "fresh_derivation" &&
    status.reason === null && /^[a-f0-9]{64}$/u.test(status.receipt_sha256) &&
    /^[a-f0-9]{40}$/u.test(status.publisher_commit) && status.publisher_commit === candidate.publisher_commit &&
    /^[a-f0-9]{40}$/u.test(status.producer_commit) && candidate.producer_commits?.length === 1 &&
    status.producer_commit === candidate.producer_commits[0];
}

async function readCandidate(root) {
  const runGit = async (args) => {
    const phase = { id: "candidate-git", command: "/usr/bin/git", args: ["--no-optional-locks", "-C", root, ...args], timeout_ms: 30_000 };
    const result = await executeVerificationPhase(phase, { root });
    if (result.exit_code !== 0) throw new Error(`candidate Git inspection failed: ${result.stderr.trim()}`);
    return result.stdout.trim();
  };
  const [commit, status] = await Promise.all([
    runGit(["rev-parse", "HEAD"]),
    runGit(["status", "--porcelain=v1", "--untracked-files=all"])
  ]);
  const { producer_commits, ...producerStatus } = await readProducerReceiptStatus(root, commit);
  return {
    publisher_commit: commit,
    producer_commits,
    producer_receipt_status: producerStatus,
    dirty: status.length > 0
  };
}

async function hashArtifacts(root, paths) {
  const artifacts = [];
  for (const path of paths) {
    const bytes = await readFile(join(root, path));
    artifacts.push({ path, bytes: bytes.byteLength, sha256: hash(bytes) });
  }
  return artifacts;
}

function sanitizeTimestamp(value) {
  return value.replaceAll(":", "-").replaceAll(".", "-");
}

export async function runVerification({
  root = repositoryRoot,
  phases = DEFAULT_VERIFICATION_PHASES,
  phaseRunner = executeVerificationPhase,
  outputRoot = join(root, "artifacts", "verification"),
  clock = () => Date.now(),
  candidateReader = readCandidate,
  artifactPaths = [
    "system/bounder-system.v1.json",
    "schemas/creedspace-bounder-guardian-heartbeat-v1.schema.json",
    "schemas/creedspace-bounder-fleet-snapshot-v1.schema.json",
    "schemas/creedspace-bounder-fleet-event-v1.schema.json",
    "schemas/creedspace-bounder-telemetry-envelope-v1.schema.json"
  ],
  logger = console
} = {}) {
  if (!Array.isArray(phases) || phases.length === 0) throw new Error("verification phases are empty");
  const ids = new Set();
  for (const phase of phases) {
    validatePhase(phase);
    if (ids.has(phase.id)) throw new Error(`duplicate verification phase: ${phase.id}`);
    ids.add(phase.id);
  }
  const startedAtMs = clock();
  const startedAt = new Date(startedAtMs).toISOString();
  const candidate = await candidateReader(root);
  await mkdir(outputRoot, { recursive: true });
  const runDirectory = await mkdtemp(join(outputRoot, `${sanitizeTimestamp(startedAt)}-`));
  const results = [];
  const unverified = [];
  let failed = false;

  for (const phase of phases) {
    if (failed) {
      unverified.push({ phase: phase.id, reason: "skipped after an earlier phase failed" });
      continue;
    }
    logger.log(`verify:${phase.id}`);
    let result;
    try {
      result = await phaseRunner(phase, { root });
    } catch (error) {
      result = { exit_code: 1, signal: null, timed_out: false, duration_ms: 0, stdout: "", stderr: error.message };
    }
    const log = `${result.stdout || ""}${result.stderr ? `\n[stderr]\n${result.stderr}` : ""}`;
    const logPath = join(runDirectory, `${phase.id}.log`);
    await writeFile(logPath, log, { encoding: "utf8", flag: "wx" });
    const phaseResult = {
      id: phase.id,
      command: [phase.command, ...phase.args],
      exit_code: result.exit_code,
      signal: result.signal || null,
      timed_out: Boolean(result.timed_out),
      duration_ms: result.duration_ms,
      log_path: `${phase.id}.log`,
      log_sha256: hash(log)
    };
    results.push(phaseResult);
    if (phaseResult.exit_code !== 0 || phaseResult.timed_out || phaseResult.signal) {
      failed = true;
      reportPhaseFailure(logger, phase.id, log);
    }
  }

  const finishedAtMs = clock();
  // A focused run proves only the phases it ran. It claims nothing, says why, and never replaces
  // latest.json, which release sealing reads as the complete gate's receipt.
  const complete = isCompletePhaseSet(phases);
  const fresh = hasFreshDerivation(candidate);
  const receipt = {
    version: VERIFICATION_VERSION,
    scope: complete ? "complete" : "focused",
    candidate,
    started_at: startedAt,
    finished_at: new Date(finishedAtMs).toISOString(),
    environment: { platform: process.platform, architecture: process.arch, node: process.version },
    phases: results,
    artifacts: await hashArtifacts(root, artifactPaths),
    claims: failed || !complete ? [] : [
      ...COMPLETE_VERIFICATION_CLAIMS,
      ...(fresh ? PRODUCER_VERIFICATION_CLAIMS : [])
    ],
    unverified: [
      ...unverified,
      CHECKOUT_INTEGRATION_LIMIT,
      ...(complete ? [] : [{
        proof_class: "complete_verification",
        reason: `focused run of ${phases.map(({ id }) => id).join(", ")}; only the complete gate supports release claims`
      }]),
      ...(fresh ? [] : [{
        proof_class: "producer_derivation",
        reason: candidate.producer_receipt_status?.reason || "no fresh derivation bound to this clean publisher commit"
      }]),
      { proof_class: "deployment_parity", reason: "no live verification was authorized" },
      { proof_class: "physical_safety", reason: "simulation and repository proof cannot establish physical safety" },
      { proof_class: "human_legal_regulatory", reason: "requires appropriate human review" }
    ],
    success: !failed
  };
  const receiptSource = `${JSON.stringify(receipt, null, 2)}\n`;
  const temporaryPath = join(runDirectory, ".receipt.tmp");
  const receiptPath = join(runDirectory, "receipt.json");
  await writeFile(temporaryPath, receiptSource, { encoding: "utf8", flag: "wx" });
  await rename(temporaryPath, receiptPath);
  if (complete) {
    const latestTemporary = join(runDirectory, ".latest.tmp");
    const latestPath = join(outputRoot, "latest.json");
    await writeFile(latestTemporary, receiptSource, { encoding: "utf8", flag: "wx" });
    await rename(latestTemporary, latestPath);
  }
  logger.log(`Verification receipt: ${receiptPath}${complete ? "" : " (focused run; latest.json left unchanged)"}`);
  return Object.freeze({ receipt: Object.freeze(receipt), receiptPath });
}

// `overrides` exists so tests can exercise the CLI's argument handling without spawning real
// phases or writing receipts into the working tree; production callers pass nothing.
export async function runVerifyCli(args = process.argv.slice(2), logger = console, overrides = {}) {
  let phases = DEFAULT_VERIFICATION_PHASES;
  if (args.length) {
    if (args.length !== 2 || args[0] !== "--phase") throw new Error("usage: npm run verify -- [--phase <id>]");
    phases = DEFAULT_VERIFICATION_PHASES.filter(({ id }) => id === args[1]);
    if (!phases.length) throw new Error(`unknown verification phase: ${args[1]}`);
  }
  const result = await runVerification({ phases, logger, ...overrides });
  if (!result.receipt.success) throw new Error("verification failed; inspect the receipt and phase log");
  return result;
}

if (isMainModule(import.meta.url)) {
  runVerifyCli().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
