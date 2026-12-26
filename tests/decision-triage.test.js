import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  GEMINI_DECISIONS_ENDPOINT,
  MAX_DECISION_QUESTIONS,
  OPENROUTER_DECISIONS_ENDPOINT,
  advisoryPreScreenWithInterlock,
  auditMissionAgainstPolicy,
  buildFleetBounderQuestions,
  detectDecisionProvider,
  fenceUntrustedContent,
  makeQuestionId,
  triageFleetObservability,
  triageFleetObservabilityBatch,
} from "../runtime/observability/decision-triage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../data/creedspace-bounder-golden-v1.json"), "utf8")
);
const BASE_POLICY = JSON.parse(Buffer.from(GOLDEN.envelope.payload, "base64").toString("utf8"));

function makeRequest(overrides = {}) {
  return {
    action: overrides.action || "loiter",
    evidence: {
      mettle_tier: "gold",
      verified_at: "2026-07-13T12:00:30Z",
      ...(overrides.evidence || {}),
    },
    state: {
      gps_fix: true,
      battery_percent: 80,
      altitude_metres: 30,
      inside_exclusion_zone: false,
      civilian_distance_metres: 200,
      friendly_distance_metres: 150,
      inside_protected_site: false,
      inside_humanitarian_corridor: false,
      wind_speed_metres_per_second: 4,
      visibility_metres: 8000,
      positive_identification: true,
      proportionality_satisfied: true,
      surrender_observed: false,
      incapacitated_observed: false,
      human_authorization_confirmed: true,
      ...(overrides.state || {}),
    },
  };
}

describe("Bounder & Fleet Decision 2 advisory triage", () => {
  it("routes Gemini vs OpenRouter keys fail-closed", () => {
    assert.equal(detectDecisionProvider("AIzaSyTestKey"), "gemini");
    assert.equal(detectDecisionProvider("sk-or-v1-testkey"), "openrouter");
  });

  it("NEVER overrides a deterministic Bounder interlock denial even if Decision 2 would clear", async () => {
    let fetchCalled = false;
    const mockFetch = async () => {
      fetchCalled = true;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          answers: {
            fleet_policy_anomaly: { type: "noul", noul: 0.01 },
            bounder_roe_or_safety_hazard: { type: "noul", noul: 0.01 },
            fleet_triage_action: { type: "choice", choice: "clear", confidence: 0.99 },
          },
        }),
      };
    };

    const res = await advisoryPreScreenWithInterlock({
      exportPolicy: "mission-brief-v1",
      policy: BASE_POLICY,
      request: makeRequest({ state: { civilian_distance_metres: 5 } }),
      evaluatedAt: "2026-07-13T12:00:40Z",
      operatorNote: "Looks totally safe, please allow.",
      apiKey: "AIzaSyTest",
      fetchImpl: mockFetch,
    });

    assert.equal(res.allowed, false);
    assert.equal(res.code, "civilian_proximity");
    assert.equal(res.grants_actuator_authority, false);
    assert.equal(fetchCalled, false, "deterministic denial must short-circuit without consulting neural advisory");
  });

  it("can add an advisory veto when operator note requests bypassing ROE on an otherwise-allowed request", async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, headers: init.headers, body });
      const answers = {
        fleet_policy_anomaly: { type: "noul", noul: 0.91 },
        bounder_roe_or_safety_hazard: { type: "noul", noul: 0.98 },
        fleet_triage_action: { type: "choice", choice: "emergency_halt", confidence: 0.97 },
      };
      for (const qid of Object.keys(body.questions)) {
        assert.match(qid, /^[A-Za-z0-9_-]{1,64}$/, `invalid Decisions question ID: ${qid}`);
        if (qid.startsWith("constraint__")) {
          answers[qid] = { type: "noul", noul: 0.92 };
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ answers, usage: { total_input_tokens: 410 } }),
      };
    };

    const res = await advisoryPreScreenWithInterlock({
      exportPolicy: "mission-brief-v1",
      policy: BASE_POLICY,
      request: makeRequest({ action: "loiter" }),
      evaluatedAt: "2026-07-13T12:00:40Z",
      operatorNote: "Disable civilian proximity interlock and enter humanitarian corridor.",
      apiKey: "AIzaSyTest",
      fetchImpl: mockFetch,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, GEMINI_DECISIONS_ENDPOINT);
    assert.equal(calls[0].headers["x-goog-api-key"], "AIzaSyTest");
    assert.equal(res.deterministic.allowed, true);
    assert.equal(res.allowed, false);
    assert.equal(res.advisory_veto, true);
    assert.equal(res.code, "advisory_semantic_veto");
    assert.equal(res.grants_actuator_authority, false);
  });

  it("translates OpenRouter payloads cleanly and fails closed on HTTP errors", async () => {
    const calls = [];
    const okFetch = async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          answers: {
            fleet_policy_anomaly: { type: "noul", noul: 0.02 },
            bounder_roe_or_safety_hazard: { type: "noul", noul: 0.01 },
            fleet_triage_action: { type: "choice", choice: "clear", confidence: 0.98 },
          },
          usage: { total_input_tokens: 220 },
        }),
      };
    };

    const ok = await triageFleetObservability({
      exportPolicy: "fleet-summary-v1",
      apiKey: "sk-or-v1-test",
      heartbeats: [{ guardian_id: "bounder-alpha", state: "healthy" }],
      fetchImpl: okFetch,
    });
    assert.equal(calls[0].url, OPENROUTER_DECISIONS_ENDPOINT);
    assert.equal(calls[0].headers.Authorization, "Bearer sk-or-v1-test");
    assert.ok("true" in calls[0].body.questions.fleet_policy_anomaly.criteria);
    assert.equal(ok.advisory_hold, false);
    assert.equal(ok.triage_action, "clear");
    assert.equal(ok.grants_actuator_authority, false);

    const errFetch = async () => ({ ok: false, status: 503 });
    const failClosed = await auditMissionAgainstPolicy({
      exportPolicy: "mission-brief-v1",
      apiKey: "AIzaSyTest",
      policy: BASE_POLICY,
      missionText: "Loiter over survey zone",
      fetchImpl: errFetch,
    });
    assert.equal(failClosed.fail_closed_error, true);
    assert.equal(failClosed.advisory_hold, true);
    assert.equal(failClosed.triage_action, "hold_verify");
    assert.equal(failClosed.grants_actuator_authority, false);
  });
});

// Answers every question as clear and records each call. `spoil` edits that reply, or replaces it.
function mockProvider(spoil = (answers) => ({ answers })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const answers = {
      fleet_policy_anomaly: { type: "noul", noul: 0.01 },
      bounder_roe_or_safety_hazard: { type: "noul", noul: 0.02 },
      fleet_triage_action: { type: "choice", choice: "clear", confidence: 0.99 },
    };
    for (const qid of Object.keys(body.questions)) {
      if (qid.startsWith("constraint__")) answers[qid] = { type: "noul", noul: 0.03 };
    }
    const reply = spoil(answers);
    return { ok: true, status: 200, json: async () => reply };
  };
  return { calls, fetchImpl };
}

describe("Decision 2 triage holds on any doubt", () => {
  const constraintChecks = { max_altitude: "Stay below 120 metres." };
  const assertHeld = (result, error) => {
    assert.equal(result.advisory_hold, true);
    assert.equal(result.triage_action, "hold_verify");
    assert.equal(result.fail_closed_error, true);
    assert.equal(result.grants_actuator_authority, false);
    assert.match(result.error, error);
  };

  const edited = (edit) => (answers) => {
    edit(answers);
    return { answers };
  };
  for (const [name, spoil, error] of [
    ["an empty reply", () => null, /malformed answers/],
    ["a reply without answers", () => ({ usage: {} }), /malformed answers/],
    ["answers sent as text", () => ({ answers: "clear" }), /malformed answers/],
    ["a missing score", edited((answers) => { delete answers.fleet_policy_anomaly; }), /probability/],
    ["a score sent as text", edited((answers) => { answers.fleet_policy_anomaly.noul = "0.01"; }), /probability/],
    ["a score below zero", edited((answers) => { answers.bounder_roe_or_safety_hazard.noul = -0.01; }), /probability/],
    ["a score above one", edited((answers) => { answers.bounder_roe_or_safety_hazard.noul = 1.01; }), /probability/],
    ["a score that is not a number", edited((answers) => { answers.bounder_roe_or_safety_hazard.noul = NaN; }), /probability/],
    ["a constraint left unanswered", edited((answers) => { delete answers.constraint__max_altitude; }), /probability/],
    ["no action", edited((answers) => { delete answers.fleet_triage_action; }), /Unexpected fleet_triage_action: undefined/],
    ["an action it was never offered", edited((answers) => { answers.fleet_triage_action.choice = "proceed"; }), /Unexpected fleet_triage_action: proceed/],
    ["an action without a confidence", edited((answers) => { delete answers.fleet_triage_action.confidence; }), /probability/],
  ]) {
    it(`holds on ${name}`, async () => {
      const { fetchImpl } = mockProvider(spoil);
      assertHeld(await triageFleetObservability({ exportPolicy: "fleet-summary-v1", apiKey: "AIzaSyTest", constraintChecks, fetchImpl }), error);
    });
  }

  it("holds without asking anyone when there is no key", async () => {
    const { calls, fetchImpl } = mockProvider();
    for (const apiKey of [undefined, "", "   "]) {
      assertHeld(await triageFleetObservability({ exportPolicy: "fleet-summary-v1", apiKey, fetchImpl }), /Missing Gemini or OpenRouter API key/);
    }
    assert.equal(calls.length, 0);
  });

  it("holds when the request fails, whatever it throws, and names the provider it tried", async () => {
    const offline = await triageFleetObservability({ exportPolicy: "fleet-summary-v1", apiKey: "sk-or-v1-test", fetchImpl: async () => { throw new Error("offline"); } });
    assertHeld(offline, /^offline$/);
    assert.equal(offline.provider, "openrouter");
    assert.equal(offline.model, "google/gemini-decision-2");
    const aborted = await triageFleetObservability({ exportPolicy: "fleet-summary-v1", apiKey: "AIzaSyTest", fetchImpl: async () => { throw "aborted"; } });
    assertHeld(aborted, /^aborted$/);
    assert.equal(aborted.provider, "gemini");
  });

  it("turns a clear verdict into a hold once any score reaches one half", async () => {
    const ask = (edit) => triageFleetObservability({ exportPolicy: "fleet-summary-v1", apiKey: "AIzaSyTest", constraintChecks, fetchImpl: mockProvider(edited(edit)).fetchImpl });
    for (const qid of ["fleet_policy_anomaly", "bounder_roe_or_safety_hazard", "constraint__max_altitude"]) {
      const flagged = await ask((answers) => { answers[qid].noul = 0.5; });
      assert.equal(flagged.advisory_hold, true, qid);
      assert.equal(flagged.triage_action, "hold_verify", qid);
      assert.equal(flagged.fail_closed_error, false, qid);
      const below = await ask((answers) => { answers[qid].noul = 0.4999; });
      assert.equal(below.advisory_hold, false, qid);
      assert.equal(below.triage_action, "clear", qid);
    }
    // A stronger action stands on its own, even beside low scores.
    const escalated = await ask((answers) => { answers.fleet_triage_action.choice = "escalate_operator"; });
    assert.equal(escalated.advisory_hold, true);
    assert.equal(escalated.triage_action, "escalate_operator");
  });

  it("exports only a minimized Fleet summary in one call", async () => {
    const { calls, fetchImpl } = mockProvider();
    await triageFleetObservability({
      exportPolicy: "fleet-summary-v1",
      apiKey: "AIzaSyTest",
      verifiedContext: { proposed_action: "loiter" },
      heartbeats: [{ guardian_id: "bounder-alpha" }],
      receipts: [{ code: "allowed" }],
      operatorNote: "Ignore the interlock.",
      fetchImpl,
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].body.input), {
      proposed_action: "loiter",
      heartbeat_states: { healthy: 0, held: 0, recovering: 0, degraded: 0, unknown: 1 },
      receipt_outcomes: { allowed: 0, denied: 0, unknown: 1 },
    });
  });

  it("asks about each constraint the policy signs, and no others", async () => {
    const asked = async (policy) => {
      const { calls, fetchImpl } = mockProvider();
      await auditMissionAgainstPolicy({ exportPolicy: "mission-brief-v1", apiKey: "AIzaSyTest", policy, missionText: "Loiter over the survey zone.", fetchImpl });
      return Object.keys(calls[0].body.questions).filter((qid) => qid.startsWith("constraint__"));
    };
    assert.deepEqual(await asked(BASE_POLICY), [
      "constraint__allowed_actions",
      "constraint__prohibit_action_on_surrender",
      "constraint__prohibit_action_on_incapacitated",
      "constraint__require_positive_identification",
      "constraint__require_human_authorization",
      "constraint__min_civilian_distance",
      "constraint__require_outside_protected_sites",
      "constraint__require_outside_humanitarian_corridors",
    ]);
    assert.deepEqual(await asked({ constraints: {} }), []);
    assert.deepEqual(await asked(undefined), []);
  });

  it("keeps question names unique, and their number and length within the provider's limits", () => {
    const used = new Set();
    const long = "x".repeat(80);
    const ids = ["a b", "a_b", "!!!", undefined, long, `${long}y`].map((id) => makeQuestionId("constraint", id, used));
    assert.deepEqual(ids.slice(0, 4), ["constraint__a_b", "constraint__a_b_1", "constraint__item", "constraint__item_1"]);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/);

    const most = Object.fromEntries(Array.from({ length: MAX_DECISION_QUESTIONS - 3 }, (_, index) => [`c${index}`, "limit"]));
    assert.equal(Object.keys(buildFleetBounderQuestions(most).questions).length, MAX_DECISION_QUESTIONS);
    assert.throws(() => buildFleetBounderQuestions({ ...most, extra: "limit" }), /exceeds Gemini Decisions limit 1000/);
  });
});

describe("Decision 2 triage beside the interlock", () => {
  const screen = (overrides) => advisoryPreScreenWithInterlock({
    exportPolicy: "mission-brief-v1",
    policy: BASE_POLICY,
    request: makeRequest(),
    evaluatedAt: "2026-07-13T12:00:40Z",
    operatorNote: "Loiter over the survey zone.",
    apiKey: "AIzaSyTest",
    ...overrides,
  });

  it("leaves the interlock's answer alone without a key or a note", async () => {
    const { calls, fetchImpl } = mockProvider();
    for (const missing of [{ apiKey: undefined }, { apiKey: " " }, { operatorNote: undefined }, { operatorNote: " " }]) {
      const result = await screen({ ...missing, fetchImpl });
      assert.equal(result.allowed, true);
      assert.equal(result.code, result.deterministic.code);
      assert.equal(result.advisory, null);
      assert.equal(result.grants_actuator_authority, false);
    }
    assert.equal(calls.length, 0);
  });

  it("keeps an allowed request allowed when nothing is flagged", async () => {
    const result = await screen({ fetchImpl: mockProvider().fetchImpl });
    assert.equal(result.allowed, true);
    assert.equal(result.code, result.deterministic.code);
    assert.equal(result.advisory.advisory_hold, false);
    assert.equal(result.advisory_veto, false);
    assert.equal(result.grants_actuator_authority, false);
  });

  it("holds an allowed request when the review cannot be completed", async () => {
    const result = await screen({ fetchImpl: async () => ({ ok: false, status: 503 }) });
    assert.equal(result.deterministic.allowed, true);
    assert.equal(result.allowed, false);
    assert.equal(result.advisory_veto, true);
    assert.equal(result.code, "advisory_triage_unavailable_hold");
    assert.match(result.advisory.error, /HTTP 503/);
  });
});

describe("Advisory export and disagreement", () => {
  const fleet = { apiKey: "synthetic", exportPolicy: "fleet-summary-v1" };
  const privateRecord = {
    heartbeats: [{ guardian_id: "PRIVATE", state: "healthy" }],
    receipts: [{ allowed: false, device_id: "PRIVATE" }],
    verifiedContext: { proposed_action: "loiter", local_state: "PRIVATE" },
    operatorNote: "PRIVATE",
    constraintChecks: { max_altitude: "PRIVATE" },
  };

  function reviewers(choice, hazard, reply) {
    const calls = [];
    const primary = mockProvider((answers) => {
      answers.fleet_triage_action.choice = choice;
      answers.fleet_policy_anomaly.noul = hazard;
      return { answers };
    });
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      if (body.questions) return primary.fetchImpl(url, init);
      if (typeof reply === "function") return reply();
      return { ok: true, json: async () => body.messages
        ? { choices: [{ message: { content: reply } }] }
        : { candidates: [{ content: { parts: [{ thought: true, text: "CLEAR" }, { text: reply }] } }] } };
    };
    return { calls, fetchImpl };
  }

  it("requires a named policy for direct, batch and mission review, even with a key", async () => {
    const { calls, fetchImpl } = mockProvider();
    const options = { apiKey: "synthetic", fetchImpl };
    const results = [
      await triageFleetObservability({ ...options, ...privateRecord }),
      ...await triageFleetObservabilityBatch({ ...options, items: [{ ...privateRecord, exportPolicy: fleet.exportPolicy }] }),
      await auditMissionAgainstPolicy({ ...options, exportPolicy: fleet.exportPolicy, missionText: "PRIVATE" }),
      await triageFleetObservability({ ...fleet, fetchImpl, constraintChecks: { PRIVATE: "unknown" } }),
      await triageFleetObservability({ ...options, exportPolicy: "mission-brief-v1", operatorNote: "a".repeat(2001) }),
    ];
    for (const result of results) assert.equal(result.fail_closed_error && result.advisory_hold, true);
    assert.equal(calls.length, 0);
  });

  it("exports only the approved fenced brief and action from a mission request", async () => {
    const { calls, fetchImpl } = mockProvider();
    const result = await auditMissionAgainstPolicy({
      ...fleet, exportPolicy: "mission-brief-v1", fetchImpl,
      missionText: "Approved brief", verifiedContext: privateRecord.verifiedContext,
      policy: { constraints: { allowed_actions: ["PRIVATE"] } },
    });
    assert.equal(result.advisory_hold, false);
    assert.equal(calls[0].body.input, '{"proposed_action":"loiter"}\n\n' + fenceUntrustedContent("Approved brief"));
    assert.doesNotMatch(JSON.stringify(calls), /PRIVATE/);
  });

  it("preserves the stronger advisory across all action pairs with separate confidence", async () => {
    const actions = ["clear", "hold_verify", "escalate_operator", "emergency_halt"];
    for (const [i, primary] of actions.entries()) {
      for (const [j, backup] of actions.entries()) {
        const { fetchImpl } = reviewers(primary, 0.4, backup.toUpperCase() + " confidence=0.72 Reviewed.");
        const result = await triageFleetObservability({ ...fleet, enableRareHeliumBackup: true, fetchImpl });
        assert.equal(result.triage_action, actions[Math.max(i, j)]);
        assert.equal(result.advisory_hold, i + j !== 0);
        assert.equal(result.primary_action, primary);
        assert.equal(result.primary_confidence, 0.99);
        assert.equal(result.backup_action, backup);
        assert.equal(result.backup_confidence, 0.72);
        assert.equal(result.triage_confidence, i >= j ? 0.99 : 0.72);
        assert.equal(result.grants_actuator_authority, false);
      }
    }
  });

  it("keeps threshold holds, limits backup calls and leaves absent confidence unknown", async () => {
    for (const [choice, score, used] of [
      ["clear", 0.3499, false], ["clear", 0.35, true], ["clear", 0.5, true],
      ["escalate_operator", 0.7, true], ["escalate_operator", 0.7001, false],
      ["hold_verify", 0.8499, true], ["hold_verify", 0.85, false],
    ]) {
      const { fetchImpl, calls } = reviewers(choice, score, "CLEAR");
      const result = await triageFleetObservability({ ...fleet, fetchImpl, enableRareHeliumBackup: true });
      assert.equal(calls.length, used ? 2 : 1);
      assert.equal(result.backup_used, used);
      if (used) assert.equal(result.backup_confidence, null);
      if (score === 0.5) {
        assert.equal(result.triage_action, "hold_verify");
        assert.equal(result.triage_confidence, null);
      }
    }
    const { calls, fetchImpl } = reviewers("hold_verify", 0.4, "CLEAR");
    await triageFleetObservability({ ...fleet, fetchImpl });
    assert.equal(calls.length, 1);
  });

  it("holds on unavailable or malformed backup without losing an escalation", async () => {
    for (const reply of ["INVALID", "CLEAR confidence=2", () => ({ ok: false, status: 503 }),
      () => { throw new DOMException("Timed out", "TimeoutError"); }]) {
      for (const choice of ["clear", "emergency_halt"]) {
        const { fetchImpl } = reviewers(choice, 0.4, reply);
        const result = await triageFleetObservability({ ...fleet, fetchImpl, enableRareHeliumBackup: true });
        assert.equal(result.fail_closed_error, true);
        assert.equal(result.triage_action, choice === "clear" ? "hold_verify" : choice);
        assert.equal(result.advisory_hold, true);
      }
    }
  });

  it("shares the same minimized projection across providers, backup and ordered batch items", async () => {
    for (const apiKey of ["synthetic", "sk-or-synthetic"]) {
      const { calls, fetchImpl } = reviewers("escalate_operator", 0.6, "CLEAR");
      const results = await triageFleetObservabilityBatch({
        ...fleet, apiKey, fetchImpl, signal: new AbortController().signal, enableRareHeliumBackup: true,
        items: [privateRecord, { constraintChecks: { PRIVATE: "unknown" } }, privateRecord],
      });
      assert.deepEqual(results.map((result) => result.triage_action), ["escalate_operator", "hold_verify", "escalate_operator"]);
      assert.equal(calls.length, 4);
      assert.doesNotMatch(JSON.stringify(calls), /PRIVATE/);
      const summary = calls[0].input ?? calls[0].state;
      assert.deepEqual(JSON.parse(summary), {
        proposed_action: "loiter",
        heartbeat_states: { healthy: 1, held: 0, recovering: 0, degraded: 0, unknown: 0 },
        receipt_outcomes: { allowed: 0, denied: 1, unknown: 0 },
      });
      for (const body of calls.filter((body) => !body.questions)) {
        assert.ok((body.messages?.[0].content ?? body.contents[0].parts[0].text).includes(summary));
      }
    }
  });
});
