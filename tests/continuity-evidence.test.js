import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign, webcrypto } from "node:crypto";
import test from "node:test";

import {
  CONTINUITY_REFRESH,
  ContinuityUnsupportedError,
  classifyContinuityFailure,
  createContinuityLeaseController,
  createContinuityReplayGuard,
  fetchContinuityEnvelope,
  formatEvidenceTime,
  startContinuityMonitor,
  validateContinuityEvidence,
  verifyContinuityEnvelope
} from "../continuity-evidence.js";

const NOW = Date.parse("2026-07-16T12:00:00Z");
const KEY_ID = "bounder_lab_guardian";
const MAX_BYTES = 32 * 1024;
const TRUSTED_URL = "https://bounder-fleet-continuity-staging.onrender.com/evidence.json";
const baseEvidence = {
  version: "bounder-continuity-evidence/v1",
  fleet_id: "relief-fleet",
  mode: "real-fleet-postgresql",
  generated_at: "2026-07-16T11:55:00Z",
  expires_at: "2026-07-16T12:10:00Z",
  healthy: true,
  device_count: 100,
  platform_counts: { aerial: 17, ground: 17, marine: 17, warehouse: 17, inspection: 16, fixed_machinery: 16 },
  policies_verified: 100,
  checkpoints_verified: 100,
  evaluated: 100,
  allowed: 15,
  held: 85,
  signed_audits: 6,
  failure_count: 0,
  cycle_duration_ms: 1234
};

const evidence = (overrides = {}) => ({
  ...baseEvidence,
  ...overrides,
  platform_counts: {
    ...baseEvidence.platform_counts,
    ...(overrides.platform_counts || {})
  }
});

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const publicRaw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");

const signedEnvelope = (payload = JSON.stringify(evidence()), overrides = {}) => {
  const bytes = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  return {
    version: "bounder-continuity-envelope/v1",
    algorithm: "Ed25519",
    public_key_id: KEY_ID,
    payload: bytes.toString("base64"),
    signature: sign(null, bytes, privateKey).toString("base64"),
    ...overrides
  };
};

const verify = (envelope, overrides = {}) => verifyContinuityEnvelope({
  envelope,
  publicKeyHex: publicRaw.toString("hex"),
  publicKeyID: KEY_ID,
  cryptoImpl: webcrypto,
  nowMs: NOW,
  replayGuard: createContinuityReplayGuard(),
  ...overrides
});

const timerHarness = () => {
  const token = Symbol("continuity timeout");
  let callback;
  let delay;
  const cleared = [];
  return {
    timers: {
      setTimeout(next, nextDelay) {
        callback = next;
        delay = nextDelay;
        return token;
      },
      clearTimeout(clearedToken) {
        cleared.push(clearedToken);
      }
    },
    fire: () => callback(),
    state: () => ({ callback, delay, cleared: [...cleared], token })
  };
};

const jsonResponse = (body = '{"ok":true}', { status = 200, contentType = "application/json", contentLength } = {}) => {
  const headers = new Headers();
  if (contentType !== null) headers.set("content-type", contentType);
  if (contentLength !== undefined) headers.set("content-length", String(contentLength));
  return new Response(body, { status, headers });
};

test("valid evidence is order-independent and returned as a frozen defensive snapshot", () => {
  const input = evidence({ generated_at: "2026-07-16T11:55:00.123456789Z" });
  const reordered = Object.fromEntries(Object.entries(input).reverse());
  const verified = validateContinuityEvidence(reordered, NOW);

  assert.equal(verified.held, 85);
  assert.notStrictEqual(verified, reordered);
  assert.notStrictEqual(verified.platform_counts, reordered.platform_counts);
  assert.equal(Object.isFrozen(verified), true);
  assert.equal(Object.isFrozen(verified.platform_counts), true);

  reordered.healthy = false;
  reordered.platform_counts.aerial = 1;
  assert.equal(verified.healthy, true);
  assert.equal(verified.platform_counts.aerial, 17);
  assert.throws(() => { verified.healthy = false; }, TypeError);
  assert.throws(() => { verified.platform_counts.aerial = 1; }, TypeError);
});

test("continuity evidence enforces each independent complete-cycle invariant", async (t) => {
  const cases = [
    ["exact device count", (value) => { value.device_count = 99; }],
    ["all policies verified", (value) => { value.policies_verified = 99; }],
    ["all checkpoints verified", (value) => { value.checkpoints_verified = 99; }],
    ["all devices evaluated", (value) => { value.evaluated = 99; }],
    ["decisions partition evaluations", (value) => { value.allowed = 14; }],
    ["zero failures", (value) => { value.failure_count = 1; }],
    ["explicit healthy result", (value) => { value.healthy = false; }]
  ];
  for (const [name, mutate] of cases) {
    await t.test(name, () => {
      const changed = evidence();
      mutate(changed);
      assert.throws(() => validateContinuityEvidence(changed, NOW), /does not prove a complete healthy fleet cycle/);
    });
  }
});

test("counter representation and platform totals fail at their distinct boundaries", async (t) => {
  for (const [name, counter] of [["negative", -1], ["fractional", 1.5], ["unsafe", Number.MAX_SAFE_INTEGER + 1]]) {
    await t.test(`${name} counter`, () => {
      assert.throws(() => validateContinuityEvidence(evidence({ cycle_duration_ms: counter }), NOW), /counters are invalid/);
    });
  }
  const cases = [
    ["platform count below one", { platform_counts: { aerial: 0 } }, /platform count is invalid/],
    ["platform total mismatch", { platform_counts: { aerial: 16 } }, /totals are inconsistent/],
    ["signed audit total mismatch", { signed_audits: 5 }, /totals are inconsistent/]
  ];
  for (const [name, overrides, pattern] of cases) {
    await t.test(name, () => assert.throws(() => validateContinuityEvidence(evidence(overrides), NOW), pattern));
  }
});

test("timestamps require primitive canonical UTC values with real calendar dates", async (t) => {
  const cases = [
    ["array coercion", { generated_at: ["2026-07-16T11:55:00Z"] }, NOW],
    ["locale text", { generated_at: "July 16, 2026 11:55:00 UTC" }, NOW],
    ["impossible date", { generated_at: "2026-02-29T11:55:00Z", expires_at: "2026-03-01T12:10:00Z" }, Date.parse("2026-03-01T12:00:00Z")],
    ["excess fractional precision", { generated_at: "2026-07-16T11:55:00.1234567890Z" }, NOW]
  ];
  for (const [name, overrides, nowMs] of cases) {
    await t.test(name, () => assert.throws(() => validateContinuityEvidence(evidence(overrides), nowMs), /generated_at is invalid/));
  }
  await t.test("clock must be a safe whole millisecond", () => {
    for (const nowMs of [Number.NaN, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => validateContinuityEvidence(evidence(), nowMs), /clock is invalid/);
    }
  });
});

test("freshness comparisons enforce exact nanosecond boundaries", async (t) => {
  const cases = [
    ["expiry at now", { expires_at: "2026-07-16T12:00:00.000Z" }, false],
    ["expiry one nanosecond after now", { expires_at: "2026-07-16T12:00:00.000000001Z" }, true],
    ["future skew exactly five minutes", { generated_at: "2026-07-16T12:05:00.000Z" }, true],
    ["future skew over five minutes by one nanosecond", { generated_at: "2026-07-16T12:05:00.000000001Z" }, false],
    ["validity exactly thirty minutes", { expires_at: "2026-07-16T12:25:00.000Z" }, true],
    ["validity over thirty minutes by one nanosecond", { expires_at: "2026-07-16T12:25:00.000000001Z" }, false],
    ["expiry equal to generation", { generated_at: "2026-07-16T12:04:00.000Z", expires_at: "2026-07-16T12:04:00.000Z" }, false]
  ];
  for (const [name, overrides, accepted] of cases) {
    await t.test(name, () => {
      if (accepted) {
        assert.equal(validateContinuityEvidence(evidence(overrides), NOW).generated_at, evidence(overrides).generated_at);
      } else {
        assert.throws(() => validateContinuityEvidence(evidence(overrides), NOW), /stale or has an invalid validity window/);
      }
    });
  }
});

test("cycle duration cannot exceed the signed evidence validity window", () => {
  assert.equal(validateContinuityEvidence(evidence({ cycle_duration_ms: 15 * 60 * 1000 }), NOW).cycle_duration_ms, 15 * 60 * 1000);
  assert.throws(
    () => validateContinuityEvidence(evidence({ cycle_duration_ms: 15 * 60 * 1000 + 1 }), NOW),
    /cycle duration exceeds its validity window/
  );
});

test("evidence schema rejects unknown fields and malformed nested fields", () => {
  assert.throws(() => validateContinuityEvidence(null, NOW), /continuity evidence is invalid/);

  const changed = evidence();
  changed.command = "actuate";
  assert.throws(() => validateContinuityEvidence(changed, NOW), /continuity evidence fields are invalid/);

  const nested = evidence();
  nested.platform_counts.command = 1;
  assert.throws(() => validateContinuityEvidence(nested, NOW), /platform counts fields are invalid/);
});

test("evidence metadata pins each identity field", async (t) => {
  for (const [field, value] of [["version", "v2"], ["fleet_id", "other-fleet"], ["mode", "simulation"]]) {
    await t.test(field, () => {
      assert.throws(() => validateContinuityEvidence(evidence({ [field]: value }), NOW), /metadata is invalid/);
    });
  }
});

test("timestamp formatting is fixed UTC text, identical in every zone and engine, with nanosecond input", () => {
  assert.equal(formatEvidenceTime("2026-07-16T23:10:32.808059651Z"), "16 Jul 2026, 23:10 UTC");
  assert.equal(formatEvidenceTime("2026-09-06T04:05:59Z"), "6 Sep 2026, 04:05 UTC", "September is Sep, never Sept");
  assert.equal(formatEvidenceTime("2026-12-31T23:59:59.999Z"), "31 Dec 2026, 23:59 UTC", "no rounding into the next day");
  assert.throws(() => formatEvidenceTime("2026-07-16 23:10:32Z"), /continuity timestamp is invalid/);
});

test("continuity envelope verifies exact Ed25519 payload bytes", async () => {
  const payload = Buffer.from(JSON.stringify(evidence()));
  const verified = await verify(signedEnvelope(payload));
  assert.deepEqual(verified, evidence());
  assert.equal(Object.isFrozen(verified), true);

  const corrupted = Buffer.from(payload);
  corrupted[corrupted.length - 2] ^= 1;
  await assert.rejects(() => verify({ ...signedEnvelope(payload), payload: corrupted.toString("base64") }), /signature is invalid/);
});

test("freshness is sampled after asynchronous signature verification", async () => {
  let releaseVerification;
  const verificationGate = new Promise((resolve) => { releaseVerification = resolve; });
  let clockMs = NOW;
  const delayedCrypto = {
    subtle: {
      importKey: (...arguments_) => webcrypto.subtle.importKey(...arguments_),
      async verify(...arguments_) {
        await verificationGate;
        return webcrypto.subtle.verify(...arguments_);
      }
    }
  };
  const pending = verify(signedEnvelope(), {
    cryptoImpl: delayedCrypto,
    nowMs: undefined,
    clock: () => clockMs
  });
  clockMs = Date.parse(baseEvidence.expires_at);
  releaseVerification();
  await assert.rejects(pending, /stale or has an invalid validity window/);
});

test("a replay guard rejects duplicate and rolled-back signed cycles", async () => {
  const guard = createContinuityReplayGuard();
  const older = evidence({ generated_at: "2026-07-16T11:59:00.000000001Z" });
  const newer = evidence({ generated_at: "2026-07-16T11:59:00.000000002Z" });
  assert.equal((await verify(signedEnvelope(JSON.stringify(older)), { replayGuard: guard })).generated_at, older.generated_at);
  assert.equal((await verify(signedEnvelope(JSON.stringify(newer)), { replayGuard: guard })).generated_at, newer.generated_at);
  await assert.rejects(() => verify(signedEnvelope(JSON.stringify(newer)), { replayGuard: guard }), /replayed or rolled back/);
  await assert.rejects(() => verify(signedEnvelope(JSON.stringify(older)), { replayGuard: guard }), /replayed or rolled back/);
  assert.throws(() => createContinuityReplayGuard(Number.NaN), /guard state is invalid/);
});

test("envelope metadata, encoding, and crypto prerequisites fail closed", async (t) => {
  const cases = [
    ["unknown envelope field", { ...signedEnvelope(), command: "actuate" }, {}, /envelope fields are invalid/],
    ["unpinned identity", signedEnvelope(undefined, { public_key_id: "wrong" }), {}, /metadata is invalid/],
    ["empty pinned identity", signedEnvelope(undefined, { public_key_id: "" }), { publicKeyID: "" }, /metadata is invalid/],
    ["missing WebCrypto", signedEnvelope(), { cryptoImpl: {} }, /verification is unavailable/],
    ["invalid public key", signedEnvelope(), { publicKeyHex: "AA".repeat(32) }, /public key is invalid/],
    ["noncanonical payload base64", { ...signedEnvelope(), payload: "e30" }, {}, /payload is not canonical base64/],
    ["noncanonical trailing base64 bits", { ...signedEnvelope(), payload: "AB==" }, {}, /payload is not canonical base64/],
    ["oversized signature", { ...signedEnvelope(), signature: "A".repeat(92) }, {}, /signature is too large/],
    ["short signature", { ...signedEnvelope(), signature: Buffer.alloc(63).toString("base64") }, {}, /envelope size is invalid/]
  ];
  for (const [name, envelope, overrides, pattern] of cases) {
    await t.test(name, () => assert.rejects(() => verify(envelope, overrides), pattern));
  }
});

test("decoded payload size accepts the exact limit and rejects one byte over", async () => {
  const serialized = JSON.stringify(evidence());
  const exact = Buffer.from(serialized + " ".repeat(MAX_BYTES - Buffer.byteLength(serialized)));
  assert.equal(exact.byteLength, MAX_BYTES);
  assert.equal((await verify(signedEnvelope(exact))).device_count, 100);

  const oversized = Buffer.concat([exact, Buffer.from(" ")]);
  await assert.rejects(() => verify(signedEnvelope(oversized)), /payload is too large/);
});

test("validly signed malformed, corrupt, and ambiguous JSON is rejected", async (t) => {
  const serialized = JSON.stringify(evidence());
  const cases = [
    ["malformed UTF-8", Buffer.from([0xff]), /payload is not valid JSON/],
    ["invalid JSON", Buffer.from("{"), /payload is not valid JSON/],
    ["excess JSON depth", "[".repeat(34) + "0" + "]".repeat(34), /payload is not valid JSON/],
    ["duplicate escaped root field", serialized.replace('"healthy":true', '"healt\\u0068y":false,"healthy":true'), /duplicate JSON fields/],
    ["duplicate nested platform field", serialized.replace('"aerial":17', '"aerial":1,"aerial":17'), /duplicate JSON fields/]
  ];
  for (const [name, payload, pattern] of cases) {
    await t.test(name, () => assert.rejects(() => verify(signedEnvelope(payload)), pattern));
  }
});

test("transport accepts only the exact trusted default-port endpoint", async (t) => {
  const rejected = [
    "not a URL",
    "http://bounder-fleet-continuity-staging.onrender.com/evidence.json",
    "https://bounder-fleet-continuity-staging.onrender.com:8443/evidence.json",
    "https://user@bounder-fleet-continuity-staging.onrender.com/evidence.json",
    "https://bounder-fleet-continuity-staging.onrender.com/other.json",
    "https://bounder-fleet-continuity-staging.onrender.com/evidence.json?next=1",
    "https://bounder-fleet-continuity-staging.onrender.com/evidence.json#fragment",
    "https://example.com/evidence.json"
  ];
  for (const url of rejected) {
    await t.test(url, async () => {
      let fetched = false;
      await assert.rejects(() => fetchContinuityEnvelope(url, { fetchImpl: async () => { fetched = true; } }), /URL is not trusted/);
      assert.equal(fetched, false);
    });
  }

  await t.test("explicit default port is the same trusted origin", async () => {
    const harness = timerHarness();
    const result = await fetchContinuityEnvelope(TRUSTED_URL.replace(".com/", ".com:443/"), {
      fetchImpl: async () => jsonResponse(),
      timers: harness.timers
    });
    assert.deepEqual(result, { ok: true });
  });

  await t.test("timeout boundaries cannot be clamped into an unintended delay", async () => {
    for (const timeoutMs of [0, 0.5, 2_147_483_648, Number.POSITIVE_INFINITY]) {
      let fetched = false;
      await assert.rejects(() => fetchContinuityEnvelope(TRUSTED_URL, {
        fetchImpl: async () => { fetched = true; },
        timeoutMs
      }), /transport is unavailable/);
      assert.equal(fetched, false, `timeout ${timeoutMs} reached fetch`);
    }
    const harness = timerHarness();
    assert.deepEqual(await fetchContinuityEnvelope(TRUSTED_URL, {
      fetchImpl: async () => jsonResponse(),
      timers: harness.timers,
      timeoutMs: 2_147_483_647
    }), { ok: true });
    assert.equal(harness.state().delay, 2_147_483_647);
  });
});

test("transport pins JSON media type and preserves hardened fetch options", async (t) => {
  for (const contentType of ["application/json", "Application/JSON; charset=utf-8"]) {
    await t.test(`accepts ${contentType}`, async () => {
      const harness = timerHarness();
      let options;
      const result = await fetchContinuityEnvelope(TRUSTED_URL, {
        fetchImpl: async (_url, received) => {
          options = received;
          return jsonResponse(undefined, { contentType });
        },
        timers: harness.timers
      });
      assert.deepEqual(result, { ok: true });
      assert.deepEqual(
        { cache: options.cache, credentials: options.credentials, mode: options.mode, redirect: options.redirect, referrerPolicy: options.referrerPolicy },
        { cache: "no-store", credentials: "omit", mode: "cors", redirect: "error", referrerPolicy: "no-referrer" }
      );
      assert.equal(options.signal.aborted, false);
      assert.deepEqual(harness.state().cleared, [harness.state().token]);
      harness.fire();
      assert.equal(options.signal.aborted, false, "a cleared stale timer must not abort a completed request");
    });
  }
  for (const contentType of [null, "application/jsonp", "text/json"]) {
    await t.test(`rejects ${String(contentType)}`, async () => {
      const harness = timerHarness();
      await assert.rejects(() => fetchContinuityEnvelope(TRUSTED_URL, {
        fetchImpl: async () => jsonResponse(undefined, { contentType }),
        timers: harness.timers
      }), /content type is invalid/);
      assert.deepEqual(harness.state().cleared, [harness.state().token]);
    });
  }
});

test("transport rejects status, invalid lengths, and invalid outer JSON", async (t) => {
  const cases = [
    ["HTTP failure", jsonResponse("error", { status: 503 }), /returned 503/],
    ["invalid content length", jsonResponse(undefined, { contentLength: "12x" }), /content length is invalid/],
    ["invalid JSON", jsonResponse("{"), /not valid JSON/],
    ["invalid string escape", jsonResponse('{"value":"\\q"}'), /not valid JSON/],
    ["unterminated string", jsonResponse('{"value":"open}'), /not valid JSON/],
    ["unterminated array", jsonResponse("["), /not valid JSON/],
    ["trailing array comma", jsonResponse('[1,]'), /not valid JSON/],
    ["missing array comma", jsonResponse('[1 2]'), /not valid JSON/],
    ["invalid literal", jsonResponse('{"value":truth}'), /not valid JSON/],
    ["invalid UTF-8", jsonResponse(new Uint8Array([0xff])), /not valid UTF-8/],
    ["duplicate outer field", jsonResponse('{"ok":true,"ok":false}'), /duplicate JSON fields/]
  ];
  for (const [name, response, pattern] of cases) {
    await t.test(name, async () => {
      const harness = timerHarness();
      await assert.rejects(() => fetchContinuityEnvelope(TRUSTED_URL, { fetchImpl: async () => response, timers: harness.timers }), pattern);
      assert.deepEqual(harness.state().cleared, [harness.state().token]);
    });
  }
});

test("the duplicate-aware parser preserves valid JSON grammar", async () => {
  const source = '{"emptyObject":{},"emptyArray":[],"values":[true,false,null,-1.5e+2],"escaped":"line\\n\\u0061"}';
  const harness = timerHarness();
  assert.deepEqual(await fetchContinuityEnvelope(TRUSTED_URL, {
    fetchImpl: async () => jsonResponse(source),
    timers: harness.timers
  }), {
    emptyObject: {},
    emptyArray: [],
    values: [true, false, null, -150],
    escaped: "line\na"
  });
});

test("transport enforces the cumulative byte cap before buffering excess data", async (t) => {
  const serialized = '{"ok":true}';
  const exactBody = serialized + " ".repeat(MAX_BYTES - Buffer.byteLength(serialized));
  const exactHarness = timerHarness();
  assert.deepEqual(await fetchContinuityEnvelope(TRUSTED_URL, {
    fetchImpl: async () => jsonResponse(exactBody, { contentLength: MAX_BYTES }),
    timers: exactHarness.timers
  }), { ok: true });

  for (const [name, lengthHeader] of [["absent length", undefined], ["understated length", 1]]) {
    await t.test(name, async () => {
      let cancellations = 0;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(MAX_BYTES));
          controller.enqueue(new Uint8Array([0x20]));
        },
        cancel() {
          cancellations += 1;
        }
      });
      const headers = new Headers({ "content-type": "application/json" });
      if (lengthHeader !== undefined) headers.set("content-length", String(lengthHeader));
      const response = { ok: true, status: 200, headers, body: stream };
      const harness = timerHarness();
      await assert.rejects(() => fetchContinuityEnvelope(TRUSTED_URL, { fetchImpl: async () => response, timers: harness.timers }), /feed is too large/);
      assert.equal(cancellations, 1);
      assert.deepEqual(harness.state().cleared, [harness.state().token]);
    });
  }

  await t.test("declared excess is rejected before reading", async () => {
    let readerRequests = 0;
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json", "content-length": String(MAX_BYTES + 1) }),
      body: { getReader() { readerRequests += 1; } }
    };
    const harness = timerHarness();
    await assert.rejects(() => fetchContinuityEnvelope(TRUSTED_URL, { fetchImpl: async () => response, timers: harness.timers }), /feed is too large/);
    assert.equal(readerRequests, 0);
  });

  await t.test("cancellation failure cannot mask the size failure", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_BYTES + 1));
      },
      cancel() {
        throw new Error("cancel failed");
      }
    });
    const response = { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), body: stream };
    const harness = timerHarness();
    await assert.rejects(() => fetchContinuityEnvelope(TRUSTED_URL, { fetchImpl: async () => response, timers: harness.timers }), /feed is too large/);
  });

  await t.test("a cancellation promise that never settles cannot block the size failure", async () => {
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      body: {
        getReader() {
          return {
            read: async () => ({ done: false, value: new Uint8Array(MAX_BYTES + 1) }),
            cancel: () => new Promise(() => {}),
            releaseLock() {}
          };
        }
      }
    };
    const harness = timerHarness();
    await Promise.race([
      assert.rejects(
        fetchContinuityEnvelope(TRUSTED_URL, { fetchImpl: async () => response, timers: harness.timers }),
        /feed is too large/
      ),
      new Promise((_, reject) => setTimeout(() => reject(new Error("continuity cancellation blocked the bound failure")), 100))
    ]);
  });

  await t.test("a non-progressing empty chunk is rejected and cancelled", async () => {
    let cancellations = 0;
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(0));
      },
      cancel() {
        cancellations += 1;
      }
    });
    const response = { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), body: stream };
    const harness = timerHarness();
    await assert.rejects(
      () => fetchContinuityEnvelope(TRUSTED_URL, { fetchImpl: async () => response, timers: harness.timers, timeoutMs: 10 }),
      /feed body is invalid/
    );
    assert.equal(cancellations, 1);
    assert.deepEqual(harness.state().cleared, [harness.state().token]);
  });
});

test("live proof expires fail-closed and stale timers cannot overwrite newer state", () => {
  const selectors = [
    "[data-continuity-state]", "[data-continuity-devices]", "[data-continuity-policies]",
    "[data-continuity-checkpoints]", "[data-continuity-decisions]", "[data-continuity-updated]",
    "[data-continuity-note]"
  ];
  const nodes = new Map(selectors.map((selector) => [selector, {
    textContent: "",
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); }
  }]));
  const root = { dataset: {}, querySelector: (selector) => nodes.get(selector) };
  let clockMs = NOW;
  let nextToken = 0;
  const callbacks = new Map();
  const cleared = [];
  const timers = {
    setTimeout(callback, delay) {
      const token = ++nextToken;
      callbacks.set(token, { callback, delay });
      return token;
    },
    clearTimeout(token) { cleared.push(token); }
  };
  const controller = createContinuityLeaseController(root, { clock: () => clockMs, timers });
  const first = evidence({ expires_at: "2026-07-16T12:10:00Z", allowed: 15, held: 85 });
  assert.equal(controller.showVerified(first), true);
  const firstToken = nextToken;
  assert.equal(root.dataset.state, "verified");
  assert.equal(callbacks.get(firstToken).delay, 10 * 60 * 1000);

  const second = evidence({ generated_at: "2026-07-16T11:59:00Z", expires_at: "2026-07-16T12:20:00Z", allowed: 16, held: 84 });
  assert.equal(controller.showVerified(second), true);
  const secondToken = nextToken;
  assert.deepEqual(cleared, [firstToken]);
  assert.equal(nodes.get("[data-continuity-decisions]").textContent, "16\u00a0allow / 84\u00a0hold", "each count stays with its word when the cell wraps");
  assert.equal(nodes.get("[data-continuity-updated]").textContent, "16 Jul 2026, 11:59 UTC");
  assert.equal(nodes.get("[data-continuity-updated]").attributes.get("datetime"), "2026-07-16T11:59:00.000Z", "the <time> carries the signed instant as a valid HTML datetime");

  callbacks.get(firstToken).callback();
  assert.equal(root.dataset.state, "verified", "a cancelled older generation must not downgrade newer proof");
  clockMs = Date.parse(second.expires_at);
  callbacks.get(secondToken).callback();
  assert.equal(root.dataset.state, "unavailable");
  assert.equal(nodes.get("[data-continuity-state]").textContent, "Proof expired");
  assert.equal(root.dataset.reason, "expired");
  assert.equal(nodes.get("[data-continuity-devices]").textContent, "\u2014", "an expired proof leaves no live figure on screen");
  assert.equal(nodes.get("[data-continuity-updated]").attributes.has("datetime"), false, "an expired proof leaves no machine-readable issue time either");
  assert.match(nodes.get("[data-continuity-note]").textContent, /^The last verified proof expired at .+no newer proof has been verified yet\./);
  assert.equal(controller.status(), "expired");

  assert.equal(controller.showVerified(second), false, "already-expired proof must not be rendered as live");

  clockMs = NOW;
  controller.showVerified(first);
  const invalidClockToken = nextToken;
  clockMs = Number.NaN;
  callbacks.get(invalidClockToken).callback();
  assert.equal(root.dataset.state, "unavailable", "a corrupt clock at expiry must fail closed");

  clockMs = NOW;
  controller.showVerified(first);
  const disposedToken = nextToken;
  controller.dispose();
  callbacks.get(disposedToken).callback();
  assert.equal(root.dataset.state, "verified", "a disposed controller must ignore its stale callback");

  controller.showUnavailable();
  assert.equal(root.dataset.state, "unavailable");
  assert.equal(root.dataset.reason, "offline");
  assert.equal(nodes.get("[data-continuity-state]").textContent, "Live feed offline");
  assert.equal(nodes.get("[data-continuity-decisions]").textContent, "\u2014");

  assert.throws(() => createContinuityLeaseController(null), /controller is unavailable/);
});

const continuityRoot = () => {
  const selectors = [
    "[data-continuity-state]", "[data-continuity-devices]", "[data-continuity-policies]",
    "[data-continuity-checkpoints]", "[data-continuity-decisions]", "[data-continuity-updated]",
    "[data-continuity-note]"
  ];
  const nodes = new Map(selectors.map((selector) => [selector, {
    textContent: "",
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); }
  }]));
  return { nodes, root: { dataset: {}, querySelector: (selector) => nodes.get(selector) } };
};

const fakeScheduler = (startMs = NOW) => {
  let clockMs = startMs;
  let nextToken = 0;
  const pending = new Map();
  return {
    clock: () => clockMs,
    set: (value) => { clockMs = value; },
    timers: {
      setTimeout(callback, delay) {
        const token = ++nextToken;
        pending.set(token, { callback, delay });
        return token;
      },
      clearTimeout(token) { pending.delete(token); }
    },
    pending: () => [...pending.values()].map(({ delay }) => delay).sort((a, b) => a - b),
    // Advances the clock to the earliest pending timer and fires it.
    async next() {
      const [token, entry] = [...pending.entries()].sort((a, b) => a[1].delay - b[1].delay)[0] ?? [];
      assert.ok(token, "a timer was expected");
      pending.delete(token);
      clockMs += entry.delay;
      entry.callback();
      await new Promise((resolve) => setImmediate(resolve));
    },
    // Fires the pending timer created with exactly this delay.
    async fire(delay, atMs) {
      const found = [...pending.entries()].find(([, entry]) => entry.delay === delay);
      assert.ok(found, `a ${delay}ms timer was expected; pending ${JSON.stringify(this.pending())}`);
      pending.delete(found[0]);
      clockMs = atMs ?? clockMs + delay;
      found[1].callback();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
};

const monitorHarness = ({ loads, hidden = false } = {}) => {
  const { nodes, root } = continuityRoot();
  const scheduler = fakeScheduler();
  const controller = createContinuityLeaseController(root, { clock: scheduler.clock, timers: scheduler.timers });
  const queue = [...loads];
  let calls = 0;
  let visibilityListener;
  let isHidden = hidden;
  const load = async () => {
    calls += 1;
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  };
  const monitor = startContinuityMonitor({
    controller,
    load,
    clock: scheduler.clock,
    timers: scheduler.timers,
    visibility: {
      isHidden: () => isHidden,
      subscribe(listener) {
        visibilityListener = listener;
        return () => { visibilityListener = undefined; };
      }
    }
  });
  return {
    nodes,
    root,
    scheduler,
    controller,
    monitor,
    calls: () => calls,
    setHidden(value) {
      isHidden = value;
      visibilityListener?.();
    },
    hasListener: () => typeof visibilityListener === "function"
  };
};

const transportFailure = (message = "continuity feed returned 503") => {
  const failure = new Error(message);
  failure.continuityStage = "transport";
  return failure;
};

test("a refreshing replay guard accepts the same proof but still rejects rollback", () => {
  const guard = createContinuityReplayGuard(null, { allowRepeat: true });
  const current = evidence();
  assert.equal(guard.accept(current), current);
  assert.equal(guard.accept(current), current, "re-reading the current proof is not a replay");
  assert.throws(() => guard.accept(evidence({ generated_at: "2026-07-16T11:54:59Z" })), /replayed or rolled back/);
  assert.throws(() => createContinuityReplayGuard(current.generated_at).accept(current), /replayed or rolled back/, "the default guard still treats a repeat as a replay");
});

test("a browser without Ed25519 WebCrypto is classified as unable to verify, not as a bad feed", async () => {
  const unsupported = {
    subtle: {
      importKey: async () => { throw new DOMException("Unrecognized name.", "NotSupportedError"); },
      verify: async () => true
    }
  };
  await assert.rejects(() => verify(signedEnvelope(), { cryptoImpl: unsupported }), (error) => {
    assert.ok(error instanceof ContinuityUnsupportedError);
    assert.equal(classifyContinuityFailure(error), "unsupported");
    return true;
  });
  await assert.rejects(() => verify(signedEnvelope(), { cryptoImpl: {} }), ContinuityUnsupportedError);

  const broken = { subtle: { importKey: async () => { throw new DOMException("bad key", "DataError"); }, verify: async () => true } };
  await assert.rejects(() => verify(signedEnvelope(), { cryptoImpl: broken }), (error) => {
    assert.equal(error instanceof ContinuityUnsupportedError, false, "only an unknown algorithm means unsupported");
    assert.equal(classifyContinuityFailure(error), "invalid");
    return true;
  });
  assert.equal(classifyContinuityFailure(transportFailure()), "offline");
});

test("the continuity monitor keeps live proof current and never downgrades it early", async (t) => {
  await t.test("a strictly newer proof replaces the current one and re-arms its lease", async () => {
    const first = evidence({ generated_at: "2026-07-16T11:55:00Z", expires_at: "2026-07-16T12:10:00Z", allowed: 15, held: 85 });
    const newer = evidence({ generated_at: "2026-07-16T12:00:00Z", expires_at: "2026-07-16T12:15:00Z", allowed: 16, held: 84 });
    const harness = monitorHarness({ loads: [first, newer] });
    assert.equal(await harness.monitor.refresh(), "verified");
    assert.equal(harness.root.dataset.state, "verified");
    // Next read at min(expiry - lead, interval): 9 minutes left minus a 1 minute lead caps at 5 minutes.
    assert.deepEqual(harness.scheduler.pending(), [CONTINUITY_REFRESH.intervalMs, 10 * 60 * 1000]);
    await harness.scheduler.fire(CONTINUITY_REFRESH.intervalMs);
    assert.equal(harness.calls(), 2);
    assert.equal(harness.root.dataset.state, "verified");
    assert.equal(harness.nodes.get("[data-continuity-decisions]").textContent, "16 allow / 84 hold");
  });

  await t.test("the same proof again is 'no newer proof yet' and keeps the verified state", async () => {
    const current = evidence({ generated_at: "2026-07-16T11:55:00Z", expires_at: "2026-07-16T12:10:00Z" });
    const harness = monitorHarness({ loads: [current] });
    await harness.monitor.refresh();
    await harness.scheduler.fire(CONTINUITY_REFRESH.intervalMs);
    assert.equal(harness.calls(), 2);
    assert.equal(harness.root.dataset.state, "verified", "an unchanged proof is not a failure");
    // Five minutes remain, so the next read lands a minute before expiry.
    assert.ok(harness.scheduler.pending().includes(4 * 60 * 1000), JSON.stringify(harness.scheduler.pending()));
  });

  await t.test("failed reads leave a valid proof in place, then expiry degrades with bounded backoff", async () => {
    const current = evidence({ generated_at: "2026-07-16T11:55:00Z", expires_at: "2026-07-16T12:10:00Z" });
    const harness = monitorHarness({ loads: [current, transportFailure()] });
    await harness.monitor.refresh();
    await harness.scheduler.fire(CONTINUITY_REFRESH.intervalMs);
    assert.equal(harness.root.dataset.state, "verified", "a failed read must not hide a proof whose lease is still valid");
    assert.ok(harness.scheduler.pending().includes(CONTINUITY_REFRESH.retryDelaysMs[0]));
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[0]);
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[1]);
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[2]);
    // The lease itself lapses at 12:10; the controller renders the expiry independently.
    await harness.scheduler.fire(10 * 60 * 1000, Date.parse("2026-07-16T12:10:00Z"));
    assert.equal(harness.root.dataset.state, "unavailable");
    assert.equal(harness.root.dataset.reason, "expired");
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[3]);
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[4]);
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[4]);
    assert.equal(harness.root.dataset.reason, "expired", "later transport failures keep the more specific expiry note");
    assert.deepEqual(harness.scheduler.pending(), [CONTINUITY_REFRESH.retryDelaysMs.at(-1)], "backoff is capped");
  });

  await t.test("an initial transport failure shows the feed offline and keeps retrying", async () => {
    const harness = monitorHarness({ loads: [transportFailure(), evidence()] });
    assert.equal(await harness.monitor.refresh(), "failed");
    assert.equal(harness.root.dataset.reason, "offline");
    assert.equal(harness.root.dataset.reasonDetail, "continuity feed returned 503");
    assert.equal(harness.nodes.get("[data-continuity-state]").textContent, "Live feed offline");
    await harness.scheduler.fire(CONTINUITY_REFRESH.retryDelaysMs[0]);
    assert.equal(harness.root.dataset.state, "verified", "a later successful read restores the live proof");
    assert.equal(harness.root.dataset.reason, undefined);
    assert.equal(harness.root.dataset.reasonDetail, undefined, "recovery clears the old failure detail");
  });

  await t.test("an unsupported browser says so once and stops polling", async () => {
    const harness = monitorHarness({ loads: [new ContinuityUnsupportedError()] });
    await harness.monitor.refresh();
    assert.equal(harness.root.dataset.reason, "unsupported");
    assert.equal(harness.nodes.get("[data-continuity-state]").textContent, "Cannot verify here");
    assert.deepEqual(harness.scheduler.pending(), []);
  });

  await t.test("a verification failure is not reported as an offline feed", async () => {
    const harness = monitorHarness({ loads: [new Error("continuity evidence signature is invalid")] });
    await harness.monitor.refresh();
    assert.equal(harness.root.dataset.reason, "invalid");
    assert.equal(harness.nodes.get("[data-continuity-state]").textContent, "Proof not verified");
  });

  await t.test("reads pause while hidden and resume when the page returns", async () => {
    const current = evidence({ generated_at: "2026-07-16T11:55:00Z", expires_at: "2026-07-16T12:10:00Z" });
    const newer = evidence({ generated_at: "2026-07-16T12:05:00Z", expires_at: "2026-07-16T12:20:00Z" });
    const harness = monitorHarness({ loads: [current, newer] });
    await harness.monitor.refresh();
    harness.setHidden(true);
    assert.deepEqual(harness.scheduler.pending(), [10 * 60 * 1000], "only the fail-closed lease timer survives while hidden");
    harness.scheduler.set(Date.parse("2026-07-16T12:11:00Z"));
    harness.setHidden(false);
    assert.equal(harness.root.dataset.reason, "expired", "returning to view re-checks the lease at once");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.calls(), 2, "an overdue read runs as soon as the page is visible");
    assert.equal(harness.root.dataset.state, "verified");
  });

  await t.test("a disposed monitor ignores late results and unsubscribes", async () => {
    let release;
    const harness = monitorHarness({ loads: [() => new Promise((resolve) => { release = resolve; })] });
    const pending = harness.monitor.refresh();
    harness.monitor.dispose();
    release(evidence());
    assert.equal(await pending, "disposed");
    assert.equal(harness.root.dataset.state, undefined);
    assert.equal(harness.hasListener(), false);
    assert.equal(await harness.monitor.refresh(), "disposed");
  });

  assert.throws(() => startContinuityMonitor({}), /monitor is unavailable/);
});

test("transport timeout promptly races both fetch and body reads", async (t) => {
  await t.test("fetch implementation never settles and ignores abort", async () => {
    const harness = timerHarness();
    let signal;
    const pending = fetchContinuityEnvelope(TRUSTED_URL, {
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        return new Promise(() => {});
      },
      timers: harness.timers,
      timeoutMs: 1234
    });
    let settled = false;
    const observed = pending.then(() => { settled = true; }, () => { settled = true; });
    await Promise.resolve();
    assert.equal(settled, false);
    assert.equal(harness.state().delay, 1234);
    const rejected = assert.rejects(pending, /continuity feed timed out/);
    harness.fire();
    await rejected;
    await observed;
    assert.equal(settled, true);
    assert.equal(signal.aborted, true);
    assert.deepEqual(harness.state().cleared, [harness.state().token]);
  });

  await t.test("response reader never settles and ignores abort", async () => {
    const harness = timerHarness();
    let signal;
    let markReaderEntered;
    let cancellations = 0;
    const readerEntered = new Promise((resolve) => { markReaderEntered = resolve; });
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      body: {
        getReader() {
          return {
            read() {
              markReaderEntered();
              return new Promise(() => {});
            },
            cancel() {
              cancellations += 1;
              return new Promise(() => {});
            },
            releaseLock() {}
          };
        }
      }
    };
    const pending = fetchContinuityEnvelope(TRUSTED_URL, {
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        return response;
      },
      timers: harness.timers,
      timeoutMs: 4321
    });
    await readerEntered;
    let settled = false;
    const observed = pending.then(() => { settled = true; }, () => { settled = true; });
    await Promise.resolve();
    assert.equal(settled, false);
    assert.equal(harness.state().delay, 4321);
    const rejected = assert.rejects(pending, /continuity feed timed out/);
    harness.fire();
    await rejected;
    await observed;
    assert.equal(settled, true);
    assert.equal(signal.aborted, true);
    assert.equal(cancellations, 1, "timeout abort must attempt to release the stalled reader");
    assert.deepEqual(harness.state().cleared, [harness.state().token]);
  });

  await t.test("a response arriving after timeout is cancelled before its first read", async () => {
    const harness = timerHarness();
    let resolveTransport;
    let reads = 0;
    let cancellations = 0;
    let releases = 0;
    const pending = fetchContinuityEnvelope(TRUSTED_URL, {
      fetchImpl: () => new Promise((resolve) => { resolveTransport = resolve; }),
      timers: harness.timers,
      timeoutMs: 25
    });
    harness.fire();
    await assert.rejects(pending, /continuity feed timed out/);

    resolveTransport({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      body: {
        getReader() {
          return {
            read() {
              reads += 1;
              return new Promise(() => {});
            },
            cancel() {
              cancellations += 1;
              return new Promise(() => {});
            },
            releaseLock() {
              releases += 1;
            }
          };
        }
      }
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reads, 0, "an already-aborted signal must prevent the first read");
    assert.equal(cancellations, 1, "the late body must be released without awaiting hostile cancellation");
    assert.equal(releases, 1);
  });

  await t.test("a transport rejection after timeout remains handled", async () => {
    const harness = timerHarness();
    let rejectTransport;
    const pending = fetchContinuityEnvelope(TRUSTED_URL, {
      fetchImpl: async () => new Promise((_resolve, reject) => { rejectTransport = reject; }),
      timers: harness.timers,
      timeoutMs: 25
    });
    harness.fire();
    await assert.rejects(pending, /continuity feed timed out/);
    rejectTransport(new Error("late transport failure"));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(harness.state().cleared, [harness.state().token]);
  });
});

test("module import does not bootstrap against Node DOM-like globals", () => {
  const environment = { ...process.env };
  delete environment.NODE_V8_COVERAGE;
  const moduleUrl = new URL("../continuity-evidence.js", import.meta.url).href;
  const script = `
    globalThis.document = { querySelector() { throw new Error("bootstrap ran in Node"); } };
    globalThis.window = { location: { hostname: "www.bounder.io" } };
    await import(${JSON.stringify(moduleUrl)});
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8", env: environment });
  assert.equal(result.status, 0, result.stderr);
});

test("the preview note names the same hosts the live-verification gate admits", () => {
  const { nodes, root } = continuityRoot();
  const controller = createContinuityLeaseController(root);
  controller.showUnavailable("preview");
  assert.equal(root.dataset.reason, "preview");
  assert.match(nodes.get("[data-continuity-note]").textContent, /^Live verification runs only on bounder\.io\. /);
  assert.doesNotMatch(nodes.get("[data-continuity-note]").textContent, /www\.bounder\.io/);
  const source = readFileSync(new URL("../continuity-evidence.js", import.meta.url), "utf8");
  assert.match(source, /new Set\(\["bounder\.io", "www\.bounder\.io"\]\)/, "the gate admits both the apex and www hosts");
});

// creed-hybrid-sig-v1 continuity evidence (envelope v2). The fixture is a real envelope
// produced by Bounder-Drone cmd/bounder-fleet-continuity publish() with test seeds.
const hybridFixture = JSON.parse(readFileSync(new URL("./fixtures/continuity-hybrid-v2.json", import.meta.url), "utf8"));
const HYBRID_AT = Date.parse(hybridFixture.verify_at);
const verifyHybrid = (envelope, overrides = {}) => verify(envelope, {
  hybridPublicKeyBase64: hybridFixture.public_key_base64,
  hybridPublicKeyID: hybridFixture.public_key_id,
  nowMs: HYBRID_AT,
  ...overrides
});

test("a Go-produced v2 hybrid envelope verifies only under the pinned hybrid key", async () => {
  const { envelope } = hybridFixture;
  assert.equal(envelope.version, "bounder-continuity-envelope/v2");
  assert.equal(envelope.algorithm, "Ed25519+ML-DSA-65");
  assert.ok(JSON.stringify(envelope).length < MAX_BYTES, "the hybrid envelope fits the transport cap");
  const verified = await verifyHybrid(envelope);
  assert.equal(verified.device_count, 100);
  assert.equal(Object.isFrozen(verified), true);

  // The page names the algorithm that actually verified; Ed25519 wording is unchanged.
  const hybridView = continuityRoot();
  const hybridController = createContinuityLeaseController(hybridView.root, { clock: () => HYBRID_AT, timers: timerHarness().timers });
  assert.equal(hybridController.showVerified(verified), true);
  assert.match(hybridView.nodes.get("[data-continuity-note]").textContent, /^Exact Ed25519\+ML-DSA-65 payload verified in this browser\./);
  const classicalView = continuityRoot();
  const classicalController = createContinuityLeaseController(classicalView.root, { clock: () => NOW, timers: timerHarness().timers });
  assert.equal(classicalController.showVerified(await verify(signedEnvelope())), true);
  assert.match(classicalView.nodes.get("[data-continuity-note]").textContent, /^Exact Ed25519 payload verified in this browser\./);
});

test("hybrid continuity evidence fails closed on every downgrade, confusion, and tamper", async (t) => {
  const { envelope } = hybridFixture;
  const signature = Buffer.from(envelope.signature, "base64");
  const tampered = Buffer.from(signature);
  tampered[tampered.length - 1] ^= 1;
  const payload = Buffer.from(envelope.payload, "base64");
  const corrupted = Buffer.from(payload);
  corrupted[corrupted.length - 2] ^= 1;
  const cases = [
    ["no hybrid key pinned (today's page)", envelope, { hybridPublicKeyBase64: undefined, hybridPublicKeyID: undefined }, /metadata is invalid/],
    ["hybrid key id mismatch", envelope, { hybridPublicKeyID: "other" }, /metadata is invalid/],
    ["hybrid labelled v1", { ...envelope, version: "bounder-continuity-envelope/v1" }, {}, /metadata is invalid/],
    ["v2 labelled Ed25519", { ...envelope, algorithm: "Ed25519" }, {}, /metadata is invalid/],
    ["hybrid under the Ed25519 pin", envelope, { publicKeyID: hybridFixture.public_key_id, hybridPublicKeyID: undefined }, /metadata is invalid/],
    ["ML-DSA half tampered", { ...envelope, signature: tampered.toString("base64") }, {}, /signature is invalid/],
    ["payload tampered", { ...envelope, payload: corrupted.toString("base64") }, {}, /signature is invalid/],
    ["Ed25519 half only", { ...envelope, signature: signature.subarray(0, 64).toString("base64") }, {}, /envelope size is invalid/],
    ["wrong pinned hybrid key", envelope, { hybridPublicKeyBase64: Buffer.alloc(1984, 7).toString("base64") }, /signature is invalid/],
    ["short pinned hybrid key", envelope, { hybridPublicKeyBase64: Buffer.alloc(32, 7).toString("base64") }, /hybrid public key is invalid/],
    ["ML-DSA verifier rejects", envelope, { mldsa65: { verify: () => false } }, /signature is invalid/]
  ];
  for (const [name, candidate, overrides, pattern] of cases) {
    await t.test(name, () => assert.rejects(() => verifyHybrid(candidate, overrides), pattern));
  }
  // An Ed25519 v1 envelope is never accepted under the hybrid pin's id.
  await assert.rejects(
    () => verify(signedEnvelope(undefined, { public_key_id: hybridFixture.public_key_id }), {
      hybridPublicKeyBase64: hybridFixture.public_key_base64,
      hybridPublicKeyID: hybridFixture.public_key_id
    }),
    /metadata is invalid/
  );
});

test("a browser without Ed25519 WebCrypto cannot verify hybrid evidence either", async () => {
  const unsupported = {
    subtle: {
      importKey: async () => { throw new DOMException("Unrecognized name.", "NotSupportedError"); },
      verify: async () => true
    }
  };
  await assert.rejects(() => verifyHybrid(hybridFixture.envelope, { cryptoImpl: unsupported }), (error) => {
    assert.ok(error instanceof ContinuityUnsupportedError);
    assert.equal(classifyContinuityFailure(error), "unsupported");
    return true;
  });
});
