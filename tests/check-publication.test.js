import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkPublication, confirmProducer, writePublicationOutputs } from "../scripts/check-publication.mjs";
import { inventoryHash } from "../scripts/generate-release-manifest-v2.mjs";

const hash = (s) => createHash("sha256").update(s).digest("hex");
const file = (path, s) => ({ path, bytes: Buffer.byteLength(s), sha256: hash(s) });
const source = "a".repeat(40);
const tree = "b".repeat(40);
const path = "release/bounder-reference-v1.2.14.manifest.json";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "bounder-publication-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = JSON.parse(await readFile(new URL("../" + path, import.meta.url)));
  const files = [file("VERSION", "1.2.14\n"), file("index.html", "site")];
  manifest.publisher_source.commit = source;
  manifest.files = files;
  manifest.build.public_inventory_sha256 = inventoryHash(files);
  manifest.observations = [{ ...manifest.observations[0], path: "index.html", sha256: hash("site") }];
  const [producer] = manifest.evidence_producers;
  producer.contracts = [files[0]];
  producer.outputs = [files[1]];
  await mkdir(join(root, "schemas"));
  const schema = "schemas/bounder-release-manifest-v2.schema.json";
  await writeFile(join(root, schema), await readFile(new URL("../" + schema, import.meta.url)));
  const destinations = [root, join(root, "_site")];
  const publish = async () => {
    for (const dir of destinations) await writeFile(join(dir, path), JSON.stringify(manifest));
  };
  for (const dir of destinations) {
    await mkdir(join(dir, "release"), { recursive: true });
    await writeFile(join(dir, "VERSION"), "1.2.14\n");
    await writeFile(join(dir, "index.html"), "site");
  }
  const history = { HEAD: `${tree} ${source}`, diff: "A\t" + path, status: "" };
  const runGit = async (_, args) => history[args[0] === "show" ? args.at(-1) : args[0]];
  const check = () => checkPublication({ root, publicPaths: ["VERSION", "index.html", "release"], runGit });
  return { root, manifest, producer, publish, history, check };
}

test("an unsealed candidate still binds the whole upload and the exact inventory handoff", async (t) => {
  const { root, check, history } = await fixture(t);
  const result = await check();
  assert.equal(result.mode, "unsealed");
  const output = join(root, "outputs");
  await writePublicationOutputs(result, output);
  const [, , inventory, digest] = (await readFile(output, "utf8")).trim().split("\n");
  assert.deepEqual(JSON.parse(inventory.slice(10)).files, result.files);
  assert.equal(digest, "digest=" + hash(inventory.slice(10)));
  await assert.rejects(writePublicationOutputs({ files: ["x".repeat(100_001)] }, output), /transfer limit/);
  history.status = " M index.html";
  await assert.rejects(check(), /differ from the publication commit/);
  await writeFile(join(root, "_site", "index.html"), "stale");
  await assert.rejects(check(), /Artifact differs/);
});

test("the Git-backed publication check refuses an uncommitted public file even if staging matches", async (t) => {
  const { root } = await fixture(t);
  // An empty local fixture has no historical checkout and no network dependency.
  await promisify(execFile)("/usr/bin/git", ["init", "-q", root]);
  await assert.rejects(checkPublication({ root, publicPaths: ["VERSION", "index.html", "release"] }),
    /Public sources differ from the publication commit/);
});

test("the seal adds exactly the current manifest, directly or through an unchanged merge", async (t) => {
  const { manifest, publish, check, history, producer } = await fixture(t);
  await publish();
  const result = await check();
  assert.equal(result.mode, "manifest");
  assert.equal(result.producer, producer.commit);
  assert.equal(result.files.at(-1).path, path);
  history.HEAD = tree + " first second";
  history.second = tree + " " + source;
  assert.deepEqual(await check(), result);
  history.second = "different " + source;
  await assert.rejects(check(), /unchanged seal tree/);
  history.HEAD = tree + " other";
  await assert.rejects(check(), /manifest-only/);
  history.HEAD = tree + " " + source;
  history.diff += "\nM\truntime/example.js";
  await assert.rejects(check(), /manifest-only/);
  history.diff = "A\t" + path;
  const original = structuredClone(manifest);
  for (const [change, failure] of [
    [() => { manifest.release_version = "1.2.13"; }, /release identity/],
    [() => { manifest.build.public_inventory_sha256 = hash("wrong"); }, /Manifest inventory/],
    [() => { manifest.observations[0].sha256 = hash("wrong"); }, /Observation/],
    [() => { producer.outputs = [file("index.html", "wrong")]; }, /disagree/],
    [() => { manifest.evidence_producers.push(producer); }, /release identity/]
  ]) {
    change();
    await publish();
    await assert.rejects(check(), failure);
    Object.assign(manifest, structuredClone(original));
    Object.assign(producer, manifest.evidence_producers[0]);
    manifest.evidence_producers[0] = producer;
  }
});

test("private confirmation requires the same generator, revision, inputs, contracts and outputs", async (t) => {
  const { root, publish, producer } = await fixture(t);
  await publish();
  const receipt = {
    version: "bounder-producer-derivation-verification/v2", success: true,
    producer: { commit: producer.commit, default_ref_contains_commit: true },
    producer_statement: {
      producer_source: { commit: producer.commit, repository: producer.repository },
      generator: { entrypoint: "scripts/export-website-artifacts.py", version: "1" },
      inputs: producer.inputs, contracts: producer.contracts, outputs: producer.outputs
    }
  };
  const confirm = (r) => confirmProducer({ root, derive: async () => ({ receipt: r }) });
  await confirm(receipt);
  for (const key of ["inputs", "contracts", "outputs"]) {
    const changed = structuredClone(receipt);
    changed.producer_statement[key][0].bytes++;
    await assert.rejects(confirm(changed), /Fresh producer/);
  }
  await assert.rejects(confirm({ ...receipt, success: false }), /Fresh producer/);
  await assert.rejects(confirm({ ...receipt, producer: { ...receipt.producer, default_ref_contains_commit: false } }), /Fresh producer/);
});

test("Pages gates deployment on explicit classification, private proof and inventory integrity", async () => {
  const workflow = await readFile(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8");
  const [verify, rest] = workflow.split("\n  producer:\n");
  const [producer, deploy] = rest.split("\n  deploy:\n");
  assert.doesNotMatch(verify + deploy, /secrets\./);
  assert.match(verify, /fetch-depth: 0/);
  assert.match(producer, /environment: producer-verification/);
  assert.match(producer, /--confirm-producer > "\$RUNNER_TEMP\/producer-derivation.log" 2>&1/);
  assert.match(deploy, /mode == 'unsealed' && needs.producer.result == 'skipped'/);
  assert.match(deploy, /needs.producer.outputs.confirmed == needs.verify.outputs.producer/);
  assert.ok(deploy.indexOf("sha256sum --check") >= 0 && deploy.indexOf("sha256sum --check") < deploy.indexOf("actions\/deploy-pages@"));
  assert.match(deploy, /--parity "\$RUNNER_TEMP\/inventory.json"/);
});
