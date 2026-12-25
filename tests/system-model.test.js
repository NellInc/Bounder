import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  descriptorDirectory,
  descriptorPath,
  gitChangedPaths,
  loadSystemModel,
  matchesPathPattern,
  pathPatternToRegExp,
  planForPaths,
  relativeFromRoot,
  repositoryRoot,
  validateSystemModel
} from "../scripts/lib/system-model.mjs";

const [descriptor, schema, packageJson] = await Promise.all([
  readFile(new URL("../system/bounder-system.v1.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../system/bounder-system.v1.schema.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../package.json", import.meta.url), "utf8").then(JSON.parse)
]);
const clone = structuredClone;

async function validate(model, overrides = {}) {
  return validateSystemModel(model, { root: repositoryRoot, schema, packageJson, requirePaths: false, ...overrides });
}

test("canonical system descriptor validates every role, component, artifact, command, proof, impact, path, and budget edge", async () => {
  const model = await loadSystemModel();
  assert.equal(model.schema_version, "bounder-system/v1");
  assert.equal(model.components.some(({ id }) => id === "fleet_observability_reference"), true);
  assert.equal(model.proof_classes.some(({ id }) => id === "observability_performance"), true);
  assert.equal(Object.isFrozen(model), true);
  assert.equal((await validate(clone(descriptor))).components.size, descriptor.components.length);
  assert.equal(descriptorPath, "system/bounder-system.v1.json");
  assert.match(descriptorDirectory(), /system$/);
  assert.equal(relativeFromRoot(repositoryRoot, new URL("../package.json", import.meta.url).pathname), "package.json");
});

test("descriptor semantic validation rejects duplicate ids, unknown references, cycles, uncovered components, invalid budgets, and missing package commands", async () => {
  const cases = [
    ["duplicate", (model) => model.roles.push(clone(model.roles[0])), /duplicate role/],
    ["unknown role", (model) => { model.components[0].role = "missing"; }, /unknown id/],
    ["unknown artifact", (model) => { model.components[0].inputs = ["missing"]; }, /unknown id/],
    ["self cycle", (model) => { model.components[0].depends_on = [model.components[0].id]; }, /depends on itself/],
    ["dependency cycle", (model) => { model.components[0].depends_on = [model.components[1].id]; model.components[1].depends_on = [model.components[0].id]; }, /cycle/],
    ["uncovered", (model) => { model.components.push({ ...clone(model.components.at(-1)), id: "uncovered_component", source_paths: ["package.json"] }); }, /no impact rule/],
    ["interval", (model) => { model.budgets.attention_interval_ms = 70_000; }, /out of order/],
    ["expiry", (model) => { model.budgets.stable_interval_ms = 90_000; }, /expire/],
    ["one lost report", (model) => { model.budgets.stable_interval_ms = 60_000; }, /one lost report/],
    ["payload", (model) => { model.budgets.event_max_bytes = 20_000; }, /payload budgets/],
    ["missing script", (model) => { model.commands[0].argv = ["npm", "run", "missing"]; }, /missing package script/]
  ];
  for (const [name, mutate, pattern] of cases) {
    const model = clone(descriptor);
    mutate(model);
    await assert.rejects(() => validate(model), pattern, name);
  }
});

test("path matching is anchored and changed-path plans accumulate overlapping rules in descriptor order", () => {
  assert.equal(matchesPathPattern("schemas/a.json", "schemas/**"), true);
  assert.equal(matchesPathPattern("nested/a.html", "*.html"), false);
  assert.equal(matchesPathPattern("index.html", "*.html"), true);
  assert.equal(matchesPathPattern("runtime/observability/x.js", "runtime/observability/**"), true);
  assert.throws(() => pathPatternToRegExp("../outside"), /unsafe/);
  const plan = planForPaths(descriptor, ["runtime/observability/guardian-fleet-state.js"], { claim: "runtime_observability" });
  assert.deepEqual(plan.components, ["guardian_observability_reference", "fleet_observability_reference"]);
  assert.ok(plan.commands.includes("observability_test"));
  assert.equal(plan.commands.includes("browser"), false);
  assert.equal(plan.release_sensitive, false);
  assert.deepEqual(plan.unmatched_paths, []);
  const contractPlan = planForPaths(descriptor, ["schemas/creedspace-bounder-guardian-heartbeat-v1.schema.json"]);
  assert.ok(contractPlan.commands.includes("build"));
  assert.ok(contractPlan.commands.includes("browser"));
  assert.equal(contractPlan.release_sensitive, true);
  const unmatched = planForPaths(descriptor, ["unknown.file"]);
  assert.deepEqual(unmatched.unmatched_paths, ["unknown.file"]);
  // Fail closed: an undescribed path selects the complete gate rather than an empty plan.
  assert.deepEqual(unmatched.commands, ["verify"]);
  assert.equal(unmatched.release_sensitive, true);
  const mixed = planForPaths(descriptor, ["unknown.file", "runtime/observability/guardian-fleet-state.js"]);
  assert.ok(mixed.commands.includes("verify") && mixed.commands.includes("observability_test"));
  assert.throws(() => planForPaths(descriptor, ["package.json"], { claim: "missing" }), /unknown proof claim/);
  assert.throws(() => planForPaths(descriptor, [null]), /invalid/);
});

/* The reverse of the declared-path check: every file the repository tracks must be described by
   some impact rule. A new file outside every rule would otherwise reach the complete gate only
   through the fail-closed fallback, and its owner and documentation route would stay unknown. */
test("every tracked path is covered by an impact rule", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { stdout } = await promisify(execFile)("/usr/bin/git", ["-C", repositoryRoot, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxBuffer: 16 * 1024 * 1024 });
  const tracked = stdout.split("\0").filter(Boolean);
  const { access } = await import("node:fs/promises");
  const present = [];
  for (const path of tracked) {
    // A path deleted in the working tree but still in the index has nothing left to route.
    if (await access(new URL(`../${path}`, import.meta.url)).then(() => true, () => false)) present.push(path);
  }
  assert.ok(present.length > 100, "the repository inventory looks truncated");
  const plan = planForPaths(await loadSystemModel(), present);
  assert.deepEqual(plan.unmatched_paths, [], "extend an impact rule in system/bounder-system.v1.json, then run npm run system:generate");
});

test("working-tree changed-path discovery is read only and parses status and base-diff output", async () => {
  const calls = [];
  const statusRunner = async (command, args, options) => {
    calls.push({ command, args, options });
    return {
      stdout: Buffer.from(" M system/bounder-system.v1.json\0?? new-file.txt\0R  renamed-new.txt\0renamed-old.txt\0")
    };
  };
  const paths = await gitChangedPaths({ root: "/fixture", gitRunner: statusRunner });
  assert.deepEqual(paths, ["new-file.txt", "renamed-new.txt", "renamed-old.txt", "system/bounder-system.v1.json"]);
  assert.equal(calls[0].command, "/usr/bin/git");
  assert.deepEqual(calls[0].args.slice(0, 4), ["--no-optional-locks", "-C", "/fixture", "status"]);
  assert.equal(calls[0].args.includes("--porcelain=v1"), true);
  assert.equal(calls[0].options.env.GIT_OPTIONAL_LOCKS, "0");

  const againstHead = await gitChangedPaths({
    root: "/fixture",
    base: "HEAD",
    gitRunner: async (_command, args) => {
      assert.deepEqual(args.slice(0, 4), ["--no-optional-locks", "-C", "/fixture", "diff"]);
      return { stdout: Buffer.from("README.md\nsystem/bounder-system.v1.json\n") };
    }
  });
  assert.deepEqual(againstHead, ["README.md", "system/bounder-system.v1.json"]);
});

test("a committed move is planned from the place the file left as well as the place it went", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "bounder-moved-file-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => promisify(execFile)("/usr/bin/git", ["-C", root, ...args]);
  await git("init", "-q");
  await git("config", "user.email", "test@example.com");
  await git("config", "user.name", "Test");
  await git("config", "diff.renames", "true");
  await mkdir(join(root, "runtime"));
  await mkdir(join(root, "ui"));
  await writeFile(join(root, "runtime", "gate.js"), "export const gate = true;\n".repeat(20));
  await git("add", ".");
  await git("commit", "-qm", "before");
  await git("mv", "runtime/gate.js", "ui/gate.js");
  await git("commit", "-qm", "after");
  assert.deepEqual(await gitChangedPaths({ root, base: "HEAD~1" }), ["runtime/gate.js", "ui/gate.js"]);
});
