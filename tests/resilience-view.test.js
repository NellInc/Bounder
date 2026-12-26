import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fleetTourProof, markAffectedGuardians, renderContinuityProof, renderReplayReceipt } from "../ui/resilience-view.js";

const fixture = async (name) => JSON.parse(await readFile(new URL(`../data/bounder-${name}.v1.json`, import.meta.url), "utf8"));
const laboratory = await fixture("fleet-evidence");
const pilot = await fixture("staging-pilot");
const fields = (names) => Object.fromEntries(names.split(" ").map((key) => [key, {}]));

for (const id of ["coherent-snapshot-rollback", "continuity-lease-expiry"]) {
  test(`${id} shows only the selected recorded event through reset, rewind and replay`, () => {
    const scenario = laboratory.resilience.scenarios.find((entry) => entry.id === id);
    const card = { dataset: {}, classList: { toggle(name, active) { card[name] = active; } } };
    const values = fields("checkpoint-status checkpoint-code checkpoint-message");
    const receipt = fields("engine signature policy issuer subject sequence evidence evaluated hash reason adapter");
    for (const cursor of [-1, 0, 1, 2, 3, 1, -1, 0, 1, 2, 3]) {
      const event = scenario.events[cursor];
      renderContinuityProof(card, values, scenario, cursor);
      renderReplayReceipt(receipt, scenario, laboratory, event);
      assert.equal(card.hidden, false);
      assert.equal(card.dataset.checkpointState, event?.status ?? "ready");
      assert.equal(card["is-held"], event?.status === "held");
      assert.equal(values["checkpoint-status"].textContent, event?.status ?? "Ready");
      assert.equal(values["checkpoint-code"].textContent, event?.code ?? "None");
      assert.equal(values["checkpoint-message"].textContent, event?.message ?? "Awaiting replay");
      assert.equal(receipt.subject.textContent, `${scenario.affected_device} · Fleet laboratory`);
      assert.equal(receipt.sequence.textContent, event ? String(event.policy_sequence) : "Awaiting replay");
      assert.equal(receipt.reason.textContent, event?.message ?? "Awaiting replay");
      assert.equal(receipt.adapter.textContent, "Not recorded in timeline");
    }
    renderContinuityProof(card, values, laboratory.resilience.scenarios[0], 0);
    assert.equal(card.hidden, true);
    assert.equal(card.dataset.checkpointState, "ready");
  });
}

test("fault marks and accessible descriptions require the same exercise and recorded subject", () => {
  const rows = laboratory.devices.map(({ device_id }) => ({
    dataset: { deviceId: device_id, baseLabel: device_id },
    classList: { toggle(name, active) { this[name] = active; } },
    setAttribute(name, value) { this[name] = value; }
  }));
  const list = { querySelectorAll: () => rows };
  for (const [subject, count] of [["bounder-echo", 1], ["six canaries", 6], ["all guardians", 16]]) {
    for (const displayed of [laboratory, pilot, { ...laboratory }]) {
      markAffectedGuardians(list, subject, displayed, laboratory);
      const affected = rows.filter((row) => row.classList["is-affected"]);
      assert.equal(affected.length, displayed === laboratory ? count : 0);
      if (affected.length === 1) assert.equal(affected[0].dataset.deviceId, subject);
      for (const row of rows) {
        assert.equal(row["aria-label"].includes("affected by selected fault"), affected.includes(row));
      }
    }
  }
});

test("the tour names the selected exercise and counts only represented platform classes", () => {
  assert.match(fleetTourProof(pilot, "Recorded software pilot"), /^Recorded software pilot · 100 Guardians across 6 platform classes/);
  const proof = fleetTourProof(laboratory, "Recorded Fleet laboratory");
  assert.match(proof, /^Recorded Fleet laboratory · 16 Guardians\./);
  assert.doesNotMatch(proof, /100|platform classes/);
});
