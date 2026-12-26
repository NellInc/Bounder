import assert from "node:assert/strict";
import test from "node:test";

import {
  BENCHMARK_NOW_MS,
  PROCESS_CPU_CLOCK,
  makeBenchmarkHeartbeat,
  runBenchmarkCli,
  runObservabilityBenchmark
} from "../scripts/benchmark-observability.mjs";
import { aggregateFleetSnapshot } from "../runtime/observability/guardian-fleet-state.js";

test("reference observability benchmark reports bounded payloads and one-pass aggregation without overclaiming", async () => {
  const cpuTicks = [100, 125];
  const wallTicks = [500, 550];
  const result = await runObservabilityBenchmark({
    guardianCount: 1_000,
    cpuClock: { now: () => cpuTicks.shift() },
    wallClock: { now: () => wallTicks.shift() },
    warmupRuns: 0,
    measuredRuns: 1
  });
  assert.equal(result.passed, true);
  assert.equal(result.guardian_count, 1_000);
  assert.equal(result.aggregation_cpu_ms, 25);
  assert.deepEqual(result.aggregation_cpu_samples_ms, [25]);
  assert.equal(result.aggregation_wall_ms, 50);
  assert.deepEqual(result.aggregation_wall_samples_ms, [50]);
  assert.deepEqual(result.measurement, {
    pass_fail: "process-cpu-time",
    diagnostic: "monotonic-wall-time"
  });
  assert.equal(result.warmup_runs, 0);
  assert.equal(result.measured_runs, 1);
  assert.ok(result.sizes.heartbeat_bytes < result.limits.heartbeat_bytes);
  assert.ok(result.sizes.snapshot_bytes < result.limits.snapshot_bytes);
  assert.ok(result.sizes.event_bytes < result.limits.event_bytes);
  assert.deepEqual(result.does_not_establish, ["production capacity", "Guardian decision latency", "hardware performance"]);
  assert.equal(makeBenchmarkHeartbeat(0, BENCHMARK_NOW_MS).generated_at, "2026-08-31T12:00:00.000Z");
  assert.equal(Number.isFinite(PROCESS_CPU_CLOCK.now()), true);
});

test("benchmark enforces count and byte or time failures and its CLI emits stable JSON", async () => {
  await assert.rejects(() => runObservabilityBenchmark({ guardianCount: 0 }), /count/);
  await assert.rejects(() => runObservabilityBenchmark({ warmupRuns: -1 }), /warmup/);
  await assert.rejects(() => runObservabilityBenchmark({ measuredRuns: 2 }), /odd integer/);
  const failed = await runObservabilityBenchmark({
    guardianCount: 10_000,
    cpuClock: { now: (() => { const values = [0, 3_000]; return () => values.shift(); })() },
    wallClock: { now: (() => { const values = [0, 1]; return () => values.shift(); })() },
    warmupRuns: 0,
    measuredRuns: 1
  });
  assert.equal(failed.passed, false);
  assert.match(failed.failures[0], /aggregation_cpu_ms/);
  // An aggregation that drops Guardians is faster and must still fail: speed of a wrong answer is
  // not observability performance.
  for (const aggregator of [
    (input) => ({ ...aggregateFleetSnapshot(input), observed_guardians: 0 }),
    (input) => aggregateFleetSnapshot({ ...input, heartbeats: input.heartbeats.slice(1) }),
    () => undefined
  ]) {
    const wrong = await runObservabilityBenchmark({ guardianCount: 50, warmupRuns: 0, measuredRuns: 1, aggregator });
    assert.equal(wrong.passed, false);
    assert.match(wrong.failures.join("\n"), /aggregation result is incorrect/);
  }
  const messages = [];
  const result = await runBenchmarkCli([], { log: (message) => messages.push(message) }, {
    guardianCount: 1_000,
    cpuClock: { now: (() => { const values = [0, 25, 25, 60, 60, 105, 105, 160]; return () => values.shift(); })() },
    wallClock: { now: (() => { const values = [0, 40, 40, 90, 90, 150, 150, 220]; return () => values.shift(); })() },
    warmupRuns: 0,
    measuredRuns: 1
  });
  assert.equal(result.passed, true);
  assert.equal(JSON.parse(messages[0]).version, "bounder-observability-benchmark/v2");
  assert.equal(result.aggregation_cpu_ms, 25);
  assert.deepEqual(Object.keys(result.workloads), ["synchronized", "staggered", "expired", "partial"]);
  assert.deepEqual(Object.values(result.workloads).map((report) => report.aggregation_cpu_ms), [25, 35, 45, 55]);
  assert.deepEqual(Object.values(result.workloads).map((report) => report.aggregation_wall_ms), [40, 50, 60, 70]);
  await assert.rejects(() => runBenchmarkCli(["--bad"]), /unknown/);
});

test("staggering advances receipt and generation together, expiry and missing reports remain distinct", async () => {
  for (const workload of ["synchronized", "staggered", "expired", "partial"]) {
    const report = await runObservabilityBenchmark({
      workload, guardianCount: 21, warmupRuns: 0, measuredRuns: 1,
      aggregator(input) {
        assert.equal(input.expectedGuardians.length, 21);
        assert.equal(input.heartbeats.length, workload === "partial" ? 18 : 21);
        assert.equal(input.receivedAtMs.size, input.heartbeats.length);
        for (const heartbeat of input.heartbeats) {
          const index = Number(heartbeat.guardian_id.slice(-5));
          const expired = workload === "expired" && index % 10 === 0;
          const age = (workload === "synchronized" ? 0 : index) + (expired ? 60_000 : 0);
          assert.equal(input.receivedAtMs.get(heartbeat.guardian_id), BENCHMARK_NOW_MS - age);
          assert.equal(Date.parse(heartbeat.generated_at), BENCHMARK_NOW_MS - age);
        }
        return aggregateFleetSnapshot(input);
      }
    });
    assert.equal(report.correct, true);
    assert.equal(report.passed, true);
    assert.deepEqual(report.observed, report.expected);
    assert.equal(report.observed.heartbeat_expired, workload === "expired" ? 3 : 0);
    assert.equal(report.observed.missing_heartbeat, workload === "partial" ? 3 : 0);
    assert.equal(report.observed.complete, workload !== "partial");
    assert.equal(report.observed.healthy, workload === "synchronized" || workload === "staggered");
  }
  const missing = await runObservabilityBenchmark({ workload: "partial", guardianCount: 1 });
  assert.equal(missing.passed, true);
  assert.equal(missing.observed.observed_guardians, 0);
  await assert.rejects(() => runObservabilityBenchmark({ workload: "unknown" }), /workload/);
});

test("a fast wrong result in any measured run fails the corresponding workload", async () => {
  for (const workload of ["synchronized", "staggered", "expired", "partial"]) {
    let run = 0;
    const report = await runObservabilityBenchmark({
      workload, guardianCount: 20, warmupRuns: 0, measuredRuns: 3,
      cpuClock: { now: () => 0 }, wallClock: { now: () => 0 },
      aggregator(input) {
        const snapshot = aggregateFleetSnapshot(input);
        if (++run !== 2) return snapshot;
        return { ...snapshot, reason_counts: { ...snapshot.reason_counts, heartbeat_expired: 1 } };
      }
    });
    assert.equal(report.correct, false);
    assert.equal(report.passed, false);
    assert.match(report.failures[0], /aggregation result is incorrect: run 2, heartbeat_expired/);
  }
});

test("CLI fails a slow degraded workload independently of the healthy baseline and wall clock", async () => {
  const ticks = [0, 1, 1, 2, 2, 5, 5, 6];
  let wall = 0;
  let receipt;
  await assert.rejects(() => runBenchmarkCli([], { log: (message) => { receipt = JSON.parse(message); } }, {
    guardianCount: 10, budgets: { fleet_max_guardians: 10, aggregation_10000_max_cpu_ms: 2 },
    warmupRuns: 0, measuredRuns: 1,
    cpuClock: { now: () => ticks.shift() }, wallClock: { now: () => (wall += 1000) }
  }), /expired: aggregation_cpu_ms/);
  assert.equal(receipt.passed, false);
  assert.equal(receipt.workloads.synchronized.passed, true);
  assert.equal(receipt.workloads.expired.passed, false);
  assert.equal(receipt.workloads.expired.cpu_limit_ms, 2);
  assert.equal(receipt.workloads.expired.correct, true);
  assert.equal(receipt.workloads.partial.passed, true);
});
