import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os, { tmpdir } from "node:os";
import path, { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { repositoryRoot } from "../scripts/lib/system-model.mjs";
import { isolatedProducerWorktree } from "../scripts/verify-producer-derivation.mjs";
import { assertInspectionIsolation } from "./inspection-assertions.js";

if (process.env.GITHUB_ACTIONS !== "true" || process.env.BOUNDER_CHECKOUT_INTEGRATION !== "1") {
  throw new Error("Checkout integration requires an explicitly authorized Actions step");
}
const execFileAsync = promisify(execFile);

test("inspection reads verification receipts and manifests from the checkout it is given, not from ambient artifacts", async (t) => {
  // CI runs from a fresh clone with no artifacts/ directory, so every branch that depends on
  // a local receipt or manifest must be reachable from a fixture rather than from this
  // machine's history.
  const base = await mkdtemp(join(tmpdir(), "bounder-inspect-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "clone");
  await execFileAsync("git", ["clone", "--quiet", "--shared", "--no-checkout", repositoryRoot, root]);
  await execFileAsync("git", ["-C", root, "checkout", "--quiet", "HEAD", "--", "."]);
  // The inspector under test is this working tree's code, so the clone carries this working
  // tree's descriptor too; a committed descriptor may predate an uncommitted budget rule.
  const descriptorSource = await readFile(join(repositoryRoot, "system", "bounder-system.v1.json"));
  await writeFile(join(root, "system", "bounder-system.v1.json"), descriptorSource);
  // That descriptor may also name files added since HEAD; the loader requires every named path
  // to exist, so carry those working-tree files into the clone as well.
  for (const component of JSON.parse(descriptorSource).components) {
    for (const path of [...component.source_paths, ...component.test_paths].filter((entry) => !entry.includes("*"))) {
      try {
        await readFile(join(root, path));
      } catch {
        await mkdir(join(root, path, ".."), { recursive: true });
        await writeFile(join(root, path), await readFile(join(repositoryRoot, path)));
      }
    }
  }

  for (const view of ["_wiki/generated/task-routes.md", ".github/generated/impact-rules.json"]) {
    await writeFile(join(root, view), await readFile(join(repositoryRoot, view)));
  }

  await assertInspectionIsolation(root);
});

test("the generator runs in a fresh worktree of the inspected commit that ignored local files cannot reach", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bounder-producer-worktree-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkoutRoot = path.join(root, "checkout");
  await mkdir(checkoutRoot);
  const git = (...args) => execFileAsync("/usr/bin/git", ["-C", checkoutRoot, ...args]);
  await git("init", "-q");
  await git("config", "user.email", "test@example.com");
  await git("config", "user.name", "Test");
  await writeFile(path.join(checkoutRoot, ".gitignore"), ".env\n");
  await writeFile(path.join(checkoutRoot, "tracked"), "one\n");
  await git("add", ".");
  await git("commit", "-qm", "fixture");
  await writeFile(path.join(checkoutRoot, ".env"), "LOCAL_OVERRIDE=1\n");
  const commit = (await git("rev-parse", "HEAD")).stdout.trim();
  const scratchParent = path.join(root, "scratch");
  await mkdir(scratchParent);

  const workspace = await isolatedProducerWorktree({ producer: { root: checkoutRoot, commit }, scratchParent });
  assert.equal(await readFile(path.join(workspace.root, "tracked"), "utf8"), "one\n");
  await assert.rejects(() => readFile(path.join(workspace.root, ".env")), /ENOENT/);
  await workspace.assertUnchanged();
  await writeFile(path.join(workspace.root, "tracked"), "rewritten by the generator\n");
  await assert.rejects(() => workspace.assertUnchanged(), /modified its source checkout/);
  await workspace.dispose();
  const worktrees = (await git("worktree", "list", "--porcelain")).stdout.match(/^worktree /gmu) || [];
  assert.equal(worktrees.length, 1, "the temporary worktree is removed and pruned");
  assert.equal(await readFile(path.join(checkoutRoot, ".env"), "utf8"), "LOCAL_OVERRIDE=1\n", "the live checkout is untouched");
});
