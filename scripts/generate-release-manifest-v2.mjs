import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import { OS_METADATA_NAMES, canonicalPublicPaths, inspectPublicTree } from "./build-site.mjs";
import { DERIVATION_VERSION, PRODUCER_DEFAULT_REF, PRODUCER_REPOSITORY, validateRecordInventory } from "./verify-producer-derivation.mjs";
import { VERIFICATION_VERSION, hasFreshDerivation, COMPLETE_VERIFICATION_CLAIMS, phaseFailure, PRODUCER_VERIFICATION_CLAIMS } from "./verify.mjs";

export const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const PUBLISHER_REPOSITORY = "https://github.com/NellInc/Bounder";
export const HISTORICAL_MANIFEST_SHA256 = Object.freeze({
  "release/bounder-reference-v1.0.0.manifest.json": "4f01487f7c31897d8b9210c6efbd1971f1877eed510ad1d975ead72d46202e17",
  "release/bounder-reference-v1.0.1.manifest.json": "05ffe834e1f1d4d2c28980be95e12c2cb8d66bbaf89f89a379f3150be3f9b170",
  "release/bounder-reference-v1.0.2.manifest.json": "9aeabbc5da421e53535281cc67a59706ad0ccad3a67b7006dc1380977a68c785",
  "release/bounder-reference-v1.0.3.manifest.json": "656d39ffdf319e59098a0f42e52a72f62bb50855eba3e7bff5aeb228926ba7b4",
  "release/bounder-reference-v1.0.4.manifest.json": "302f5023a1769658e29ec8298e7405e2ac8762fe5bf3d805cf8ffd5fcf38d8b9",
  "release/bounder-reference-v1.1.0.manifest.json": "71dee2bdf9ab446d677d203fca8b93842a8c63b07109e86bc2fee1c07eca0556",
  "release/bounder-reference-v1.1.1.manifest.json": "6a7524407d25ff0d4d5783f07a01c76e0ee686e1107c3f10dfac6539f17ea73b",
  "release/bounder-reference-v1.1.2.manifest.json": "4cf34684204304f4d034f81111c27be86e84ffadceace544d73763e499aa553b",
  "release/bounder-reference-v1.2.0.manifest.json": "75e8162ea9af1c9b700191004cc1ec05ea99d6546b49eb54a667f73b7e87b599",
  "release/bounder-reference-v1.2.1.manifest.json": "cc04c1f52dc06374f401058b6807169745c0a5185f1cc2374155c9389ff7510a",
  "release/bounder-reference-v1.2.2.manifest.json": "33e42452818d60c3350c93c117132cadeb1345a0503311ea039afb8cbd0c6f02",
  "release/bounder-reference-v1.2.4.manifest.json": "9ed697436d1e37fb30098bb500295b439ce58bb7ff8fdb35b4457bbd15372e5a",
  "release/bounder-reference-v1.2.6.manifest.json": "469d1111bc2de33a91028d6fd2484bff97ce8b856b6ddffef47569d560f86e00",
  "release/bounder-reference-v1.2.7.manifest.json": "03da76eb23fad0a6f180faf9c7413e0ae4b18a98908f8d4232e3402f23e41bbe",
  "release/bounder-reference-v1.2.8.manifest.json": "100732763ffa20c0fbbb9248217b9dd59d06b78e15525e2fb1b009d86fd53468",
  "release/bounder-reference-v1.2.9.manifest.json": "1e826d91ba790800b4fb8d95dafeba9d70c5ce70d8c41226f12cdfbd27afb2e0",
  "release/bounder-reference-v1.2.10.manifest.json": "e81e912cb551f0f219f5c8e4dcafd04f96dadba943012235b34ba92ed9184d6c",
  "release/bounder-reference-v1.2.11.manifest.json": "c21aa149a12a7262c6a30f83b9bbc6a5aa7185c5eaa7addbda2ac21e322911cf",
  "release/bounder-reference-v1.2.12.manifest.json": "2b1b1992fbbaa1f2f329b29a8794c35972581caa70f21b83ad0dba61e5660bc2",
  "release/bounder-reference-v1.2.13.manifest.json": "63843328b4663d2eb80d99b2ac6fcb210a50b1197cc3b45a5c2d264aea386f15",
  "release/bounder-reference-v1.2.14.manifest.json": "897df699fe4985e011db7ea6e60b8342cd97592661547eac16b370acc4f62d8a"
});

const execFileAsync = promisify(execFile);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compare = (left, right) => left.localeCompare(right, "en");
// public_inventory_sha256 is sha256(JSON.stringify(files) + "\n") over the `files` array exactly
// as the manifest records it, so a verifier hashes the recorded array and never re-sorts it.
// Manifests v1.1.0 to v1.2.2 recorded `files` in ICU "en" collation, which a Go or Python
// verifier cannot reproduce from a tree; from v1.2.4 the order is UTF-16 code-unit order (the
// order build-site.mjs already uses), which every language can reproduce exactly.
export const compareInventoryPaths = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
export const MIRRORED_CONTRACT_PATHS = Object.freeze([
  "data/creedspace-bounder-ground-g1-golden-v1.json", "data/creedspace-bounder-ground-golden-v1.json",
  "data/creedspace-bounder-ground-profile-v1.example.json", "data/creedspace-bounder-manipulator-golden-v1.json",
  "data/creedspace-bounder-manipulator-profile-v1.example.json", "schemas/creedspace-bounder-ground-profile-v1.schema.json", "schemas/creedspace-bounder-manipulator-profile-v1.schema.json"
]);
const MIRRORED_CONTRACT_LIMITATION = "Mirrored Creed Space contract preview. It is not in the decision producer's evidence statement, so no producer derivation covers these bytes.";

async function git(root, args, { encoding = "utf8", maxBuffer = 64 * 1024 * 1024 } = {}) {
  const { stdout } = await execFileAsync("/usr/bin/git", ["--no-optional-locks", "-C", root, ...args], {
    encoding,
    maxBuffer,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }
  });
  return stdout;
}

export async function assertHistoricalManifests(root, expectedDigests = HISTORICAL_MANIFEST_SHA256) {
  for (const [path, expected] of Object.entries(expectedDigests)) {
    const bytes = await readFile(join(root, path));
    if (hash(bytes) !== expected) throw new Error(`historical manifest changed: ${path}`);
  }
  // Completeness is derived from the release directory rather than remembered by hand. A
  // manifest sealed by an earlier release but never added to the map above would otherwise stay
  // silently mutable, which is exactly the maintenance step that gets skipped.
  let sealed;
  try {
    sealed = await readdir(join(root, "release"));
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  for (const name of sealed.filter((entry) => entry.endsWith(".manifest.json")).sort(compare)) {
    const path = `release/${name}`;
    if (!Object.hasOwn(expectedDigests, path)) throw new Error(`sealed manifest is not pinned as immutable: ${path}`);
  }
}

export function assertReceipt(value, expectedVersion, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== expectedVersion || value.success !== true) {
    throw new Error(`${label} is not a successful ${expectedVersion} receipt`);
  }
}

export async function fileReceipt(path, expectedVersion, label) {
  const bytes = await readFile(path);
  const value = JSON.parse(bytes.toString("utf8"));
  assertReceipt(value, expectedVersion, label);
  return { value, sha256: hash(bytes) };
}

// A seal cites exactly one verification receipt, and the manifest keeps only its hash, so the
// receipt itself has to prove the complete gate ran against this producer tree. A receipt from a
// focused `--phase` run, a timed-out phase or a producer re-run after verification is refused.
export function assertCompleteVerification(receipt, producerCommit) {
  if (receipt.scope !== undefined && receipt.scope !== "complete") {
    throw new Error(`publisher verification receipt is a ${receipt.scope} run, not the complete gate`);
  }
  const failure = phaseFailure(receipt.phases);
  if (failure) throw new Error(`publisher verification receipt ${failure}`);
  const claims = new Set(Array.isArray(receipt.claims) ? receipt.claims : []);
  for (const claim of [...COMPLETE_VERIFICATION_CLAIMS, ...PRODUCER_VERIFICATION_CLAIMS]) {
    if (!claims.has(claim)) throw new Error(`publisher verification receipt does not claim ${claim}`);
  }
  const producerCommits = Array.isArray(receipt.candidate?.producer_commits) ? receipt.candidate.producer_commits : [];
  if (producerCommits.length !== 1 || producerCommits[0] !== producerCommit) {
    throw new Error(`publisher verification receipt was not produced against producer commit ${producerCommit}`);
  }
}

// The producer statement hashes the evidence it exported; the publisher inventory hashes the
// bytes being sealed. Where both name a path they must agree, or the manifest would pin one
// file under two different digests.
export function assertStatementMatchesInventory(statement, files) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  for (const record of [...(statement.contracts || []), ...(statement.outputs || [])]) {
    const file = byPath.get(record.path);
    if (file && (file.sha256 !== record.sha256 || file.bytes !== record.bytes)) {
      throw new Error(`producer statement and publisher inventory disagree on ${record.path}`);
    }
  }
  // Every shared contract and every published data/ output the producer derived must itself be
  // sealed. Otherwise the manifest would attest to producer bytes it does not pin. Producer-only
  // outputs (for example producer/...) are not published and are exempt.
  for (const record of [...(statement.contracts || []), ...(statement.outputs || []).filter(({ path }) => path.startsWith("data/"))]) {
    if (!byPath.has(record.path)) throw new Error(`producer statement names ${record.path}, which is absent from the publisher inventory`);
  }
}

export async function assertPublisherCommit(root, commit, files) {
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error("publisher commit must be a full lowercase Git SHA");
  const type = (await git(root, ["cat-file", "-t", commit])).trim();
  if (type !== "commit") throw new Error("publisher commit does not resolve to a commit");
  for (const file of files) {
    // An untracked or ignored file under a public path would otherwise surface as a bare
    // `git show` failure that names no cause.
    try {
      await git(root, ["cat-file", "-e", `${commit}:${file.path}`]);
    } catch {
      throw new Error(`untracked or ignored file under a public path: ${file.path} is not in commit ${commit}; remove it or commit it before sealing`);
    }
    const committed = Buffer.from(await git(root, ["show", `${commit}:${file.path}`], { encoding: null, maxBuffer: file.bytes + 1024 }));
    if (committed.byteLength !== file.bytes || hash(committed) !== file.sha256) {
      throw new Error(`publisher source differs from commit ${commit}: ${file.path}`);
    }
  }
}

// The inventory is read from the working tree, and assertPublisherCommit proves each file found
// there matches the commit. The reverse direction matters too: a tracked public file deleted
// locally would be left out of the seal while deploy-pages still publishes it from the commit.
export async function assertCommitInventoryComplete(root, commit, publicPaths, files) {
  const listing = await git(root, ["ls-tree", "-r", "-z", "--full-tree", "--name-only", commit, "--", ...publicPaths]);
  const sealed = new Set(files.map(({ path }) => path));
  const missing = listing.split("\0")
    .filter(Boolean)
    .filter((path) => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      return !OS_METADATA_NAMES.includes(name) && !name.startsWith("._");
    })
    .filter((path) => !sealed.has(path))
    .sort(compareInventoryPaths);
  if (missing.length) {
    throw new Error(`public files tracked in commit ${commit} are missing from the working tree: ${missing.join(", ")}; restore them before sealing`);
  }
}

export function inventoryHash(files) {
  return hash(Buffer.from(`${JSON.stringify(files)}\n`));
}

export async function buildManifestV2({
  root,
  publisherCommit,
  producerReceiptPath,
  verificationReceiptPath,
  publicPaths = canonicalPublicPaths,
  historicalManifestDigests = HISTORICAL_MANIFEST_SHA256
}) {
  await assertHistoricalManifests(root, historicalManifestDigests);
  const versionSource = await readFile(join(root, "VERSION"), "utf8");
  const releaseVersion = versionSource.endsWith("\n") ? versionSource.slice(0, -1) : "";
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(releaseVersion) || versionSource !== `${releaseVersion}\n`) {
    throw new Error("VERSION must contain one canonical release version and newline");
  }
  const [producerReceipt, verificationReceipt, publicEntries] = await Promise.all([
    fileReceipt(producerReceiptPath, DERIVATION_VERSION, "producer derivation"),
    fileReceipt(verificationReceiptPath, VERIFICATION_VERSION, "publisher verification"),
    inspectPublicTree({ root, publicPaths })
  ]);
  const statement = producerReceipt.value.producer_statement;
  if (!statement || statement.version !== "bounder-evidence-provenance/v1") throw new Error("producer receipt has no complete evidence statement");
  if (producerReceipt.value.producer.commit !== statement.producer_source.commit) throw new Error("producer receipt commit disagreement");
  // The manifest records discovery_ref "master" for the producer (the v2 schema fixes it), so the
  // seal refuses a producer commit that the derivation run did not see on that branch.
  if (producerReceipt.value.producer.default_ref_contains_commit !== true) {
    throw new Error(`producer commit ${statement.producer_source.commit} is not recorded as reachable from origin/${PRODUCER_DEFAULT_REF}, so the manifest's discovery_ref would be false; merge it into the producer's ${PRODUCER_DEFAULT_REF} branch, fetch, and re-run npm run verify:producer before sealing`);
  }

  const files = publicEntries.filter(({ type }) => type === "file").map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })).sort((left, right) => compareInventoryPaths(left.path, right.path));
  if (verificationReceipt.value.candidate?.publisher_commit !== publisherCommit || verificationReceipt.value.candidate?.dirty !== false) {
    throw new Error("publisher verification receipt is not for the clean source commit");
  }
  assertCompleteVerification(verificationReceipt.value, statement.producer_source.commit);
  await assertPublisherCommit(root, publisherCommit, files);
  await assertCommitInventoryComplete(root, publisherCommit, publicPaths, files);
  assertStatementMatchesInventory(statement, files);
  validateRecordInventory(statement.inputs, "producer inputs");
  if (producerReceipt.value.publisher?.commit !== publisherCommit || producerReceipt.value.publisher.repository !== PUBLISHER_REPOSITORY ||
      producerReceipt.value.producer.repository !== PRODUCER_REPOSITORY || statement.producer_source.repository !== PRODUCER_REPOSITORY ||
      statement.producer_source.clean !== true) throw new Error("producer receipt source identity mismatch");
  const { candidate } = verificationReceipt.value;
  if (!hasFreshDerivation(candidate) || candidate.producer_receipt_status.receipt_sha256 !== producerReceipt.sha256) {
    throw new Error("verification does not bind the exact fresh producer receipt");
  }
  const producerPaths = new Set([...(statement.contracts || []), ...(statement.outputs || [])].map(({ path }) => path));
  const timestamp = Number((await git(root, ["show", "-s", "--format=%ct", publisherCommit])).trim());
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error("publisher commit timestamp is invalid");
  const byPath = new Map(files.map((file) => [file.path, file]));
  const observation = (path, limitation) => {
    const file = byPath.get(path);
    if (!file) throw new Error(`recorded observation is missing from publisher inventory: ${path}`);
    return { path, classification: "recorded_observation", sha256: file.sha256, limitation };
  };
  return {
    manifest_version: "bounder-release-manifest/v2",
    release_version: releaseVersion,
    license: "Apache-2.0",
    generated_at: new Date(timestamp * 1000).toISOString().replace(".000Z", "Z"),
    publisher_source: { repository: PUBLISHER_REPOSITORY, commit: publisherCommit, discovery_ref: "main" },
    evidence_producers: [{
      role: "decision_producer",
      repository: statement.producer_source.repository,
      commit: statement.producer_source.commit,
      discovery_ref: PRODUCER_DEFAULT_REF,
      generator: `${statement.generator.entrypoint}@${statement.generator.version}`,
      inputs: statement.inputs,
      contracts: statement.contracts,
      outputs: statement.outputs,
      verification_receipt_sha256: producerReceipt.sha256
    }],
    build: {
      command: "npm run build",
      node: verificationReceipt.value.environment.node,
      public_inventory_sha256: inventoryHash(files),
      verification_receipt_sha256: verificationReceipt.sha256
    },
    deployment: { status: "unverified", reason: "Deployment is verified separately after this source manifest is sealed." },
    live_observation: { status: "unverified", reason: "Live bytes and continuity evidence require a separate authorized observation after deployment." },
    observations: [
      observation("data/bounder-fleet-evidence.v1.json", "Recorded 16-Guardian Fleet laboratory evidence; it is not the deterministic producer Fleet fixture."),
      observation("data/bounder-staging-pilot.v1.json", "Recorded 100-Guardian staging pilot; it is not current live health or deployment proof."),
      // Published mirrors outside the producer statement are labelled rather than left to read
      // as producer-derived by proximity. A path the producer later exports drops out here.
      ...MIRRORED_CONTRACT_PATHS
        .filter((path) => byPath.has(path) && !producerPaths.has(path))
        .map((path) => observation(path, MIRRORED_CONTRACT_LIMITATION))
    ],
    files
  };
}

export async function validateManifest(root, manifest) {
  const schema = JSON.parse(await readFile(join(root, "schemas", "bounder-release-manifest-v2.schema.json"), "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  if (!validate(manifest)) {
    const detail = validate.errors.map(({ instancePath, message }) => `${instancePath || "/"} ${message}`).join("; ");
    throw new Error(`release manifest v2 schema validation failed: ${detail}`);
  }
}

export function parseReleaseManifestV2Arguments(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (!["--publisher-commit", "--producer-receipt", "--verification-receipt"].includes(name)) throw new Error(`unknown release v2 argument: ${name}`);
    const value = args[index += 1];
    if (!value) throw new Error(`${name} requires a value`);
    options[name.slice(2).replaceAll("-", "_")] = value;
  }
  for (const required of ["publisher_commit", "producer_receipt", "verification_receipt"]) if (!options[required]) throw new Error(`missing --${required.replaceAll("_", "-")}`);
  return options;
}

export async function runReleaseManifestV2Cli(args = process.argv.slice(2), logger = console) {
  const options = parseReleaseManifestV2Arguments(args);
  const manifest = await buildManifestV2({
    root: repositoryRoot,
    publisherCommit: options.publisher_commit,
    producerReceiptPath: resolve(options.producer_receipt),
    verificationReceiptPath: resolve(options.verification_receipt)
  });
  await validateManifest(repositoryRoot, manifest);
  const target = join(repositoryRoot, "release", `bounder-reference-v${manifest.release_version}.manifest.json`);
  await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  logger.log(`Release manifest v2: ${target}`);
  return Object.freeze({ manifest: Object.freeze(manifest), target });
}

/* c8 ignore start -- direct-entry failure plumbing is covered through the exported command API. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runReleaseManifestV2Cli().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
/* c8 ignore stop */
