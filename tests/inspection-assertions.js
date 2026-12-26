import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspectSystem, renderInspectionHuman } from "../scripts/system-inspect.mjs";

export async function assertInspectionIsolation(root) {
  const bare = await inspectSystem({ root });
  assert.equal(bare.health.last_aggregate_verification, null, "a repository without artifacts reports no aggregate verification");
  assert.equal(bare.health.generated_views_current, true);

  // A view that exists but no longer matches the descriptor is stale, exactly as system:check
  // reports it; presence alone is not currency.
  const impactView = join(root, ".github", "generated", "impact-rules.json");
  const currentView = await readFile(impactView, "utf8");
  await writeFile(impactView, currentView.replace('"rules": [', '"rules": [ '));
  const stale = await inspectSystem({ root });
  assert.equal(stale.health.generated_views_current, false);
  assert.match(renderInspectionHuman(stale), /generated views stale or missing/);
  await writeFile(impactView, currentView);

  await mkdir(join(root, "artifacts", "verification"), { recursive: true });
  await writeFile(join(root, "artifacts", "verification", "latest.json"), JSON.stringify({
    success: true,
    candidate: { commit: "abc" },
    phases: [{ id: "a", duration_ms: 40 }, { id: "b", duration_ms: "slow" }, { id: "c" }]
  }));
  const withReceipt = await inspectSystem({ root });
  assert.deepEqual(withReceipt.health.last_aggregate_verification, { success: true, candidate: { commit: "abc" }, duration_ms: 40 });

  await writeFile(join(root, "artifacts", "verification", "latest.json"), JSON.stringify({ success: "yes", phases: "none" }));
  const malformed = await inspectSystem({ root });
  assert.deepEqual(malformed.health.last_aggregate_verification, { success: false, candidate: null, duration_ms: null });

  const version = (await readFile(join(root, "VERSION"), "utf8")).trim();
  const manifestPath = join(root, "release", `bounder-reference-v${version}.manifest.json`);
  await writeFile(manifestPath, JSON.stringify({ canonical_interlock: { commit: "legacy" }, files: "not-a-list" }));
  const legacy = await inspectSystem({ root });
  assert.equal(legacy.release.manifest.missing, undefined);
  assert.deepEqual(legacy.release.manifest.pinned_paths, []);
  assert.deepEqual(legacy.health.provenance_completeness, { complete: 1, required: 1 });
  assert.equal(legacy.release.unpinned_public_schemas.length, legacy.schemas.count, "nothing is pinned by a manifest without a file list");

  await rm(manifestPath);
  const missing = await inspectSystem({ root });
  assert.equal(missing.release.manifest.missing, true);
  assert.deepEqual(missing.health.provenance_completeness, { complete: 0, required: 5 });
}
