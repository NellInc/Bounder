import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import * as nodeFs from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MAX_PUBLIC_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_PUBLIC_ENTRIES = 10_000;
export const MAX_PUBLIC_TOTAL_BYTES = 512 * 1024 * 1024;

export const canonicalPublicPaths = Object.freeze([
  ".well-known", "404.html", "CNAME", "CHANGELOG.md", "LICENSE", "NOTICE", "README.md",
  "SECURITY.md", "VERSION", "contact.html", "continuity-evidence.js",
  "favicon.ico", "index.html", "llms.txt", "indexnow-key.txt", "policy-roundtrip.js", "privacy.html",
  "robots.txt", "simulator-bootstrap.js", "simulator-contracts.js",
  "simulator-fallback.js", "simulator-world.js", "simulator.css",
  "simulator.html", "simulator.js", "site.js", "sitemap.xml",
  "staging-feed.js", "styles.css", "terms.html", "assets", "data",
  "guides", "images", "release", "runtime", "schemas", "simulator", "ui", "vendor"
]);

export const defaultFileSystem = Object.freeze({ ...nodeFs });

const modulePath = fileURLToPath(import.meta.url);
export const canonicalRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

const comparePaths = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function validateSafeRelativePath(value, label = "path") {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  if (Buffer.byteLength(value, "utf8") > 4096) throw new Error(`${label} exceeds the 4096-byte portable path limit`);
  if (value.includes("\0")) throw new Error(`${label} contains a NUL byte: ${JSON.stringify(value)}`);
  if (/[\u0000-\u001f\u007f]/u.test(value)) throw new Error(`${label} contains a control character: ${JSON.stringify(value)}`);
  if (value.includes("\\")) throw new Error(`${label} must use POSIX separators: ${value}`);
  if (isAbsolute(value) || value.startsWith("/")) throw new Error(`${label} must be relative: ${value}`);
  if (value !== value.normalize("NFC")) throw new Error(`${label} must use NFC Unicode: ${value}`);
  if (posix.normalize(value) !== value) throw new Error(`${label} is not normalized: ${value}`);
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`${label} contains an unsafe segment: ${value}`);
  }
  if (segments.some((segment) => Buffer.byteLength(segment, "utf8") > 255)) {
    throw new Error(`${label} contains a segment longer than 255 bytes: ${value}`);
  }
  return value;
}

export function portableCollisionKey(value) {
  return validateSafeRelativePath(value).normalize("NFKC").toLowerCase();
}

export function resolveContainedPath(root, relativePath, label = "path") {
  const safePath = validateSafeRelativePath(relativePath, label);
  const absoluteRoot = resolve(root);
  const absolutePath = resolve(absoluteRoot, ...safePath.split("/"));
  const fromRoot = relative(absoluteRoot, absolutePath);
  if (fromRoot === "" || fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error(`${label} escapes the root: ${relativePath}`);
  }
  return absolutePath;
}

function isSameOrDescendant(parent, candidate) {
  const fromParent = relative(resolve(parent), resolve(candidate));
  return fromParent === "" || (fromParent !== ".." && !fromParent.startsWith(`..${sep}`) && !isAbsolute(fromParent));
}

async function assertRealRoot(root, fsApi, label = "tree root") {
  const info = await fsApi.lstat(root);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`${label} must be a real directory: ${root}`);
}

export async function lstatContainedPath(root, relativePath, fsApi = defaultFileSystem, label = "path") {
  const safePath = validateSafeRelativePath(relativePath, label);
  const absoluteRoot = resolve(root);
  await assertRealRoot(absoluteRoot, fsApi);
  let current = absoluteRoot;
  let info;
  const segments = safePath.split("/");

  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    info = await fsApi.lstat(current);
    if (info.isSymbolicLink()) throw new Error(`${label} may not traverse a symlink: ${safePath}`);
    if (index < segments.length - 1 && !info.isDirectory()) {
      throw new Error(`${label} has a non-directory ancestor: ${segments.slice(0, index + 1).join("/")}`);
    }
  }

  return { absolutePath: current, info };
}

async function lstatOrNull(path, fsApi) {
  try {
    return await fsApi.lstat(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function renameToAbsentTarget({ source, target, expectedSourceIdentity, fsApi, label, warnings }) {
  const sourceBefore = await fsApi.lstat(source);
  if (expectedSourceIdentity && !isSameNodeIdentity(expectedSourceIdentity, sourceBefore)) {
    throw new Error(`${label} source ownership was lost before rename`);
  }
  if (await lstatOrNull(target, fsApi)) {
    const error = new Error(`${label} target already exists: ${target}`);
    error.code = "EEXIST";
    throw error;
  }

  try {
    await fsApi.rename(source, target);
    const targetAfter = await fsApi.lstat(target);
    if (!isSameNodeIdentity(sourceBefore, targetAfter)) {
      throw new Error(`${label} target ownership was lost after rename`);
    }
  } catch (error) {
    let sourceAfter;
    let targetAfter;
    try {
      [sourceAfter, targetAfter] = await Promise.all([
        lstatOrNull(source, fsApi),
        lstatOrNull(target, fsApi)
      ]);
    } catch (inspectionError) {
      throw new AggregateError(
        [error, inspectionError],
        `${label} failed and its filesystem postcondition could not be inspected`
      );
    }
    if (
      !sourceAfter
      && targetAfter
      && sourceBefore.dev === targetAfter.dev
      && sourceBefore.ino === targetAfter.ino
    ) {
      warnings.push(new Error(`${label} completed although the filesystem adapter reported failure`, { cause: error }));
      return sourceBefore;
    }
    throw error;
  }
  return sourceBefore;
}

function isSameNodeIdentity(left, right) {
  return Boolean(left && right && left.dev === right.dev && left.ino === right.ino);
}

async function quarantineOwnedTree({ path, expectedIdentity, fsApi, label, warnings }) {
  const recoveryRoot = await fsApi.mkdtemp(join(dirname(path), `.${basename(path)}.failed-`));
  const recovery = join(recoveryRoot, "artifact");
  try {
    await renameToAbsentTarget({
      source: path,
      target: recovery,
      expectedSourceIdentity: expectedIdentity,
      fsApi,
      label,
      warnings
    });
    return { recoveryRoot, recovery };
  } catch (error) {
    let sourceAfter;
    let recoveryAfter;
    try {
      [sourceAfter, recoveryAfter] = await Promise.all([
        lstatOrNull(path, fsApi),
        lstatOrNull(recovery, fsApi)
      ]);
    } catch (inspectionError) {
      throw new AggregateError(
        [error, inspectionError],
        `${label} failed and recovery ownership could not be inspected at ${recoveryRoot}`
      );
    }
    if (!sourceAfter && recoveryAfter) {
      return {
        recoveryRoot,
        recovery,
        ownershipLost: !isSameNodeIdentity(expectedIdentity, recoveryAfter)
      };
    }
    try {
      await fsApi.rmdir(recoveryRoot);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `${label} failed; recovery data was preserved at ${recoveryRoot}`);
    }
    throw error;
  }
}

function registerEntry(entry, registry, entries, limits) {
  const key = portableCollisionKey(entry.path);
  const existing = registry.get(key);
  if (existing) {
    throw new Error(`Duplicate or case-colliding public paths: ${existing} and ${entry.path}`);
  }
  if (entries.length >= limits.maxEntries) {
    throw new Error(`Public tree exceeds the ${limits.maxEntries}-entry limit`);
  }
  if (entry.type === "file") {
    const nextTotal = limits.totalBytes + entry.bytes;
    if (!Number.isSafeInteger(nextTotal) || nextTotal > limits.maxTotalBytes) {
      throw new Error(`Public tree exceeds the ${limits.maxTotalBytes}-byte aggregate limit`);
    }
    limits.totalBytes = nextTotal;
  }
  registry.set(key, entry.path);
  entries.push(entry);
}

async function inspectEntry({ absoluteRoot, relativePath, fsApi, maxFileBytes, registry, entries, limits }) {
  const { absolutePath, info } = await lstatContainedPath(absoluteRoot, relativePath, fsApi, "public path");

  if (info.isSymbolicLink()) throw new Error(`Public path may not be a symlink: ${relativePath}`);

  if (info.isDirectory()) {
    registerEntry({ path: relativePath, type: "directory" }, registry, entries, limits);
    const names = (await fsApi.readdir(absolutePath)).sort(comparePaths);
    if (entries.length + names.length > limits.maxEntries) {
      throw new Error(`Public tree exceeds the ${limits.maxEntries}-entry limit`);
    }
    for (const name of names) {
      if (isPublicationJunk(validateSafeRelativePath(name, `entry under ${relativePath}`), relativePath)) continue;
      await inspectEntry({
        absoluteRoot,
        relativePath: `${relativePath}/${name}`,
        fsApi,
        maxFileBytes,
        registry,
        entries,
        limits
      });
    }
    return;
  }

  if (!info.isFile()) throw new Error(`Public path must be a regular file or directory: ${relativePath}`);
  if (!Number.isSafeInteger(info.nlink) || info.nlink !== 1) {
    throw new Error(`Public file may not be a hard link: ${relativePath}`);
  }
  if (!Number.isSafeInteger(info.size) || info.size < 0 || info.size > maxFileBytes) {
    throw new Error(`Public file exceeds the ${maxFileBytes}-byte limit: ${relativePath} (${info.size} bytes)`);
  }

  const bytes = await fsApi.readFile(absolutePath);
  if (bytes.length !== info.size) throw new Error(`Public file changed while being inspected: ${relativePath}`);
  registerEntry({ path: relativePath, type: "file", bytes: bytes.length, sha256: sha256(bytes) }, registry, entries, limits);
}

export async function inspectPublicTree({
  root = canonicalRoot,
  publicPaths = canonicalPublicPaths,
  fsApi = defaultFileSystem,
  maxFileBytes = MAX_PUBLIC_FILE_BYTES,
  maxEntries = MAX_PUBLIC_ENTRIES,
  maxTotalBytes = MAX_PUBLIC_TOTAL_BYTES
} = {}) {
  const absoluteRoot = resolve(root);
  if (!Array.isArray(publicPaths) || publicPaths.length === 0) throw new Error("publicPaths must be a non-empty array");
  for (const [value, label] of [
    [maxFileBytes, "maxFileBytes"],
    [maxEntries, "maxEntries"],
    [maxTotalBytes, "maxTotalBytes"]
  ]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label} must be a positive safe integer`);
  }
  await assertRealRoot(absoluteRoot, fsApi);
  const registry = new Map();
  const entries = [];
  const limits = { maxEntries, maxTotalBytes, totalBytes: 0 };

  for (const relativePath of publicPaths) {
    validateSafeRelativePath(relativePath, "allowlisted public path");
    await inspectEntry({ absoluteRoot, relativePath, fsApi, maxFileBytes, registry, entries, limits });
  }

  return entries.sort((left, right) => comparePaths(left.path, right.path));
}

export async function inspectTree({
  root,
  fsApi = defaultFileSystem,
  maxFileBytes = MAX_PUBLIC_FILE_BYTES,
  maxEntries = MAX_PUBLIC_ENTRIES,
  maxTotalBytes = MAX_PUBLIC_TOTAL_BYTES
}) {
  const absoluteRoot = resolve(root);
  await assertRealRoot(absoluteRoot, fsApi);
  const names = (await fsApi.readdir(absoluteRoot)).sort(comparePaths);
  const registry = new Map();
  const entries = [];
  const limits = { maxEntries, maxTotalBytes, totalBytes: 0 };
  for (const name of names) {
    if (isPublicationJunk(validateSafeRelativePath(name, "tree entry"), ".")) continue;
    await inspectEntry({
      absoluteRoot,
      relativePath: name,
      fsApi,
      maxFileBytes,
      registry,
      entries,
      limits
    });
  }
  return entries.sort((left, right) => comparePaths(left.path, right.path));
}

export function assertEquivalentTrees(expected, actual) {
  if (expected.length !== actual.length) {
    throw new Error(`Artifact entry count mismatch: expected ${expected.length}, got ${actual.length}`);
  }
  for (let index = 0; index < expected.length; index += 1) {
    const left = expected[index];
    const right = actual[index];
    if (JSON.stringify(left) !== JSON.stringify(right)) {
      throw new Error(`Artifact differs at ${left?.path ?? index}: expected ${JSON.stringify(left)}, got ${JSON.stringify(right)}`);
    }
  }
}

async function copyFileCloneFirst(fsApi, source, target) {
  if (fsApi.copyFile !== nodeFs.copyFile) {
    await fsApi.copyFile(source, target);
    return;
  }
  try {
    await fsApi.copyFile(source, target, fsConstants.COPYFILE_FICLONE);
  } catch (error) {
    if (!["EINVAL", "ENOSYS", "ENOTSUP", "EPERM", "EXDEV"].includes(error?.code)) throw error;
    await fsApi.copyFile(source, target);
  }
}

async function copySnapshot({ root, stage, snapshot, fsApi, maxFileBytes }) {
  for (const entry of snapshot.filter(({ type }) => type === "directory")) {
    await fsApi.mkdir(resolveContainedPath(stage, entry.path, "staged directory"), { recursive: true });
  }

  for (const entry of snapshot.filter(({ type }) => type === "file")) {
    const { absolutePath: source, info: before } = await lstatContainedPath(root, entry.path, fsApi, "source file");
    const target = resolveContainedPath(stage, entry.path, "staged file");
    if (before.isSymbolicLink() || !before.isFile()) throw new Error(`Source stopped being a regular file: ${entry.path}`);
    if (!Number.isSafeInteger(before.nlink) || before.nlink !== 1) throw new Error(`Source became a hard link: ${entry.path}`);
    if (!Number.isSafeInteger(before.size) || before.size < 0 || before.size > maxFileBytes) {
      throw new Error(`Source file violates the size limit during copy: ${entry.path}`);
    }
    await fsApi.mkdir(dirname(target), { recursive: true });
    await copyFileCloneFirst(fsApi, source, target);
    const copied = await fsApi.lstat(target);
    if (copied.isSymbolicLink() || !copied.isFile()) throw new Error(`Copied output is not a regular file: ${entry.path}`);
    const bytes = await fsApi.readFile(target);
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) {
      throw new Error(`Source changed while the artifact was being copied: ${entry.path}`);
    }
  }
}

async function verifyPromotedTree({ output, expected, fsApi, maxFileBytes, maxEntries, maxTotalBytes, label }) {
  const actual = await inspectTree({
    root: output,
    fsApi,
    maxFileBytes,
    maxEntries,
    maxTotalBytes
  });
  try {
    assertEquivalentTrees(expected, actual);
  } catch (error) {
    throw new Error(`${label} failed byte-for-byte verification`, { cause: error });
  }
}

async function promoteStage({
  output,
  stage,
  expected,
  fsApi,
  maxFileBytes,
  maxEntries,
  maxTotalBytes,
  warnings
}) {
  const existing = await lstatOrNull(output, fsApi);
  if (existing && (existing.isSymbolicLink() || !existing.isDirectory())) {
    throw new Error(`Existing artifact must be a real directory: ${output}`);
  }

  if (!existing) {
    let promotedIdentity;
    try {
      promotedIdentity = await renameToAbsentTarget({
        source: stage,
        target: output,
        fsApi,
        label: "Artifact promotion",
        warnings
      });
      await verifyPromotedTree({
        output,
        expected,
        fsApi,
        maxFileBytes,
        maxEntries,
        maxTotalBytes,
        label: "Promoted artifact"
      });
    } catch (error) {
      if (promotedIdentity) {
        try {
          const { recovery } = await quarantineOwnedTree({
            path: output,
            expectedIdentity: promotedIdentity,
            fsApi,
            label: "Failed artifact quarantine",
            warnings
          });
          throw new Error(`Artifact verification failed; the failed output was preserved at ${recovery}`, { cause: error });
        } catch (cleanupError) {
          if (cleanupError.cause === error) throw cleanupError;
          throw new AggregateError([error, cleanupError], "Artifact promotion and rollback failed");
        }
      }
      throw error;
    }
    return;
  }

  const previous = await inspectTree({
    root: output,
    fsApi
  });

  const backupRoot = await fsApi.mkdtemp(join(dirname(output), `.${basename(output)}.backup-`));
  const backup = join(backupRoot, "artifact");
  let promotedIdentity;
  let failedRecovery;
  try {
    await renameToAbsentTarget({
      source: output,
      target: backup,
      expectedSourceIdentity: existing,
      fsApi,
      label: "Artifact backup",
      warnings
    });
  } catch (error) {
    try {
      await fsApi.rmdir(backupRoot);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `Artifact backup preparation failed for ${output}`);
    }
    throw error;
  }
  try {
    promotedIdentity = await renameToAbsentTarget({
      source: stage,
      target: output,
      fsApi,
      label: "Artifact promotion",
      warnings
    });
    await verifyPromotedTree({
      output,
      expected,
      fsApi,
      maxFileBytes,
      maxEntries,
      maxTotalBytes,
      label: "Promoted artifact"
    });
  } catch (error) {
    const errors = [error];
    let outputCleared = false;
    if (promotedIdentity) {
      try {
        failedRecovery = await quarantineOwnedTree({
          path: output,
          expectedIdentity: promotedIdentity,
          fsApi,
          label: "Failed artifact quarantine",
          warnings
        });
        outputCleared = true;
      } catch (cleanupError) {
        errors.push(cleanupError);
      }
    } else {
      try {
        outputCleared = !(await lstatOrNull(output, fsApi));
      } catch (inspectionError) {
        errors.push(new Error("Failed artifact state could not be inspected before restoration", { cause: inspectionError }));
      }
    }
    let backupMoved = false;
    if (outputCleared) {
      try {
        await renameToAbsentTarget({
          source: backup,
          target: output,
          fsApi,
          label: "Artifact restoration",
          warnings
        });
        backupMoved = true;
        await verifyPromotedTree({
          output,
          expected: previous,
          fsApi,
          maxFileBytes: MAX_PUBLIC_FILE_BYTES,
          maxEntries: MAX_PUBLIC_ENTRIES,
          maxTotalBytes: MAX_PUBLIC_TOTAL_BYTES,
          label: "Restored artifact"
        });
      } catch (restoreError) {
        errors.push(restoreError);
      }
    }
    try {
      if (backupMoved && failedRecovery) await fsApi.rmdir(backupRoot);
      else if (backupMoved) await fsApi.rm(backupRoot, { recursive: true, force: true });
    } catch (cleanupError) {
      errors.push(cleanupError);
    }
    if (failedRecovery) {
      throw new AggregateError(
        errors,
        `Artifact promotion failed; the prior artifact was restored and the failed output was preserved at ${failedRecovery.recovery}`
      );
    }
    if (errors.length > 1) throw new AggregateError(errors, `Artifact promotion or restoration failed for ${output}`);
    throw error;
  }
  try {
    await fsApi.rm(backupRoot, { recursive: true, force: true });
  } catch (error) {
    warnings.push(new Error(`Published successfully but could not remove backup ${backupRoot}`, { cause: error }));
  }
}

function reportWarning(logger, warning) {
  try {
    logger?.warn?.(warning);
  } catch {
    // A diagnostic sink must never change publication state.
  }
}

export const LOCK_OWNER_FILE = "owner.json";
export const PUBLICATION_SIGNALS = Object.freeze(["SIGINT", "SIGTERM"]);

// The lock records its owner so that a build killed outright -- by a CI step timeout, by a
// Playwright webServer budget, by a machine losing power -- cannot poison every later build
// with a directory nobody will ever remove.
async function readLockOwnerPid(lock, fsApi) {
  try {
    const owner = JSON.parse(await fsApi.readFile(join(lock, LOCK_OWNER_FILE), "utf8"));
    return Number.isSafeInteger(owner?.pid) && owner.pid > 0 ? owner.pid : null;
  } catch {
    return null;
  }
}

function isProcessAlive(pid, processApi) {
  try {
    processApi.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM is a live process owned by another user. Only ESRCH proves the owner is gone.
    return error?.code !== "ESRCH";
  }
}

// Called while the lock is held, so any stage or backup sibling is necessarily an orphan from
// an interrupted build rather than a peer's work in progress. `.failed-*` quarantine trees are
// deliberate evidence of a rollback and are never swept.
export async function sweepOrphanedScratch({ output, fsApi, warnings }) {
  const parent = dirname(output);
  const name = basename(output);
  let entries;
  try {
    entries = await fsApi.readdir(parent);
  } catch (error) {
    warnings.push(new Error(`Could not scan for orphaned publication scratch beside ${output}`, { cause: error }));
    return [];
  }
  const orphans = entries
    .filter((entry) => entry.startsWith(`.${name}.stage-`) || entry.startsWith(`.${name}.backup-`))
    .sort(comparePaths);
  const removed = [];
  for (const entry of orphans) {
    const path = join(parent, entry);
    try {
      await fsApi.rm(path, { recursive: true, force: true });
      removed.push(entry);
    } catch (error) {
      warnings.push(new Error(`Could not remove orphaned publication scratch: ${path}`, { cause: error }));
    }
  }
  if (removed.length > 0) {
    warnings.push(new Error(`Removed publication scratch left by an interrupted build: ${removed.join(", ")}`));
  }
  return removed;
}

export async function buildSite({
  root = canonicalRoot,
  output = resolve(root, "_site"),
  publicPaths = canonicalPublicPaths,
  fsApi = defaultFileSystem,
  maxFileBytes = MAX_PUBLIC_FILE_BYTES,
  maxEntries = MAX_PUBLIC_ENTRIES,
  maxTotalBytes = MAX_PUBLIC_TOTAL_BYTES,
  logger = console,
  processApi = process
} = {}) {
  const requestedRoot = resolve(root);
  const absoluteOutput = resolve(output);
  await assertRealRoot(requestedRoot, fsApi, "publication root");
  const outputParent = dirname(absoluteOutput);
  const requestedOutputIsInRoot = isSameOrDescendant(requestedRoot, absoluteOutput);
  const requestedParentFromRoot = relative(requestedRoot, outputParent);
  if (
    requestedOutputIsInRoot
    && requestedParentFromRoot !== ""
    && requestedParentFromRoot !== ".."
    && !requestedParentFromRoot.startsWith(`..${sep}`)
    && !isAbsolute(requestedParentFromRoot)
  ) {
    const relativeParent = requestedParentFromRoot.split(sep).join("/");
    const { info } = await lstatContainedPath(
      requestedRoot,
      relativeParent,
      fsApi,
      "publication output ancestor"
    );
    if (!info.isDirectory()) {
      throw new Error(`Publication output parent must be a real existing directory: ${outputParent}`);
    }
  }
  const [absoluteRoot, realOutputParent] = await Promise.all([
    fsApi.realpath(requestedRoot),
    fsApi.realpath(outputParent)
  ]);
  await assertRealRoot(realOutputParent, fsApi, "publication output parent");
  const realOutput = join(realOutputParent, basename(absoluteOutput));
  const realOutputIsInRoot = isSameOrDescendant(absoluteRoot, realOutput);
  if (requestedOutputIsInRoot !== realOutputIsInRoot) {
    throw new Error("Publication output changes repository containment through a symlinked ancestor");
  }
  if (realOutput === absoluteRoot) throw new Error("The publication output may not replace the repository root");
  for (const relativePath of publicPaths) {
    const publicRoot = resolveContainedPath(absoluteRoot, relativePath, "allowlisted public path");
    if (isSameOrDescendant(publicRoot, realOutput) || isSameOrDescendant(realOutput, publicRoot)) {
      throw new Error(`Publication output overlaps allowlisted source path: ${relativePath}`);
    }
  }

  const existingOutput = await lstatOrNull(absoluteOutput, fsApi);
  if (existingOutput && (existingOutput.isSymbolicLink() || !existingOutput.isDirectory())) {
    throw new Error(`Existing artifact must be a real directory: ${absoluteOutput}`);
  }

  const snapshot = await inspectPublicTree({
    root: absoluteRoot,
    publicPaths,
    fsApi,
    maxFileBytes,
    maxEntries,
    maxTotalBytes
  });
  await validatePublishedAssets({ root: absoluteRoot, snapshot, fsApi });
  await fsApi.mkdir(dirname(absoluteOutput), { recursive: true });
  const lock = `${absoluteOutput}.lock`;
  let lockHeld = false;
  let stage = null;
  let result;
  let failure;
  const warnings = [];
  function removeSignalHandlers() {
    if (!signalHandlers) return;
    for (const [signal, handler] of signalHandlers) processApi.off(signal, handler);
    signalHandlers = null;
  }

  const heldByAnother = () => {
    const locked = new Error(`Another publication build holds the lock: ${lock}`);
    locked.code = "BUILD_LOCKED";
    return locked;
  };
  // Ownership begins at mkdir, not at the owner write: a writeFile that fails on a full or
  // read-only filesystem must still leave a lock this build knows it holds and will release,
  // rather than an ownerless directory the "no owner means held" rule blocks on forever.
  const acquireLock = async () => {
    await fsApi.mkdir(lock);
    lockHeld = true;
    await fsApi.writeFile(join(lock, LOCK_OWNER_FILE), `${JSON.stringify({ pid: processApi.pid })}\n`, { encoding: "utf8", flag: "wx" });
  };
  // Reclaiming a dead owner's lock by rm-then-mkdir is not atomic: two builders that both read
  // the same dead pid would both proceed, and the second one's orphan sweep would delete the
  // first one's live stage. A rename is the atomic claim -- exactly one builder wins it, and
  // the loser sees ENOENT and reports the lock as held.
  const claimStaleLock = async () => {
    const claimed = `${lock}.stale-${randomUUID()}`;
    try {
      await fsApi.rename(lock, claimed);
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "EEXIST" || error?.code === "ENOTEMPTY") throw heldByAnother();
      throw error;
    }
    try {
      await fsApi.rm(claimed, { recursive: true, force: true });
    } catch (error) {
      warnings.push(new Error(`Could not remove the reclaimed stale publication lock: ${claimed}`, { cause: error }));
    }
  };
  let signalHandlers = null;
  let promoting = false;
  let pendingSignal = null;

  try {
    try {
      await acquireLock();
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const ownerPid = await readLockOwnerPid(lock, fsApi);
      // A lock with no recorded owner is treated as held: a peer may be between its mkdir and
      // its owner write, and stealing the lock there would let two builds promote at once.
      if (ownerPid === null || isProcessAlive(ownerPid, processApi)) throw heldByAnother();
      await claimStaleLock();
      warnings.push(new Error(`Removed a stale publication lock owned by exited process ${ownerPid}: ${lock}`));
      try {
        await acquireLock();
      } catch (retryError) {
        if (retryError?.code === "EEXIST") throw heldByAnother();
        throw retryError;
      }
    }

    // Release the lock and the stage on interruption. Without this an interrupted build leaves
    // both behind, and the next build inherits a lock it has to prove stale before it can run.
    const onSignal = (signal) => {
      // Promotion is the one window where cleaning up is worse than not: removing the stage
      // mid-promotion, or dying between the backup and the rename, can leave the published
      // artifact half-replaced. Record the signal and let the outer cleanup re-raise it once
      // promotion has settled one way or the other.
      if (promoting) {
        pendingSignal = pendingSignal || signal;
        return;
      }
      void (async () => {
        try {
          if (stage) await fsApi.rm(stage, { recursive: true, force: true });
          if (lockHeld) await fsApi.rm(lock, { recursive: true, force: true });
        } catch {
          // Best effort: an interrupted build must not fail louder than the interruption.
        }
        removeSignalHandlers();
        processApi.kill(processApi.pid, signal);
      })();
    };
    signalHandlers = PUBLICATION_SIGNALS.map((signal) => [signal, () => onSignal(signal)]);
    for (const [signal, handler] of signalHandlers) processApi.on(signal, handler);

    await sweepOrphanedScratch({ output: absoluteOutput, fsApi, warnings });

    stage = await fsApi.mkdtemp(join(dirname(absoluteOutput), `.${basename(absoluteOutput)}.stage-`));
    await copySnapshot({ root: absoluteRoot, stage, snapshot, fsApi, maxFileBytes });
    const stagedSnapshot = await inspectTree({
      root: stage,
      fsApi,
      maxFileBytes,
      maxEntries,
      maxTotalBytes
    });
    assertEquivalentTrees(snapshot, stagedSnapshot);
    const sourceAfterCopy = await inspectPublicTree({
      root: absoluteRoot,
      publicPaths,
      fsApi,
      maxFileBytes,
      maxEntries,
      maxTotalBytes
    });
    try {
      assertEquivalentTrees(snapshot, sourceAfterCopy);
    } catch (error) {
      throw new Error("Public source tree changed while the artifact was being staged", { cause: error });
    }
    promoting = true;
    try {
      await promoteStage({
        output: absoluteOutput,
        stage,
        expected: snapshot,
        fsApi,
        maxFileBytes,
        maxEntries,
        maxTotalBytes,
        warnings
      });
    } finally {
      promoting = false;
    }
    stage = null;
    result = snapshot;
  } catch (error) {
    failure = error;
  } finally {
    const cleanupErrors = [];
    if (stage) {
      try {
        await fsApi.rm(stage, { recursive: true, force: true });
      } catch (error) {
        cleanupErrors.push(new Error(`Could not remove failed publication stage: ${stage}`, { cause: error }));
      }
    }
    if (lockHeld) {
      try {
        await fsApi.rm(lock, { recursive: true, force: true });
      } catch (error) {
        cleanupErrors.push(new Error(`Could not release publication lock: ${lock}`, { cause: error }));
      }
    }
    removeSignalHandlers();

    if (failure && cleanupErrors.length) failure = new AggregateError([failure, ...cleanupErrors], "Publication build and cleanup failed");
    else if (!failure) warnings.push(...cleanupErrors);
  }

  // A signal deferred through promotion is re-raised only now, with the stage and lock already
  // cleaned up by the block above and the handlers already removed.
  if (pendingSignal) processApi.kill(processApi.pid, pendingSignal);
  if (failure) throw failure;
  for (const warning of warnings) reportWarning(logger, warning);
  try {
    logger?.log?.(`Built ${result.filter(({ type }) => type === "file").length} files from ${publicPaths.length} allowlisted paths in ${basename(absoluteOutput)}/`);
  } catch {
    // A diagnostic sink must never turn a committed artifact into a failed build.
  }
  return result;
}

// Metadata that Finder, Spotlight and Explorer write into any folder they open. It is never
// publishable, and it reappears whenever a folder is browsed, so failing on it would make every
// local build and `npm test` intermittently red: directory walks skip it. Any other dot-prefixed
// or editor-backup name (an .env copy, a swap file) is a stray file that silently publishing and
// silently dropping would both misrepresent, so it fails the walk with its path. Explicitly
// allowlisted top-level paths are named by the allowlist and never pass through this filter;
// `.well-known` (RFC 8615) is the one dot-prefixed directory a published tree may contain.
export const OS_METADATA_NAMES = Object.freeze([".DS_Store", ".Spotlight-V100", ".Trashes", ".fseventsd", "Thumbs.db", "ehthumbs.db", "desktop.ini", "Desktop.ini"]);

export function isPublicationJunk(name, parent) {
  if (OS_METADATA_NAMES.includes(name) || name.startsWith("._")) return true;
  if (name === ".well-known") return false;
  if (name.startsWith(".") || name.endsWith("~") || /\.(?:swp|swo|swx|tmp|orig|rej)$/iu.test(name)) {
    const path = parent === "." ? name : `${parent}/${name}`;
    throw new Error(`Stray file under a public path: ${path}. Dot-prefixed files and editor artefacts are never published; remove it or move it out of the allowlisted tree.`);
  }
  return false;
}

const SKIPPED_UI_SMELL_PATH = /(?:^|\/)(?:vendor|node_modules|_backups|archive)\//i;
const CSS_SMELL_RULES = Object.freeze([
  ["decorative eyebrow/kicker selector", /\.(?:section-label|status-kicker|continuity-kicker|fleet-kicker|section-kicker|eyebrow|kicker|overline)(?=[^a-zA-Z0-9_-]|$)/i],
  ["pulsing dot keyframe or badge animation", /@keyframes\s+[a-z0-9_-]*pulse[a-z0-9_-]*\b|\.(?:pulse-dot|status-dot)(?=[^a-zA-Z0-9_-]|$)|\banimate-(?:pulse|ping)\b/i],
  ["generic purple/indigo aurora styling", /#(?:6366f1|8b5cf6|7c3aed)\b|\.(?:aurora(?:-blob|-bg)?)(?=[^a-zA-Z0-9_-]|$)/i]
]);
const HTML_SMELL_RULES = Object.freeze([
  ["decorative eyebrow/kicker class", /\bclass\s*=\s*["'][^"']*\b(?:section-label|status-kicker|continuity-kicker|fleet-kicker|section-kicker|eyebrow|kicker|overline)\b/i],
  ["pulsing status badge or fake telemetry", /\bclass\s*=\s*["'][^"']*\b(?:animate-pulse|animate-ping|pulse-dot|status-dot)\b|\b(?:SYSTEM ONLINE|LIVE TELEMETRY)\b/i],
  ["generic purple/indigo aurora styling", /#(?:6366f1|8b5cf6|7c3aed)\b|\b(?:indigo-500|violet-500|FloatingOrbs|MorphBlob)\b|\bclass\s*=\s*["'][^"']*\baurora(?:-blob|-bg)?\b/i]
]);
const HTML_TEXT_SMELL_RULES = Object.freeze([
  ["performative startup hype copy", /\b(?:supercharge|unleash|revolutionize|cutting-edge|next-generation)\b|\bit(?:'|\u2019)s not just a\b/i],
  ["stack/framework leakage in UI copy", /\b(?:Built with (?:React|Vite|Hugo)|100% Client-Side WebAssembly)\b/i]
]);
const UI_CHROME_BLOCKS = /<(?:h[1-4]|button|nav)\b[^>]*>[\s\S]*?<\/(?:h[1-4]|button|nav)>/gi;
const UI_HEADING_EMOJI = /[🚀✨💡🔥🎯⚡📊]/u;

export function findUiSmells(relativePath, source) {
  if (SKIPPED_UI_SMELL_PATH.test(relativePath)) return [];
  const lower = relativePath.toLowerCase();
  const findings = [];
  if (lower.endsWith(".css")) {
    for (const [label, pattern] of CSS_SMELL_RULES) {
      if (pattern.test(source)) findings.push(`${relativePath}: ${label}`);
    }
    return findings;
  }
  if (!lower.endsWith(".html")) return findings;
  for (const [label, pattern] of HTML_SMELL_RULES) {
    if (pattern.test(source)) findings.push(`${relativePath}: ${label}`);
  }
  for (const [block] of source.matchAll(UI_CHROME_BLOCKS)) {
    if (UI_HEADING_EMOJI.test(block)) {
      findings.push(`${relativePath}: decorative emoji in UI heading, button, or nav`);
      break;
    }
  }
  const visibleText = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  for (const [label, pattern] of HTML_TEXT_SMELL_RULES) {
    if (pattern.test(visibleText)) findings.push(`${relativePath}: ${label}`);
  }
  return findings;
}

function readMp4Boxes(bytes, start = 0, end = bytes.length) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
    let header = 8;
    if (size === 1 && offset + 16 <= end) {
      size = Number(bytes.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    boxes.push({ type, offset, size, dataStart: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

function readDurationBox(bytes, box) {
  const version = bytes[box.dataStart];
  const timescaleOffset = box.dataStart + (version === 1 ? 20 : 12);
  const durationOffset = box.dataStart + (version === 1 ? 24 : 16);
  const needed = durationOffset + (version === 1 ? 8 : 4);
  if (needed > box.end) return null;
  const timescale = bytes.readUInt32BE(timescaleOffset);
  if (!timescale) return null;
  const duration = version === 1 ? Number(bytes.readBigUInt64BE(durationOffset)) : bytes.readUInt32BE(durationOffset);
  return duration / timescale;
}

export function inspectMp4Media(bytes) {
  const topBoxes = readMp4Boxes(bytes);
  const moov = topBoxes.find(({ type }) => type === "moov") ?? null;
  const mdat = topBoxes.find(({ type }) => type === "mdat") ?? null;
  let durationSec = null;
  const tracks = new Map();
  if (moov) {
    for (const box of readMp4Boxes(bytes, moov.dataStart, moov.end)) {
      if (box.type === "mvhd") durationSec = readDurationBox(bytes, box);
      if (box.type !== "trak") continue;
      const mdia = readMp4Boxes(bytes, box.dataStart, box.end).find(({ type }) => type === "mdia");
      if (!mdia) continue;
      let handler = null;
      let trackDuration = null;
      for (const child of readMp4Boxes(bytes, mdia.dataStart, mdia.end)) {
        if (child.type === "hdlr" && child.dataStart + 12 <= child.end) {
          handler = bytes.subarray(child.dataStart + 8, child.dataStart + 12).toString("ascii");
        } else if (child.type === "mdhd") {
          trackDuration = readDurationBox(bytes, child);
        }
      }
      if (handler) tracks.set(handler, trackDuration);
    }
  }
  return {
    moovOffset: moov ? moov.offset : -1,
    mdatOffset: mdat ? mdat.offset : -1,
    mdatBytes: mdat ? mdat.end - mdat.dataStart : 0,
    durationSec,
    tracks
  };
}

export function parseLastVttEndSeconds(text) {
  let maxEnd = 0;
  for (const [, hours, minutes, seconds] of text.matchAll(/(?:\d{2}:)?\d{2}:\d{2}\.\d{3}\s+-->\s+(?:(\d{2}):)?(\d{2}):(\d{2}\.\d{3})/gu)) {
    const end = Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds);
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function validateShippedMp4(relativePath, bytes, vttText = null) {
  if (!bytes || bytes.length === 0) return [`${relativePath}: MP4 file is empty`];
  const info = inspectMp4Media(bytes);
  const issues = [];
  if (info.moovOffset < 0 || info.mdatOffset < 0 || info.mdatBytes <= 0) {
    issues.push(`${relativePath}: MP4 is missing a valid moov/mdat payload`);
    return issues;
  }
  if (info.moovOffset > info.mdatOffset) {
    issues.push(`${relativePath}: MP4 is not faststart (moov atom must precede mdat)`);
  }
  if (!info.tracks.has("vide") || !info.tracks.has("soun")) {
    issues.push(`${relativePath}: MP4 must contain both video (vide) and audio (soun) streams`);
  } else {
    const videoDuration = info.tracks.get("vide");
    const audioDuration = info.tracks.get("soun");
    if (videoDuration && audioDuration && Math.abs(videoDuration - audioDuration) > 3.5) {
      issues.push(`${relativePath}: MP4 audio/video duration mismatch (${audioDuration.toFixed(2)}s vs ${videoDuration.toFixed(2)}s)`);
    }
  }
  if (vttText !== null && info.durationSec !== null) {
    const lastCueEnd = parseLastVttEndSeconds(vttText);
    if (lastCueEnd > 0 && info.durationSec + 0.5 < lastCueEnd) {
      issues.push(`${relativePath}: MP4 duration (${info.durationSec.toFixed(2)}s) is shorter than companion VTT end (${lastCueEnd.toFixed(2)}s)`);
    }
  }
  return issues;
}

// A film and its captions need not share a name, so the page that plays them says which belong together.
export function findCaptionPairs(pagePath, source) {
  const pairs = [];
  for (const [player] of source.matchAll(/<video\b[\s\S]*?<\/video>/giu)) {
    const addresses = (tag) => [...player.matchAll(new RegExp(`<${tag}\\b[^>]*?\\ssrc="([^"?#]+)`, "giu"))]
      .map(([, address]) => address)
      .filter((address) => !/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(address))
      .map((address) => posix.join(address.startsWith("/") ? "." : posix.dirname(pagePath), address));
    for (const film of [...addresses("video"), ...addresses("source")]) {
      for (const captions of addresses("track")) pairs.push([film, captions]);
    }
  }
  return pairs;
}

export async function validatePublishedAssets({ root = canonicalRoot, snapshot, fsApi = defaultFileSystem }) {
  const filePaths = new Set(snapshot.filter(({ type }) => type === "file").map(({ path }) => path));
  const violations = [];
  const films = [];
  const captionsByFilm = new Map();
  for (const relativePath of filePaths) {
    const lower = relativePath.toLowerCase();
    if ((lower.endsWith(".html") || lower.endsWith(".css")) && !SKIPPED_UI_SMELL_PATH.test(relativePath)) {
      const source = await fsApi.readFile(resolveContainedPath(root, relativePath, "public UI file"), "utf8");
      violations.push(...findUiSmells(relativePath, source));
      if (!lower.endsWith(".html")) continue;
      for (const [film, captions] of findCaptionPairs(relativePath, source)) {
        if (!filePaths.has(captions)) violations.push(`${relativePath}: captions ${captions} are not published`);
        captionsByFilm.set(film, (captionsByFilm.get(film) ?? new Set()).add(captions));
      }
    } else if (lower.endsWith(".mp4")) films.push(relativePath);
  }
  for (const film of films) {
    const bytes = await fsApi.readFile(resolveContainedPath(root, film, "public MP4 file"));
    const cues = [];
    for (const captions of captionsByFilm.get(film) ?? [`${film.slice(0, -4)}.vtt`]) {
      if (filePaths.has(captions)) cues.push(await fsApi.readFile(resolveContainedPath(root, captions, "public VTT file"), "utf8"));
    }
    violations.push(...validateShippedMp4(film, bytes, cues.length > 0 ? cues.join("\n") : null));
  }
  if (violations.length > 0) {
    throw new Error(`Publication quality gate failed:\n${violations.map((item) => `  - ${item}`).join("\n")}`);
  }
}

export function isMainModule(argvPath = process.argv[1]) {
  if (!argvPath) return false;
  return pathToFileURL(resolve(argvPath)).href === pathToFileURL(modulePath).href;
}

export async function runBuildSiteCli({
  build = buildSite,
  logger = console,
  processApi = process
} = {}) {
  try {
    await build();
    return 0;
  } catch (error) {
    processApi.exitCode = 1;
    try {
      logger?.error?.(error);
    } catch {
      // A broken diagnostic sink must not hide the failing process status.
    }
    return 1;
  }
}

if (isMainModule()) {
  await runBuildSiteCli();
}
