import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { assertEquivalentTrees, canonicalPublicPaths, inspectPublicTree, inspectTree } from "./build-site.mjs";
import { assertStatementMatchesInventory, inventoryHash, validateManifest } from "./generate-release-manifest-v2.mjs";
import { DERIVATION_VERSION, verifyProducerDerivation } from "./verify-producer-derivation.mjs";
import { isMainModule, repositoryRoot } from "./lib/cli-helpers.mjs";

const exec = promisify(execFile);
const git = async (root, args) => (await exec("/usr/bin/git", ["--no-optional-locks", "-C", root, ...args], {
  env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1" }
})).stdout.trimEnd();

async function release(root) {
  const version = (await readFile(join(root, "VERSION"), "utf8")).trim();
  if (!/^\d+\.\d+\.\d+$/u.test(version)) throw new Error("Invalid publication version");
  return { version, path: `release/bounder-reference-v${version}.manifest.json` };
}

// The manifest lists A. The published artifact is B, including the manifest itself.
export async function checkPublication({ root = repositoryRoot, publicPaths = canonicalPublicPaths, runGit = git } = {}) {
  const { version, path } = await release(root);
  const [source, artifact] = await Promise.all([
    inspectPublicTree({ root, publicPaths }), inspectTree({ root: join(root, "_site") })
  ]);
  assertEquivalentTrees(source, artifact);
  const dirty = await runGit(root, ["status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching", "--", ...publicPaths]);
  if (dirty) throw new Error("Public sources differ from the publication commit");
  const files = artifact.filter((entry) => entry.type === "file").map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }));
  if (!files.some((file) => file.path === path)) return { mode: "unsealed", version, files };

  const manifest = JSON.parse(await readFile(join(root, "_site", path), "utf8"));
  await validateManifest(root, manifest);
  const parent = manifest.publisher_source.commit;
  const history = (ref) => runGit(root, ["show", "-s", "--format=%T %P", ref]);
  const [tree, ...parents] = (await history("HEAD")).split(" ");
  // Main can receive B as the second parent of a merge with exactly B's tree.
  const seal = parents.length === 2 ? parents[1] : "HEAD";
  const lineage = seal === "HEAD" ? [tree, ...parents].join(" ") : await history(seal);
  if (lineage !== `${tree} ${parent}` ||
      await runGit(root, ["diff", "--name-status", "--no-renames", parent, seal]) !== `A\t${path}`) {
    throw new Error("Expected a manifest-only child of the named source commit and an unchanged seal tree");
  }
  if (manifest.release_version !== version || manifest.evidence_producers.length !== 1) throw new Error("Ambiguous release identity");
  const inventory = files.filter((file) => file.path !== path);
  if (!isDeepStrictEqual(inventory, manifest.files) || inventoryHash(manifest.files) !== manifest.build.public_inventory_sha256) {
    throw new Error("Manifest inventory differs from the staged site");
  }
  for (const item of manifest.observations) {
    if (!inventory.some((f) => f.path === item.path && f.sha256 === item.sha256)) throw new Error("Observation differs from the staged site");
  }
  const [producer] = manifest.evidence_producers;
  assertStatementMatchesInventory(producer, inventory);
  return { mode: "manifest", version, files, producer: producer.commit };
}

// Run only in the separate producer environment. Compare content, since a fresh
// receipt for B has different timestamps and a different publisher from A.
export async function confirmProducer({ root = repositoryRoot, derive = verifyProducerDerivation } = {}) {
  const { path, version } = await release(root);
  const manifest = JSON.parse(await readFile(join(root, path), "utf8"));
  await validateManifest(root, manifest);
  const [pinned] = manifest.evidence_producers;
  const { receipt } = await derive({ siteRoot: root, producerRoot: join(root, "..", "producer") });
  const statement = receipt.producer_statement;
  if (manifest.release_version !== version || manifest.evidence_producers.length !== 1 ||
      receipt.success !== true || receipt.version !== DERIVATION_VERSION ||
      receipt.producer.default_ref_contains_commit !== true || receipt.producer.commit !== pinned.commit ||
      statement.producer_source.commit !== pinned.commit || statement.producer_source.repository !== pinned.repository ||
      `${statement.generator.entrypoint}@${statement.generator.version}` !== pinned.generator ||
      ["inputs", "contracts", "outputs"].some((key) => !isDeepStrictEqual(statement[key], pinned[key]))) {
    throw new Error("Fresh producer derivation differs from the release manifest");
  }
}

export async function writePublicationOutputs(result, output) {
  const { mode, producer = "", files } = result;
  const inventory = JSON.stringify({ files });
  // A single, public job output. Refuse growth beyond a shell environment value.
  if (Buffer.byteLength(inventory) > 100_000) throw new Error("Publication inventory exceeds the workflow transfer limit");
  const digest = createHash("sha256").update(inventory).digest("hex");
  await appendFile(output, `mode=${mode}\nproducer=${producer}\ninventory=${inventory}\ndigest=${digest}\n`);
}

/* c8 ignore start -- workflow entry, tested through the functions above */
if (isMainModule(import.meta.url)) {
  if (process.argv[2] === "--confirm-producer") await confirmProducer();
  else {
    const result = await checkPublication();
    if (process.env.GITHUB_OUTPUT) await writePublicationOutputs(result, process.env.GITHUB_OUTPUT);
    console.log(`Publication ${result.version}: ${result.mode === "manifest" ? "manifest matched, producer proof pending" : "unsealed candidate"} (${result.files.length} files)`);
  }
}
/* c8 ignore stop */
