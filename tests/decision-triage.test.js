import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  GEMINI_DECISIONS_ENDPOINT,
  OPENROUTER_DECISIONS_ENDPOINT,
  advisoryPreScreenWithInterlock,
  auditMissionAgainstPolicy,
  detectDecisionProvider,
  triageFleetObservability,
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
