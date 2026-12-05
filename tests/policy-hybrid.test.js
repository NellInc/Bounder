import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  ENVELOPE_VERSION,
  ENVELOPE_VERSION_V2,
  HYBRID_ALGORITHM,
  HYBRID_GOLDEN_VERSION,
  TRUSTED_FLEET_HYBRID_KEY,
  verifyEnvelope,
  verifyHybridSignature
} from "../runtime/policy/contracts.js";
import { ml_dsa65 } from "../vendor/noble/post-quantum/ml-dsa.js";

// Shared creed-hybrid-sig-v1 vectors (byte copy of the cross-language set that the Rust
// fleet-server and Go Guardian suites also pass) and an envelope signed by the Rust
// fleet-server hybrid signer over the recorded golden v1 policy payload.
const root = new URL("../", import.meta.url);
const readJSON = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
const vectors = await readJSON("tests/fixtures/hybrid_sig_vectors.json");
const fleetFixture = await readJSON("tests/fixtures/creedspace-bounder-hybrid-golden-v2.json");
const goldenV1 = await readJSON("data/creedspace-bounder-golden-v1.json");
const hex = (value) => Uint8Array.from(Buffer.from(value, "hex"));
const trustedFixtureKey = Object.freeze({ id: fleetFixture.envelope.public_key_id, base64: fleetFixture.public_key });
const clone = (value) => structuredClone(value);

test("the shared hybrid vectors declare the creed-hybrid-sig-v1 parameters", () => {
  assert.equal(vectors.format, "creed-hybrid-sig-v1");
  assert.equal(vectors.alg_id, HYBRID_ALGORITHM);
  assert.equal(vectors.mldsa_context, "");
  assert.equal(vectors.pk_len, 1984);
  assert.equal(vectors.sig_len, 3373);
  assert.ok(vectors.vectors.length > 0 && vectors.negative.length > 0);
});

test("positive hybrid vectors verify and seed keygen reproduces their ML-DSA keys", async () => {
  for (const [index, vector] of vectors.vectors.entries()) {
    const publicKey = hex(vector.public_key_hex);
    const valid = await verifyHybridSignature(publicKey, hex(vector.signature_hex), hex(vector.message_hex), { mldsa65: ml_dsa65 });
    assert.equal(valid, vector.valid, `vector ${index}`);
    assert.deepEqual(ml_dsa65.keygen(hex(vector.mldsa65_seed_hex)).publicKey, publicKey.subarray(32), `vector ${index} keygen`);
  }
});

test("negative hybrid vectors fail through the default lazily loaded verifier", async () => {
  for (const negative of vectors.negative) {
    assert.equal(negative.valid, false);
    assert.equal(await verifyHybridSignature(hex(negative.public_key_hex), hex(negative.signature_hex), hex(negative.message_hex)), false, negative.case);
  }
});

test("a hybrid signature needs both halves and exact lengths", async () => {
  const vector = vectors.vectors[0];
  const publicKey = hex(vector.public_key_hex);
  const signature = hex(vector.signature_hex);
  const message = hex(vector.message_hex);
  assert.equal(await verifyHybridSignature(publicKey, signature.subarray(0, 64), message), false);
  assert.equal(await verifyHybridSignature(publicKey.subarray(0, 32), signature, message), false);
  const rejectingMLDSA = { verify: () => false };
  assert.equal(await verifyHybridSignature(publicKey, signature, message, { mldsa65: rejectingMLDSA }), false);
  const throwingMLDSA = { verify: () => { throw new Error("malformed"); } };
  assert.equal(await verifyHybridSignature(publicKey, signature, message, { mldsa65: throwingMLDSA }), false);
  const acceptingMLDSA = { verify: () => true };
  const brokenClassical = Uint8Array.from(signature);
  brokenClassical[0] ^= 1;
  assert.equal(await verifyHybridSignature(publicKey, brokenClassical, message, { mldsa65: acceptingMLDSA }), false);
  await assert.rejects(verifyHybridSignature(publicKey, signature, message, { cryptoImpl: {} }), /cannot verify Ed25519/);
});

test("the fleet-server hybrid envelope verifies only under a pinned hybrid key", async () => {
  assert.equal(fleetFixture.version, HYBRID_GOLDEN_VERSION);
  assert.equal(fleetFixture.producer, "fleet-server");
  assert.equal(fleetFixture.envelope.envelope_version, ENVELOPE_VERSION_V2);
  assert.equal(fleetFixture.envelope.algorithm, HYBRID_ALGORITHM);
  assert.equal(fleetFixture.envelope.payload, goldenV1.envelope.payload, "the fixture signs the recorded golden policy bytes");

  const verified = await verifyEnvelope(fleetFixture, { trustedHybridKey: trustedFixtureKey });
  assert.equal(verified.policy.subject, "bounder-alpha");
  assert.equal(verified.policy.sequence, 42);
  assert.equal(verified.envelope.envelope_version, ENVELOPE_VERSION_V2);

  // The public site pins no hybrid key yet, so the default refuses every hybrid envelope.
  assert.equal(TRUSTED_FLEET_HYBRID_KEY, null);
  await assert.rejects(verifyEnvelope(fleetFixture), (error) => /untrusted Fleet signing key ID/.test(error.message) && error.verificationStage === "envelope");
});

test("hybrid envelopes reject tampering, substitution and algorithm confusion", async () => {
  const options = { trustedHybridKey: trustedFixtureKey };
  const tampered = clone(fleetFixture);
  const signature = Buffer.from(tampered.envelope.signature, "base64");
  signature[signature.length - 1] ^= 1;
  tampered.envelope.signature = signature.toString("base64");
  await assert.rejects(verifyEnvelope(tampered, options), (error) => /signature verification failed/.test(error.message) && error.verificationStage === "signature");

  const otherKey = Buffer.from(fleetFixture.public_key, "base64");
  otherKey[40] ^= 1;
  await assert.rejects(verifyEnvelope(fleetFixture, { trustedHybridKey: { ...trustedFixtureKey, base64: otherKey.toString("base64") } }), /untrusted Fleet public key/);
  await assert.rejects(verifyEnvelope(fleetFixture, { trustedHybridKey: { ...trustedFixtureKey, id: "other" } }), /untrusted Fleet signing key ID/);

  const v1Envelope = clone(fleetFixture);
  v1Envelope.envelope.envelope_version = ENVELOPE_VERSION;
  await assert.rejects(verifyEnvelope(v1Envelope, options), /unsupported signed envelope/);
  const ed25519Algorithm = clone(fleetFixture);
  ed25519Algorithm.envelope.algorithm = "Ed25519";
  await assert.rejects(verifyEnvelope(ed25519Algorithm, options), /unsupported signed envelope/);

  const classicalOnly = clone(fleetFixture);
  classicalOnly.envelope.signature = Buffer.from(fleetFixture.envelope.signature, "base64").subarray(0, 64).toString("base64");
  await assert.rejects(verifyEnvelope(classicalOnly, options), /dimensions are invalid/);

  const extraField = { ...clone(fleetFixture), extra: true };
  await assert.rejects(verifyEnvelope(extraField, options), /missing or unsupported fields/);

  // A hybrid envelope smuggled into a v1 vector is refused by the unchanged Ed25519 path.
  const smuggled = { version: goldenV1.version, public_key: goldenV1.public_key, envelope: clone(fleetFixture.envelope) };
  await assert.rejects(verifyEnvelope(smuggled, options), /unsupported signed envelope/);

  await assert.rejects(
    verifyEnvelope(fleetFixture, { ...options, mldsa65: { verify: () => false } }),
    /Ed25519\+ML-DSA-65 signature verification failed/
  );
});

test("the recorded Ed25519 golden vector still verifies unchanged", async () => {
  const verified = await verifyEnvelope(goldenV1);
  assert.equal(verified.envelope.envelope_version, ENVELOPE_VERSION);
  assert.equal(verified.envelope.algorithm, "Ed25519");
  assert.equal(verified.policy.sequence, 42);
});

// The vendored verifier is the lockfile-pinned npm release with only its bare @noble
// specifiers made relative and its source-map comments dropped.
test("vendored noble modules match the lockfile-pinned packages byte for byte after relinking", async () => {
  const vendorRoot = fileURLToPath(new URL("vendor/noble/", root));
  const modulesRoot = fileURLToPath(new URL("node_modules/@noble/", root));
  const files = (await readdir(vendorRoot, { recursive: true })).filter((path) => path.endsWith(".js")).sort();
  assert.ok(files.includes(join("post-quantum", "ml-dsa.js")));
  const specifier = /((?:import|export)\s[\s\S]*?\bfrom\s*)(["'])([^"']+)\2/g;
  for (const file of files) {
    const key = file.split("\\").join("/");
    const upstream = await readFile(join(modulesRoot, key), "utf8");
    const relinked = upstream
      .replace(specifier, (_, head, quote, spec) => {
        const target = spec.startsWith("@noble/") ? spec.slice("@noble/".length) : posix.join(posix.dirname(key), spec);
        let path = posix.relative(posix.dirname(key), target);
        if (!path.startsWith(".")) path = `./${path}`;
        return `${head}${quote}${path}${quote}`;
      })
      .replace(/\n\/\/# sourceMappingURL=.*\n?$/u, "\n");
    assert.equal(await readFile(join(vendorRoot, key), "utf8"), relinked, key);
    assert.doesNotMatch(relinked, /from\s*["']@noble\//u, key);
  }
  const versions = [];
  for (const name of ["post-quantum", "hashes", "curves"]) {
    const manifest = JSON.parse(await readFile(join(modulesRoot, name, "package.json"), "utf8"));
    versions.push(`${manifest.name}@${manifest.version}`);
    assert.equal(await readFile(join(vendorRoot, name, "LICENSE"), "utf8"), await readFile(join(modulesRoot, name, "LICENSE"), "utf8"));
  }
  assert.equal(await readFile(join(vendorRoot, "VERSION"), "utf8"), `${versions.join("\n")}\n`);
  const lock = await readJSON("package-lock.json");
  assert.equal(lock.packages["node_modules/@noble/post-quantum"].version, "0.7.1");
});
