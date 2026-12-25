import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  LOCK_OWNER_FILE,
  MAX_PUBLIC_FILE_BYTES,
  assertEquivalentTrees,
  buildSite,
  canonicalPublicPaths,
  canonicalRoot,
  defaultFileSystem,
  findCaptionPairs,
  findUiSmells,
  inspectMp4Media,
  inspectPublicTree,
  inspectTree,
  parseLastVttEndSeconds,
  runBuildSiteCli,
  sweepOrphanedScratch,
  validatePublishedAssets,
  validateSafeRelativePath,
  validateShippedMp4
} from "../scripts/build-site.mjs";

const execFileAsync = promisify(execFile);
const quietLogger = Object.freeze({ log() {}, warn() {} });
const expectedPublicPaths = Object.freeze([
  ".well-known", "404.html", "CNAME", "CHANGELOG.md", "LICENSE", "NOTICE", "README.md",
  "SECURITY.md", "VERSION", "contact.html", "continuity-evidence.js",
  "favicon.ico", "index.html", "llms.txt", "indexnow-key.txt", "policy-roundtrip.js", "privacy.html",
  "robots.txt", "simulator-bootstrap.js", "simulator-contracts.js",
  "simulator-fallback.js", "simulator-world.js", "simulator.css",
  "simulator.html", "simulator.js", "site.js", "sitemap.xml",
  "staging-feed.js", "styles.css", "terms.html", "assets", "data",
  "guides", "images", "release", "runtime", "schemas", "simulator", "ui", "vendor"
]);

async function makeFixture() {
  const base = await fs.mkdtemp(join(tmpdir(), "bounder-publication-test-"));
  const root = join(base, "repository");
  const output = join(base, "site");
  await fs.mkdir(join(root, "public", "nested"), { recursive: true });
  await fs.writeFile(join(root, "public", "file.txt"), "new artifact\n");
  await fs.writeFile(join(root, "public", "nested", "child.txt"), "child\n");
  await fs.mkdir(output);
  await fs.writeFile(join(output, "sentinel.txt"), "prior artifact\n");
  return { base, root, output };
}

async function assertPriorArtifactPreserved({ base, output }) {
  assert.equal(await fs.readFile(join(output, "sentinel.txt"), "utf8"), "prior artifact\n");
  const names = await fs.readdir(base);
  const outputName = basename(output);
  assert.equal(names.some((name) => name === `${outputName}.lock`), false, "publication lock leaked");
  assert.equal(names.some((name) => name.startsWith(`.${outputName}.stage-`)), false, "publication stage leaked");
  assert.equal(names.some((name) => name.startsWith(`.${outputName}.backup-`)), false, "publication backup leaked");
}

async function assertUniqueFilePreserved(root, name, expected) {
  const matches = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && entry.name === name) matches.push(path);
    }
  }
  assert.equal(matches.length, 1, `${name} must survive in exactly one recovery location`);
  assert.equal(await fs.readFile(matches[0], "utf8"), expected);
}

function deferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

test("the exported publication allowlist is exact and explicitly includes every public runtime", async () => {
  assert.equal(Object.isFrozen(canonicalPublicPaths), true);
  assert.deepEqual(canonicalPublicPaths, expectedPublicPaths);
  assert.equal(new Set(canonicalPublicPaths).size, canonicalPublicPaths.length);
  assert.ok(canonicalPublicPaths.includes("simulator-contracts.js") && canonicalPublicPaths.includes("llms.txt"));
  assert.ok(canonicalPublicPaths.includes("runtime"));
  assert.ok(canonicalPublicPaths.includes("simulator"));

  for (const relativePath of canonicalPublicPaths) {
    const info = await fs.lstat(join(canonicalRoot, relativePath));
    assert.equal(info.isSymbolicLink(), false, `${relativePath} is unexpectedly a symlink`);
    assert.equal(info.isFile() || info.isDirectory(), true, `${relativePath} is not publishable`);
  }
});

test("the canonical artifact is a complete recursive byte-for-byte copy of only the allowlist", async (t) => {
  const base = await fs.mkdtemp(join(tmpdir(), "bounder-canonical-artifact-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const output = join(base, "site");

  const built = await buildSite({ output, logger: quietLogger });
  const expected = await inspectPublicTree();
  const actual = await inspectTree({ root: output });
  assertEquivalentTrees(expected, actual);
  assert.deepEqual(built, expected);
  assert.ok(actual.some(({ path, type }) => path === "simulator-contracts.js" && type === "file"));
  assert.ok(actual.some(({ path, type }) => path === "runtime/policy/contracts.js" && type === "file"));
  assert.ok(actual.some(({ path, type }) => path === "simulator/controller.js" && type === "file"));
  assert.ok(actual.length > canonicalPublicPaths.length, "recursive directories were not expanded into their files");

  for (const excluded of [".git", ".github", "docs", "node_modules", "package.json", "scripts", "tests", "tmp"]) {
    await assert.rejects(fs.lstat(join(output, excluded)), { code: "ENOENT" }, `${excluded} leaked into the artifact`);
  }
  const security = await fs.readFile(join(output, "SECURITY.md"), "utf8");
  assert.doesNotMatch(security, /docs\/(?:THREAT_MODEL|LEGACY_STATUS)\.md/);
});

test("unsafe and aliased allowlist paths fail before touching the prior artifact", async (t) => {
  const invalidPaths = [
    "../outside.txt",
    "./public",
    "public//file.txt",
    "/absolute.txt",
    "public\\file.txt",
    "public/line\nbreak.txt",
    `public/${"e\u0301"}.txt`
  ];

  for (const publicPath of invalidPaths) {
    const fixture = await makeFixture();
    t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
    await assert.rejects(
      buildSite({ ...fixture, publicPaths: [publicPath], logger: quietLogger }),
      /relative|normalized|POSIX|control character|NFC|unsafe|escapes/
    );
    await assertPriorArtifactPreserved(fixture);
  }

  const duplicate = await makeFixture();
  t.after(() => fs.rm(duplicate.base, { recursive: true, force: true }));
  await assert.rejects(
    buildSite({ ...duplicate, publicPaths: ["public", "public/file.txt"], logger: quietLogger }),
    /Duplicate or case-colliding public paths/
  );
  await assertPriorArtifactPreserved(duplicate);

  const caseCollision = await makeFixture();
  t.after(() => fs.rm(caseCollision.base, { recursive: true, force: true }));
  await fs.writeFile(join(caseCollision.root, "public", "Case.txt"), "first");
  await fs.writeFile(join(caseCollision.root, "public", "case.txt"), "second");
  await assert.rejects(
    buildSite({ ...caseCollision, publicPaths: ["public/Case.txt", "public/case.txt"], logger: quietLogger }),
    /Duplicate or case-colliding public paths/
  );
  await assertPriorArtifactPreserved(caseCollision);

  const overlap = await makeFixture();
  t.after(() => fs.rm(overlap.base, { recursive: true, force: true }));
  const nestedOutput = join(overlap.root, "public", "site");
  await fs.mkdir(nestedOutput);
  await fs.writeFile(join(nestedOutput, "sentinel.txt"), "prior artifact\n");
  await assert.rejects(
    buildSite({ root: overlap.root, output: nestedOutput, publicPaths: ["public"], logger: quietLogger }),
    /overlaps allowlisted source path/
  );
  assert.equal(await fs.readFile(join(nestedOutput, "sentinel.txt"), "utf8"), "prior artifact\n");

  const aliasedOutput = await makeFixture();
  t.after(() => fs.rm(aliasedOutput.base, { recursive: true, force: true }));
  const rootAlias = join(aliasedOutput.base, "repository-alias");
  await fs.symlink(aliasedOutput.root, rootAlias, "dir");
  const victimParent = join(aliasedOutput.root, "victims");
  const victim = join(victimParent, "site");
  await fs.mkdir(victim, { recursive: true });
  await fs.writeFile(join(victim, "secret.txt"), "preserve me\n");
  await assert.rejects(
    buildSite({
      root: aliasedOutput.root,
      output: join(rootAlias, "victims", "site"),
      publicPaths: ["public"],
      logger: quietLogger
    }),
    /symlinked ancestor/
  );
  assert.equal(await fs.readFile(join(victim, "secret.txt"), "utf8"), "preserve me\n");

  const internalAlias = await makeFixture();
  t.after(() => fs.rm(internalAlias.base, { recursive: true, force: true }));
  const internalVictimParent = join(internalAlias.root, "internal-victims");
  const internalVictim = join(internalVictimParent, "site");
  await fs.mkdir(internalVictim, { recursive: true });
  await fs.writeFile(join(internalVictim, "secret.txt"), "preserve internal victim\n");
  await fs.symlink(internalVictimParent, join(internalAlias.root, "internal-alias"), "dir");
  await assert.rejects(
    buildSite({
      root: internalAlias.root,
      output: join(internalAlias.root, "internal-alias", "site"),
      publicPaths: ["public"],
      logger: quietLogger
    }),
    /publication output ancestor may not traverse a symlink/
  );
  assert.equal(
    await fs.readFile(join(internalVictim, "secret.txt"), "utf8"),
    "preserve internal victim\n"
  );

  const externalAlias = await makeFixture();
  t.after(() => fs.rm(externalAlias.base, { recursive: true, force: true }));
  const realExternalParent = join(externalAlias.base, "external-output");
  const externalParentAlias = join(externalAlias.base, "external-output-alias");
  const safeOutput = join(externalParentAlias, "nested", "site");
  await fs.mkdir(join(realExternalParent, "nested", "site"), { recursive: true });
  await fs.writeFile(join(realExternalParent, "nested", "site", "sentinel.txt"), "prior artifact\n");
  await fs.symlink(realExternalParent, externalParentAlias, "dir");
  const renameTargets = [];
  const observingFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      renameTargets.push(target);
      return defaultFileSystem.rename(source, target);
    }
  };
  await buildSite({
    root: externalAlias.root,
    output: safeOutput,
    publicPaths: ["public"],
    fsApi: observingFs,
    logger: quietLogger
  });
  assert.equal(await fs.readFile(join(safeOutput, "public", "file.txt"), "utf8"), "new artifact\n");
  assert.equal(renameTargets.includes(safeOutput), true, "publication rewrote the caller's lexical output path");

  for (const path of invalidPaths) assert.throws(() => validateSafeRelativePath(path));
});

test("recursive symlinks, special files, and bounded resource exhaustion fail closed", async (t) => {
  const symlinked = await makeFixture();
  t.after(() => fs.rm(symlinked.base, { recursive: true, force: true }));
  const outside = join(symlinked.base, "outside.txt");
  await fs.writeFile(outside, "outside\n");
  await fs.symlink(outside, join(symlinked.root, "public", "nested", "escape.txt"));
  await assert.rejects(
    buildSite({ ...symlinked, publicPaths: ["public"], logger: quietLogger }),
    /may not traverse a symlink|may not be a symlink/
  );
  await assertPriorArtifactPreserved(symlinked);

  const hardlinked = await makeFixture();
  t.after(() => fs.rm(hardlinked.base, { recursive: true, force: true }));
  const excluded = join(hardlinked.base, "excluded.txt");
  await fs.writeFile(excluded, "excluded bytes\n");
  await fs.link(excluded, join(hardlinked.root, "public", "nested", "hardlink.txt"));
  await assert.rejects(
    buildSite({ ...hardlinked, publicPaths: ["public"], logger: quietLogger }),
    /hard link/
  );
  await assertPriorArtifactPreserved(hardlinked);

  const special = await makeFixture();
  t.after(() => fs.rm(special.base, { recursive: true, force: true }));
  await execFileAsync("mkfifo", [join(special.root, "public", "pipe")]);
  await assert.rejects(
    buildSite({ ...special, publicPaths: ["public"], logger: quietLogger }),
    /regular file or directory/
  );
  await assertPriorArtifactPreserved(special);

  const oversized = await makeFixture();
  t.after(() => fs.rm(oversized.base, { recursive: true, force: true }));
  const oversizedPath = join(oversized.root, "public", "oversized.bin");
  const handle = await fs.open(oversizedPath, "w");
  await handle.truncate(MAX_PUBLIC_FILE_BYTES + 1);
  await handle.close();
  await assert.rejects(
    buildSite({ ...oversized, publicPaths: ["public"], logger: quietLogger }),
    /exceeds the .*byte limit/
  );
  await assertPriorArtifactPreserved(oversized);

  const aggregate = await makeFixture();
  t.after(() => fs.rm(aggregate.base, { recursive: true, force: true }));
  await assert.rejects(
    buildSite({ ...aggregate, publicPaths: ["public"], maxTotalBytes: 5, logger: quietLogger }),
    /aggregate limit/
  );
  await assertPriorArtifactPreserved(aggregate);

  const entries = await makeFixture();
  t.after(() => fs.rm(entries.base, { recursive: true, force: true }));
  await assert.rejects(
    buildSite({ ...entries, publicPaths: ["public"], maxEntries: 2, logger: quietLogger }),
    /entry limit/
  );
  await assertPriorArtifactPreserved(entries);

  const exactBoundary = await makeFixture();
  t.after(() => fs.rm(exactBoundary.base, { recursive: true, force: true }));
  await fs.rm(join(exactBoundary.root, "public", "nested"), { recursive: true });
  await fs.writeFile(join(exactBoundary.root, "public", "file.txt"), "1234");
  await buildSite({ ...exactBoundary, publicPaths: ["public"], maxFileBytes: 4, logger: quietLogger });
  assert.equal(await fs.readFile(join(exactBoundary.output, "public", "file.txt"), "utf8"), "1234");
});

test("the publication lock excludes a concurrent builder", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const copyStarted = deferred();
  const releaseCopy = deferred();
  let paused = false;
  const delayedFs = {
    ...defaultFileSystem,
    async copyFile(...args) {
      if (!paused) {
        paused = true;
        copyStarted.resolve();
        await releaseCopy.promise;
      }
      return defaultFileSystem.copyFile(...args);
    }
  };

  const first = buildSite({ ...fixture, publicPaths: ["public"], fsApi: delayedFs, logger: quietLogger });
  await copyStarted.promise;
  try {
    await assert.rejects(
      buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger }),
      (error) => error?.code === "BUILD_LOCKED"
    );
    assert.equal(await fs.readFile(join(fixture.output, "sentinel.txt"), "utf8"), "prior artifact\n");
  } finally {
    releaseCopy.resolve();
  }
  await first;
  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");
  await assert.rejects(fs.lstat(`${fixture.output}.lock`), { code: "ENOENT" });
});

test("copy and promotion failures leave the complete prior artifact in place", async (t) => {
  const corrupted = await makeFixture();
  t.after(() => fs.rm(corrupted.base, { recursive: true, force: true }));
  const corruptingFs = {
    ...defaultFileSystem,
    async copyFile(_source, target) {
      await fs.writeFile(target, "corrupt\n");
    }
  };
  await assert.rejects(
    buildSite({ ...corrupted, publicPaths: ["public"], fsApi: corruptingFs, logger: quietLogger }),
    /changed while the artifact was being copied/
  );
  await assertPriorArtifactPreserved(corrupted);

  const reorderedSource = await makeFixture();
  t.after(() => fs.rm(reorderedSource.base, { recursive: true, force: true }));
  let injected = false;
  const mutatingFs = {
    ...defaultFileSystem,
    async copyFile(source, target) {
      await defaultFileSystem.copyFile(source, target);
      if (!injected) {
        injected = true;
        await fs.writeFile(join(reorderedSource.root, "public", "late.txt"), "late arrival\n");
      }
    }
  };
  await assert.rejects(
    buildSite({ ...reorderedSource, publicPaths: ["public"], fsApi: mutatingFs, logger: quietLogger }),
    /source tree changed while the artifact was being staged/i
  );
  await assertPriorArtifactPreserved(reorderedSource);

  const promotion = await makeFixture();
  t.after(() => fs.rm(promotion.base, { recursive: true, force: true }));
  const promotionFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      if (target === promotion.output && basename(source).startsWith(".site.stage-")) {
        const error = new Error("injected promotion failure");
        error.code = "EIO";
        throw error;
      }
      return defaultFileSystem.rename(source, target);
    }
  };
  await assert.rejects(
    buildSite({ ...promotion, publicPaths: ["public"], fsApi: promotionFs, logger: quietLogger }),
    /injected promotion failure/
  );
  await assertPriorArtifactPreserved(promotion);
});

test("a post-success rename exception is recognized as a completed atomic promotion", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  let injected = false;
  const warnings = [];
  const postSuccessFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      await defaultFileSystem.rename(source, target);
      if (!injected && target === fixture.output && basename(source).startsWith(".site.stage-")) {
        injected = true;
        const error = new Error("injected post-success promotion exception");
        error.code = "EIO";
        throw error;
      }
    }
  };

  await buildSite({
    ...fixture,
    publicPaths: ["public"],
    fsApi: postSuccessFs,
    logger: { log() {}, warn(value) { warnings.push(value); } }
  });

  assert.equal(injected, true, "the post-success fault was not exercised");
  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");
  await assert.rejects(fs.lstat(join(fixture.output, "sentinel.txt")), { code: "ENOENT" });
  const names = await fs.readdir(fixture.base);
  assert.equal(names.some((name) => name === "site.lock"), false, "publication lock leaked");
  assert.equal(names.some((name) => name.startsWith(".site.stage-")), false, "publication stage leaked");
  assert.equal(names.some((name) => name.startsWith(".site.backup-")), false, "publication backup leaked");
  assert.equal(warnings.some((warning) => /completed although/.test(warning.message)), true);
});

test("ambiguous rename outcomes are authenticated and byte-verified before replacing the prior artifact", async (t) => {
  const preBackupOwnership = await makeFixture();
  t.after(() => fs.rm(preBackupOwnership.base, { recursive: true, force: true }));
  const preBackupForeign = join(preBackupOwnership.base, "pre-backup-owner");
  await fs.mkdir(preBackupForeign);
  await fs.writeFile(join(preBackupForeign, "foreign.txt"), "CONCURRENT OWNER\n");
  let swappedBeforeInspection = false;
  const preBackupRaceFs = {
    ...defaultFileSystem,
    async mkdtemp(prefix, options) {
      const created = await defaultFileSystem.mkdtemp(prefix, options);
      if (!swappedBeforeInspection && basename(prefix).startsWith(".site.backup-")) {
        swappedBeforeInspection = true;
        await defaultFileSystem.rm(preBackupOwnership.output, { recursive: true, force: true });
        await defaultFileSystem.rename(preBackupForeign, preBackupOwnership.output);
      }
      return created;
    }
  };
  await assert.rejects(
    buildSite({ ...preBackupOwnership, publicPaths: ["public"], fsApi: preBackupRaceFs, logger: quietLogger }),
    /source ownership was lost/
  );
  assert.equal(swappedBeforeInspection, true);
  assert.equal(await fs.readFile(join(preBackupOwnership.output, "foreign.txt"), "utf8"), "CONCURRENT OWNER\n");

  const backupOwnership = await makeFixture();
  t.after(() => fs.rm(backupOwnership.base, { recursive: true, force: true }));
  const foreignSource = join(backupOwnership.base, "foreign-owner");
  await fs.mkdir(foreignSource);
  await fs.writeFile(join(foreignSource, "foreign.txt"), "CONCURRENT OWNER\n");
  let swappedBeforeBackup = false;
  const backupRaceFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      if (!swappedBeforeBackup && source === backupOwnership.output && basename(target) === "artifact") {
        swappedBeforeBackup = true;
        await defaultFileSystem.rm(source, { recursive: true, force: true });
        await defaultFileSystem.rename(foreignSource, source);
      }
      return defaultFileSystem.rename(source, target);
    }
  };
  await assert.rejects(
    buildSite({ ...backupOwnership, publicPaths: ["public"], fsApi: backupRaceFs, logger: quietLogger }),
    /ownership was lost|backup preparation failed/
  );
  assert.equal(swappedBeforeBackup, true);
  const preservedBackup = (await fs.readdir(backupOwnership.base)).find((name) => name.startsWith(".site.backup-"));
  assert.ok(preservedBackup, "the foreign replacement was deleted after backup ownership changed");
  assert.equal(
    await fs.readFile(join(backupOwnership.base, preservedBackup, "artifact", "foreign.txt"), "utf8"),
    "CONCURRENT OWNER\n"
  );

  const falsePostcondition = await makeFixture();
  t.after(() => fs.rm(falsePostcondition.base, { recursive: true, force: true }));
  let injectedFalseTarget = false;
  const falseTargetFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      if (!injectedFalseTarget && target === falsePostcondition.output && basename(source).startsWith(".site.stage-")) {
        injectedFalseTarget = true;
        await defaultFileSystem.rm(source, { recursive: true, force: true });
        await defaultFileSystem.mkdir(target);
        await defaultFileSystem.writeFile(join(target, "attacker.txt"), "unrelated artifact\n");
        const error = new Error("injected false rename postcondition");
        error.code = "EIO";
        throw error;
      }
      return defaultFileSystem.rename(source, target);
    }
  };
  await assert.rejects(
    buildSite({ ...falsePostcondition, publicPaths: ["public"], fsApi: falseTargetFs, logger: quietLogger }),
    (error) => {
      const errors = error instanceof AggregateError ? [error, ...error.errors] : [error];
      assert.match(
        errors.map((candidate) => candidate?.message ?? String(candidate)).join("\n"),
        /false rename postcondition|Promoted artifact failed byte-for-byte verification/
      );
      return true;
    }
  );
  assert.equal(injectedFalseTarget, true);
  await assertUniqueFilePreserved(falsePostcondition.base, "attacker.txt", "unrelated artifact\n");
  await assertUniqueFilePreserved(falsePostcondition.base, "sentinel.txt", "prior artifact\n");

  const corruptedAfterRename = await makeFixture();
  t.after(() => fs.rm(corruptedAfterRename.base, { recursive: true, force: true }));
  let injectedCorruption = false;
  const corruptingRenameFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      await defaultFileSystem.rename(source, target);
      if (!injectedCorruption && target === corruptedAfterRename.output && basename(source).startsWith(".site.stage-")) {
        injectedCorruption = true;
        await defaultFileSystem.writeFile(join(target, "public", "file.txt"), "corrupt after rename\n");
        const error = new Error("injected mutated post-success rename");
        error.code = "EIO";
        throw error;
      }
    }
  };
  await assert.rejects(
    buildSite({ ...corruptedAfterRename, publicPaths: ["public"], fsApi: corruptingRenameFs, logger: quietLogger }),
    (error) => {
      assert.equal(error instanceof AggregateError, true);
      assert.match(error.message, /failed output was preserved/);
      assert.equal(error.errors.some((entry) => /byte-for-byte verification/.test(entry.message)), true);
      return true;
    }
  );
  assert.equal(injectedCorruption, true);
  await assertPriorArtifactPreserved(corruptedAfterRename);
  const failedArtifact = (await fs.readdir(corruptedAfterRename.base))
    .find((name) => name.startsWith(".site.failed-"));
  assert.ok(failedArtifact, "the failed promoted artifact was not quarantined");
  assert.equal(
    await fs.readFile(join(corruptedAfterRename.base, failedArtifact, "artifact", "public", "file.txt"), "utf8"),
    "corrupt after rename\n"
  );

  const postInspectionSwap = await makeFixture();
  t.after(() => fs.rm(postInspectionSwap.base, { recursive: true, force: true }));
  const foreignAfterInspection = join(postInspectionSwap.base, "foreign-after-inspection");
  await fs.mkdir(foreignAfterInspection);
  await fs.writeFile(join(foreignAfterInspection, "foreign.txt"), "CONCURRENT OWNER\n");
  let promotionFinished = false;
  let swappedAfterInspection = false;
  const postInspectionRaceFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      if (
        promotionFinished
        && !swappedAfterInspection
        && source === postInspectionSwap.output
        && basename(target) === "artifact"
        && basename(dirname(target)).startsWith(".site.failed-")
      ) {
        swappedAfterInspection = true;
        await defaultFileSystem.rm(source, { recursive: true, force: true });
        await defaultFileSystem.rename(foreignAfterInspection, source);
      }
      await defaultFileSystem.rename(source, target);
      if (target === postInspectionSwap.output && basename(source).startsWith(".site.stage-")) {
        promotionFinished = true;
        await defaultFileSystem.writeFile(join(target, "public", "file.txt"), "corrupt before rollback\n");
      }
    }
  };
  await assert.rejects(
    buildSite({
      ...postInspectionSwap,
      publicPaths: ["public"],
      fsApi: postInspectionRaceFs,
      logger: quietLogger
    }),
    /failed output was preserved/
  );
  assert.equal(swappedAfterInspection, true, "the post-inspection replacement race was not exercised");
  assert.equal(await fs.readFile(join(postInspectionSwap.output, "sentinel.txt"), "utf8"), "prior artifact\n");
  const preservedForeign = (await fs.readdir(postInspectionSwap.base))
    .find((name) => name.startsWith(".site.failed-"));
  assert.ok(preservedForeign, "the foreign replacement recovery directory was discarded");
  assert.equal(
    await fs.readFile(join(postInspectionSwap.base, preservedForeign, "artifact", "foreign.txt"), "utf8"),
    "CONCURRENT OWNER\n"
  );

  const foreignReplacement = await makeFixture();
  t.after(() => fs.rm(foreignReplacement.base, { recursive: true, force: true }));
  let promotionCompleted = false;
  let injectedReplacement = false;
  const replacingFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      await defaultFileSystem.rename(source, target);
      if (target === foreignReplacement.output && basename(source).startsWith(".site.stage-")) {
        promotionCompleted = true;
      }
    },
    async readdir(path, ...args) {
      if (promotionCompleted && !injectedReplacement && path === foreignReplacement.output) {
        injectedReplacement = true;
        await defaultFileSystem.rm(path, { recursive: true, force: true });
        await defaultFileSystem.mkdir(path);
        await defaultFileSystem.writeFile(join(path, "foreign.txt"), "CONCURRENT OWNER\n");
      }
      return defaultFileSystem.readdir(path, ...args);
    }
  };
  await assert.rejects(
    buildSite({ ...foreignReplacement, publicPaths: ["public"], fsApi: replacingFs, logger: quietLogger }),
    (error) => {
      const messages = error instanceof AggregateError ? error.errors.map((entry) => entry.message) : [error.message];
      assert.equal(
        messages.some((message) => /ownership was lost|byte-for-byte verification/.test(message)),
        true
      );
      return true;
    }
  );
  assert.equal(injectedReplacement, true);
  await assertUniqueFilePreserved(foreignReplacement.base, "foreign.txt", "CONCURRENT OWNER\n");
  await assertUniqueFilePreserved(foreignReplacement.base, "sentinel.txt", "prior artifact\n");
});

test("the injectable publication CLI runner records a failing process status", async () => {
  const processApi = { exitCode: 0 };
  const expected = new Error("injected CLI build failure");
  const result = await runBuildSiteCli({
    build: async () => { throw expected; },
    processApi,
    logger: { error() { throw new Error("broken logger"); } }
  });

  assert.equal(result, 1);
  assert.equal(processApi.exitCode, 1);
});

test("a lock whose owner process has exited is stale and does not poison every later build", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const lock = `${fixture.output}.lock`;
  const exitedPid = 999_001;
  await fs.mkdir(lock);
  await fs.writeFile(join(lock, LOCK_OWNER_FILE), `${JSON.stringify({ pid: exitedPid })}\n`);

  const warnings = [];
  const processApi = {
    pid: process.pid,
    on() {},
    off() {},
    kill(pid) {
      // The build killed by a webServer timeout never ran its cleanup; its pid is gone.
      if (pid === exitedPid) {
        const error = new Error("no such process");
        error.code = "ESRCH";
        throw error;
      }
      return true;
    }
  };
  await buildSite({
    ...fixture,
    publicPaths: ["public"],
    processApi,
    logger: { log() {}, warn: (warning) => warnings.push(warning) }
  });

  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");
  await assert.rejects(fs.lstat(lock), { code: "ENOENT" });
  assert.ok(
    warnings.some((warning) => String(warning?.message ?? warning).includes(`stale publication lock owned by exited process ${exitedPid}`)),
    "removing a stale lock must be reported, not silent"
  );
});

test("a lock held by a live owner, or carrying no owner record at all, still excludes a builder", async (t) => {
  const live = await makeFixture();
  t.after(() => fs.rm(live.base, { recursive: true, force: true }));
  await fs.mkdir(`${live.output}.lock`);
  await fs.writeFile(join(`${live.output}.lock`, LOCK_OWNER_FILE), `${JSON.stringify({ pid: process.pid })}\n`);
  await assert.rejects(
    buildSite({ ...live, publicPaths: ["public"], logger: quietLogger }),
    (error) => error?.code === "BUILD_LOCKED"
  );
  assert.equal(await fs.readFile(join(live.output, "sentinel.txt"), "utf8"), "prior artifact\n");

  // A peer between its mkdir and its owner write must never have its lock stolen.
  const unowned = await makeFixture();
  t.after(() => fs.rm(unowned.base, { recursive: true, force: true }));
  await fs.mkdir(`${unowned.output}.lock`);
  await assert.rejects(
    buildSite({ ...unowned, publicPaths: ["public"], logger: quietLogger }),
    (error) => error?.code === "BUILD_LOCKED"
  );
  assert.equal(await fs.readFile(join(unowned.output, "sentinel.txt"), "utf8"), "prior artifact\n");
  await fs.lstat(`${unowned.output}.lock`);

  // An owner record that is not a usable pid is treated the same conservative way.
  const malformed = await makeFixture();
  t.after(() => fs.rm(malformed.base, { recursive: true, force: true }));
  await fs.mkdir(`${malformed.output}.lock`);
  await fs.writeFile(join(`${malformed.output}.lock`, LOCK_OWNER_FILE), "{not json\n");
  await assert.rejects(
    buildSite({ ...malformed, publicPaths: ["public"], logger: quietLogger }),
    (error) => error?.code === "BUILD_LOCKED"
  );
});

test("acquiring the lock sweeps orphaned stage and backup scratch while preserving quarantined evidence", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const name = basename(fixture.output);
  const orphanStage = join(fixture.base, `.${name}.stage-abc123`);
  const orphanBackup = join(fixture.base, `.${name}.backup-def456`);
  const quarantine = join(fixture.base, `.${name}.failed-ghi789`);
  const unrelated = join(fixture.base, ".other.stage-zzz");
  for (const directory of [orphanStage, orphanBackup, quarantine, unrelated]) await fs.mkdir(directory);
  await fs.writeFile(join(quarantine, "artifact.txt"), "rolled back evidence\n");
  await fs.writeFile(join(orphanStage, "leftover.txt"), "interrupted\n");

  const warnings = [];
  await buildSite({
    ...fixture,
    publicPaths: ["public"],
    logger: { log() {}, warn: (warning) => warnings.push(warning) }
  });

  await assert.rejects(fs.lstat(orphanStage), { code: "ENOENT" });
  await assert.rejects(fs.lstat(orphanBackup), { code: "ENOENT" });
  assert.equal(await fs.readFile(join(quarantine, "artifact.txt"), "utf8"), "rolled back evidence\n");
  await fs.lstat(unrelated);
  const swept = warnings.map((warning) => String(warning?.message ?? warning)).join("\n");
  assert.match(swept, /Removed publication scratch left by an interrupted build/);
  assert.match(swept, /\.site\.stage-abc123/);
  assert.match(swept, /\.site\.backup-def456/);
});

test("orphan sweep reports rather than throws when the scratch cannot be scanned or removed", async () => {
  const warnings = [];
  const unscannable = {
    ...defaultFileSystem,
    async readdir() {
      throw new Error("readdir refused");
    }
  };
  assert.deepEqual(await sweepOrphanedScratch({ output: "/nowhere/site", fsApi: unscannable, warnings }), []);
  assert.match(warnings[0].message, /Could not scan for orphaned publication scratch/);

  const unremovable = {
    ...defaultFileSystem,
    async readdir() {
      return [".site.stage-one", ".site.failed-two", "site"];
    },
    async rm() {
      throw new Error("rm refused");
    }
  };
  const removalWarnings = [];
  assert.deepEqual(await sweepOrphanedScratch({ output: "/nowhere/site", fsApi: unremovable, warnings: removalWarnings }), []);
  assert.equal(removalWarnings.length, 1);
  assert.match(removalWarnings[0].message, /Could not remove orphaned publication scratch: .*\.site\.stage-one/);
});

test("an interrupted build releases its lock and stage before the signal reaches its default disposition", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const listeners = new Map();
  const raised = [];
  const copyStarted = deferred();
  const releaseCopy = deferred();
  let paused = false;
  const pausingFs = {
    ...defaultFileSystem,
    async copyFile(...args) {
      if (!paused) {
        paused = true;
        copyStarted.resolve();
        await releaseCopy.promise;
      }
      return defaultFileSystem.copyFile(...args);
    }
  };
  const processApi = {
    pid: process.pid,
    on(signal, handler) { listeners.set(signal, handler); },
    off(signal, handler) { if (listeners.get(signal) === handler) listeners.delete(signal); },
    kill(pid, signal) {
      if (signal === 0) return true;
      raised.push(signal);
      return true;
    }
  };

  const build = buildSite({ ...fixture, publicPaths: ["public"], fsApi: pausingFs, processApi, logger: quietLogger });
  await copyStarted.promise;
  assert.deepEqual([...listeners.keys()].sort(), ["SIGINT", "SIGTERM"]);
  const stageBefore = (await fs.readdir(fixture.base)).find((entry) => entry.startsWith(".site.stage-"));
  assert.ok(stageBefore, "the interrupted build had no stage to clean");

  listeners.get("SIGTERM")("SIGTERM");
  // The handler removes the stage and lock with real filesystem calls before re-raising, so
  // wait on a wall-clock deadline rather than a fixed number of event-loop turns: on a loaded
  // CI runner two hundred setImmediate ticks elapse before the recursive removal returns.
  const deadline = Date.now() + 10_000;
  while (raised.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(raised, ["SIGTERM"], "the handler must re-raise so the process still dies of the signal");
  await assert.rejects(fs.lstat(`${fixture.output}.lock`), { code: "ENOENT" });
  assert.equal((await fs.readdir(fixture.base)).some((entry) => entry.startsWith(".site.stage-")), false);
  assert.equal(listeners.size, 0, "signal handlers must be removed once they have run");

  releaseCopy.resolve();
  await build.catch(() => {});
});

test("a completed build leaves no signal handlers behind", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const listeners = new Map();
  const processApi = {
    pid: process.pid,
    on(signal, handler) { listeners.set(signal, handler); },
    off(signal, handler) { if (listeners.get(signal) === handler) listeners.delete(signal); },
    kill() { return true; }
  };
  await buildSite({ ...fixture, publicPaths: ["public"], processApi, logger: quietLogger });
  assert.equal(listeners.size, 0);
});

test("a lock whose owner record cannot be written is still owned and still released", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const lock = `${fixture.output}.lock`;
  const refusingFs = {
    ...defaultFileSystem,
    async writeFile(path, ...rest) {
      // The filesystem fills up, or turns read-only, between mkdir and the owner write.
      if (basename(String(path)) === LOCK_OWNER_FILE) {
        throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      }
      return defaultFileSystem.writeFile(path, ...rest);
    }
  };

  await assert.rejects(
    buildSite({ ...fixture, publicPaths: ["public"], fsApi: refusingFs, logger: quietLogger }),
    (error) => error?.code === "ENOSPC" || /no space left on device/.test(String(error?.message))
  );
  // Without ownership from mkdir onward this leaves an ownerless directory, which the
  // conservative "no owner means held" rule would then treat as held by a live peer forever.
  await assert.rejects(fs.lstat(lock), { code: "ENOENT" });
  await assertPriorArtifactPreserved(fixture);

  // The very next build must be able to run.
  await buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger });
  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");
});

test("only one of two builders reclaims the same dead owner's lock", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const lock = `${fixture.output}.lock`;
  const exitedPid = 999_002;
  await fs.mkdir(lock);
  await fs.writeFile(join(lock, LOCK_OWNER_FILE), `${JSON.stringify({ pid: exitedPid })}\n`);

  const processApi = {
    pid: process.pid,
    on() {},
    off() {},
    kill(pid) {
      if (pid === exitedPid) throw Object.assign(new Error("no such process"), { code: "ESRCH" });
      return true;
    }
  };
  // Both builders read the same dead pid before either claims it. A non-atomic rm-then-mkdir
  // reclaim lets both through, and the loser's orphan sweep then deletes the winner's stage.
  const reachedClaim = deferred();
  const releaseClaim = deferred();
  let paused = false;
  const racingFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      if (!paused && String(target).includes(".lock.stale-")) {
        paused = true;
        reachedClaim.resolve();
        await releaseClaim.promise;
      }
      return defaultFileSystem.rename(source, target);
    }
  };

  const first = buildSite({ ...fixture, publicPaths: ["public"], fsApi: racingFs, processApi, logger: quietLogger });
  await reachedClaim.promise;
  const second = buildSite({ ...fixture, publicPaths: ["public"], processApi, logger: quietLogger });
  const secondOutcome = await second.then(() => null, (error) => error);
  releaseClaim.resolve();
  const firstOutcome = await first.then(() => null, (error) => error);

  // Exactly one builder wins the claim, whichever rename lands first; the loser is told the
  // lock is held rather than proceeding to sweep away the winner's live stage.
  const outcomes = [firstOutcome, secondOutcome];
  const losers = outcomes.filter((outcome) => outcome !== null);
  assert.equal(losers.length, 1, `expected exactly one builder to lose the claim, got ${outcomes.map((o) => o?.code ?? "success").join(", ")}`);
  assert.equal(losers[0].code, "BUILD_LOCKED");

  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");
  const residue = await fs.readdir(fixture.base);
  assert.equal(residue.some((entry) => entry.includes(".lock.stale-")), false, "a reclaimed stale lock was left behind");
  assert.equal(residue.some((entry) => entry === basename(lock)), false, "publication lock leaked");
});

test("a signal during promotion is deferred so the artifact is never left half-promoted", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const listeners = new Map();
  const raised = [];
  const processApi = {
    pid: process.pid,
    on(signal, handler) { listeners.set(signal, handler); },
    off(signal, handler) { if (listeners.get(signal) === handler) listeners.delete(signal); },
    kill(pid, signal) {
      if (signal === 0) return true;
      raised.push(signal);
      return true;
    }
  };

  const lockPath = `${fixture.output}.lock`;
  let signalledDuringPromotion = false;
  let stageAtSignal = null;
  const promotionFs = {
    ...defaultFileSystem,
    async rename(source, target) {
      if (!signalledDuringPromotion && target === fixture.output && basename(source).startsWith(".site.stage-")) {
        signalledDuringPromotion = true;
        stageAtSignal = source;
        // Ctrl-C lands in the one window where removing the stage would destroy the promotion.
        listeners.get("SIGINT")("SIGINT");
        // Give an unguarded handler every chance to run its cleanup to completion, so this
        // asserts the guard rather than winning a race against it.
        for (let attempt = 0; attempt < 100; attempt += 1) await new Promise((r) => setImmediate(r));
        await new Promise((r) => setTimeout(r, 50));
        assert.equal(await fs.lstat(source).then(() => true, () => false), true, "the stage was removed mid-promotion");
        assert.equal(await fs.lstat(lockPath).then(() => true, () => false), true, "the lock was released mid-promotion");
        assert.deepEqual(raised, [], "the signal was re-raised before promotion finished");
      }
      return defaultFileSystem.rename(source, target);
    }
  };

  await buildSite({ ...fixture, publicPaths: ["public"], fsApi: promotionFs, processApi, logger: quietLogger });

  assert.equal(signalledDuringPromotion, true, "the fixture never exercised the promotion window");
  // Promotion completed: the artifact is whole, not half-replaced.
  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");
  assert.equal(await fs.readFile(join(fixture.output, "public", "nested", "child.txt"), "utf8"), "child\n");
  // Only then is the deferred signal re-raised, after the lock and stage are cleaned up.
  assert.deepEqual(raised, ["SIGINT"], "the deferred signal was never re-raised");
  await assert.rejects(fs.lstat(lockPath), { code: "ENOENT" });
  await assert.rejects(fs.lstat(stageAtSignal), { code: "ENOENT" });
  assert.equal(listeners.size, 0);
});

test("operating-system metadata never reaches the artifact and any other stray dotfile fails the build", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  // Finder recreates .DS_Store whenever a folder is opened, so it is skipped, not fatal.
  for (const junk of [".DS_Store", "._file.txt", "Thumbs.db"]) {
    await fs.writeFile(join(fixture.root, "public", "nested", junk), "metadata\n");
  }
  await fs.writeFile(join(fixture.output, ".DS_Store"), "metadata in the prior artifact\n");
  await buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger });
  const built = await inspectTree({ root: fixture.output });
  assert.deepEqual(built.map(({ path }) => path), ["public", "public/file.txt", "public/nested", "public/nested/child.txt"]);
  assert.equal(built.some(({ path }) => path.split("/").some((segment) => segment.startsWith("."))), false);

  // A copied secret or an editor swap file is a mistake: publishing it and dropping it silently
  // are both wrong, so the build names it and leaves the prior artifact untouched.
  for (const stray of [".env", "notes.txt.swp", "draft.html~", ".hidden-dir"]) {
    const path = join(fixture.root, "public", "nested", stray);
    if (stray === ".hidden-dir") await fs.mkdir(path);
    else await fs.writeFile(path, "stray\n");
    await assert.rejects(
      () => buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger }),
      new RegExp(`Stray file under a public path: public/nested/${stray.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.`)
    );
    await fs.rm(path, { recursive: true });
  }
  assert.equal(await fs.readFile(join(fixture.output, "public", "file.txt"), "utf8"), "new artifact\n");

  // RFC 8615 reserves /.well-known/ for exactly this kind of public metadata.
  await fs.mkdir(join(fixture.root, "public", ".well-known"));
  await fs.writeFile(join(fixture.root, "public", ".well-known", "security.txt"), "Contact: https://example.invalid/\n");
  await buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger });
  assert.equal(await fs.readFile(join(fixture.output, "public", ".well-known", "security.txt"), "utf8"), "Contact: https://example.invalid/\n");
});

test("the canonical public tree carries no dot-prefixed segment beyond .well-known", async () => {
  for (const { path } of await inspectPublicTree()) {
    const hidden = path.split("/").filter((segment) => segment.startsWith(".") && segment !== ".well-known");
    assert.deepEqual(hidden, [], `${path} would publish a hidden file`);
  }
});

test("the site publishes an RFC 9116 security.txt that routes reports to private disclosure", async () => {
  const published = (await inspectPublicTree()).map(({ path }) => path);
  assert.ok(published.includes(".well-known/security.txt"), "security.txt is not in the public tree");
  const text = await fs.readFile(join(canonicalRoot, ".well-known", "security.txt"), "utf8");
  const fields = new Map(text.trimEnd().split("\n").map((line) => {
    const colon = line.indexOf(": ");
    assert.ok(colon > 0, `malformed security.txt line: ${line}`);
    return [line.slice(0, colon), line.slice(colon + 2)];
  }));
  assert.equal(fields.get("Contact"), "https://github.com/NellInc/Bounder/security/advisories/new");
  assert.equal(fields.get("Canonical"), "https://www.bounder.io/.well-known/security.txt");
  assert.equal(fields.get("Policy"), "https://github.com/NellInc/Bounder/blob/main/SECURITY.md");
  // RFC 9116 asks for an expiry under a year away. Anchor it to the newest release entry rather
  // than the wall clock, so the check is deterministic and each release renews it.
  const expires = Date.parse(fields.get("Expires") ?? "");
  assert.ok(Number.isFinite(expires), "Expires must be an RFC 3339 timestamp");
  const changelog = await fs.readFile(join(canonicalRoot, "CHANGELOG.md"), "utf8");
  const [, newest] = /^## \d+\.\d+\.\d+ · (\d{4}-\d{2}-\d{2})/mu.exec(changelog) ?? [];
  const released = Date.parse(`${newest}T00:00:00Z`);
  assert.ok(expires > released, "security.txt has expired relative to the newest release");
  assert.ok(expires - released <= 366 * 24 * 60 * 60 * 1000, "security.txt expires more than a year after the newest release");
});

function mp4Box(type, payload) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length, 0);
  header.write(type, 4, 4, "ascii");
  return Buffer.concat([header, payload]);
}

function mp4DurationPayload(durationSec, timescale = 1000, version = 0) {
  if (version === 1) {
    const buf = Buffer.alloc(32);
    buf[0] = 1;
    buf.writeUInt32BE(timescale, 20);
    buf.writeBigUInt64BE(BigInt(Math.round(durationSec * timescale)), 24);
    return buf;
  }
  const buf = Buffer.alloc(20);
  buf.writeUInt32BE(timescale, 12);
  buf.writeUInt32BE(Math.round(durationSec * timescale), 16);
  return buf;
}

function makeSyntheticMp4({ faststart = true, durationSec = 60, tracks = [["vide", 60], ["soun", 60]], mdatPayload = Buffer.from("media"), version = 0 } = {}) {
  const trakBoxes = tracks.map(([handler, dur]) => {
    const hdlrPayload = Buffer.alloc(12);
    hdlrPayload.write(handler, 8, 4, "ascii");
    const mdia = mp4Box("mdia", Buffer.concat([
      mp4Box("mdhd", mp4DurationPayload(dur, 1000, version)),
      mp4Box("hdlr", hdlrPayload)
    ]));
    return mp4Box("trak", mdia);
  });
  const moov = mp4Box("moov", Buffer.concat([
    mp4Box("mvhd", mp4DurationPayload(durationSec, 1000, version)),
    ...trakBoxes
  ]));
  const mdat = mp4Box("mdat", mdatPayload);
  const ftyp = mp4Box("ftyp", Buffer.from("isom\0\0\x02\0"));
  return Buffer.concat(faststart ? [ftyp, moov, mdat] : [ftyp, mdat, moov]);
}

test("the LLM UI smells gate blocks banned kickers, pulse keyframes, purple aurora, heading emojis, hype copy, and stack leakage", async (t) => {
  assert.deepEqual(findUiSmells("vendor/third-party.css", ".eyebrow { color: #6366f1; }"), []);
  assert.deepEqual(findUiSmells("data/notes.txt", "Supercharge"), []);
  assert.deepEqual(findUiSmells("styles.css", "body { color: #11130f; }"), []);
  assert.deepEqual(findUiSmells("index.html", "<h1>Bounder</h1><p>Calm prose with ✨ emoji in paragraph text.</p>"), []);

  assert.equal(findUiSmells("styles.css", ".section-label { text-transform: uppercase; }").length, 1);
  assert.equal(findUiSmells("styles.css", ".status-kicker::before { content: ''; }").length, 1);
  assert.equal(findUiSmells("styles.css", ".continuity-kicker, .fleet-kicker { font-size: 12px; }").length, 1);
  assert.equal(findUiSmells("styles.css", "@keyframes live-dot-pulse { 0% { opacity: 1; } }").length, 1);
  assert.equal(findUiSmells("styles.css", ".hero { background: #6366f1; }").length, 1);
  assert.equal(findUiSmells("styles.css", ".aurora-blob { filter: blur(80px); }").length, 1);

  assert.equal(findUiSmells("index.html", "<p class=\"eyebrow\">Intro</p>").length, 1);
  assert.equal(findUiSmells("index.html", "<span class=\"animate-pulse\">LIVE</span>").length, 1);
  assert.equal(findUiSmells("index.html", "<span>SYSTEM ONLINE</span>").length, 1);
  assert.equal(findUiSmells("index.html", "<div style=\"color:#8b5cf6\"></div>").length, 1);
  assert.equal(findUiSmells("index.html", "<h2>🚀 Launch now</h2>").length, 1);
  assert.equal(findUiSmells("index.html", "<button>✨ Run</button>").length, 1);
  assert.equal(findUiSmells("index.html", "<nav><a href=\"/\">⚡ Home</a></nav>").length, 1);
  assert.equal(findUiSmells("index.html", "<p>Supercharge your safety workflow.</p>").length, 1);
  assert.equal(findUiSmells("index.html", "<p>It's not just a gate.</p>").length, 1);
  assert.equal(findUiSmells("index.html", "<footer>Built with React</footer>").length, 1);

  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  await fs.writeFile(join(fixture.root, "public", "bad.html"), "<p class=\"section-label\">Overview</p><h1>Unleash safety</h1>");
  await assert.rejects(
    buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger }),
    /Publication quality gate failed:[\s\S]*decorative eyebrow\/kicker class[\s\S]*performative startup hype copy/
  );
  await assertPriorArtifactPreserved(fixture);
});

test("the shipped MP4 integrity gate enforces faststart, non-empty media, video+audio streams, and VTT duration parity", async (t) => {
  const valid = makeSyntheticMp4({ faststart: true, durationSec: 120, tracks: [["vide", 120], ["soun", 120]] });
  const validV1 = makeSyntheticMp4({ faststart: true, durationSec: 90, tracks: [["vide", 90], ["soun", 90]], version: 1 });
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:01:55.000\nCaption line.\n";
  assert.deepEqual(validateShippedMp4("assets/video/demo.mp4", valid, vtt), []);
  assert.deepEqual(validateShippedMp4("assets/video/demo-v1.mp4", validV1, null), []);
  assert.equal(inspectMp4Media(valid).moovOffset < inspectMp4Media(valid).mdatOffset, true);
  assert.equal(parseLastVttEndSeconds("WEBVTT\n\n01:02.500 --> 01:05.250\nShort\n"), 65.25);

  assert.match(validateShippedMp4("empty.mp4", Buffer.alloc(0)).join("\n"), /empty/);
  assert.match(validateShippedMp4("broken.mp4", Buffer.from("not-an-mp4")).join("\n"), /missing a valid moov\/mdat/);
  assert.match(validateShippedMp4("empty-mdat.mp4", makeSyntheticMp4({ mdatPayload: Buffer.alloc(0) })).join("\n"), /missing a valid moov\/mdat/);

  const slowstart = makeSyntheticMp4({ faststart: false });
  assert.match(validateShippedMp4("slow.mp4", slowstart).join("\n"), /not faststart/);

  const silent = makeSyntheticMp4({ tracks: [["vide", 60]] });
  assert.match(validateShippedMp4("silent.mp4", silent).join("\n"), /both video \(vide\) and audio \(soun\)/);

  const mismatched = makeSyntheticMp4({ tracks: [["vide", 60], ["soun", 50]] });
  assert.match(validateShippedMp4("drift.mp4", mismatched).join("\n"), /audio\/video duration mismatch/);

  const truncated = makeSyntheticMp4({ durationSec: 40, tracks: [["vide", 40], ["soun", 40]] });
  assert.match(validateShippedMp4("short.mp4", truncated, vtt).join("\n"), /shorter than companion VTT end/);

  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  await fs.writeFile(join(fixture.root, "public", "clip.mp4"), slowstart);
  await fs.writeFile(join(fixture.root, "public", "clip.vtt"), vtt);
  await assert.rejects(
    buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger }),
    /Publication quality gate failed:[\s\S]*not faststart/
  );
  await assertPriorArtifactPreserved(fixture);

  await fs.writeFile(join(fixture.root, "public", "clip.mp4"), valid);
  await buildSite({ ...fixture, publicPaths: ["public"], logger: quietLogger });
  await validatePublishedAssets({
    root: fixture.root,
    snapshot: await inspectPublicTree({ root: fixture.root, publicPaths: ["public"] })
  });
});

test("a film is checked against the captions its page gives it, whatever they are called", async (t) => {
  const player = (captions) => `<video controls>
    <source src="film-v3.mp4" type="video/mp4"><track kind="captions" src="${captions}" srclang="en">
  </video>`;
  assert.deepEqual(findCaptionPairs("public/film.html", player("captions-v1.vtt")), [["public/film-v3.mp4", "public/captions-v1.vtt"]]);
  assert.deepEqual(
    findCaptionPairs("guides/film.html", '<video src="/a.mp4?v=3"><track src="../b.vtt"></video><video src="https://example.test/c.mp4"><track src="d.vtt"></video>'),
    [["a.mp4", "b.vtt"]]
  );

  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.base, { recursive: true, force: true }));
  const publish = async (durationSec, captions = "captions-v1.vtt") => {
    await fs.writeFile(join(fixture.root, "public", "film.html"), player(captions));
    await fs.writeFile(join(fixture.root, "public", "film-v3.mp4"), makeSyntheticMp4({ durationSec, tracks: [["vide", durationSec], ["soun", durationSec]] }));
    await validatePublishedAssets({ root: fixture.root, snapshot: await inspectPublicTree({ root: fixture.root, publicPaths: ["public"] }) });
  };
  await fs.writeFile(join(fixture.root, "public", "captions-v1.vtt"), "WEBVTT\n\n00:00:01.000 --> 00:01:55.000\nCaption line.\n");
  await publish(120);
  await assert.rejects(publish(40), /film-v3\.mp4: MP4 duration \(40\.00s\) is shorter than companion VTT end \(115\.00s\)/);
  await assert.rejects(publish(120, "captions-v2.vtt"), /film\.html: captions public\/captions-v2\.vtt are not published/);

  const site = await fs.readFile(join(canonicalRoot, "index.html"), "utf8");
  assert.deepEqual(findCaptionPairs("index.html", site), [["assets/video/bounder-explainer-v3.mp4", "assets/video/bounder-explainer-v1.vtt"]]);
});
