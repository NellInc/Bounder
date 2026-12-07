# Evidence and Provenance Seam

<!-- wiki:type = seam -->
<!-- wiki:scope = bounder -->
<!-- wiki:created = 2026-08-31 -->
<!-- wiki:updated = 2026-12-07 -->
<!-- wiki:status = active -->

## Summary

The evidence seam connects governance, the Go decision producer, the browser verifier, the static publication pipeline, and live continuity reporting. Its purpose is to preserve artifact identity and proof meaning across every handoff. Historical manifest v1 records retain their original publisher-oriented `canonical_interlock` semantics. Manifest v2 and the producer-derivation receipt identify the private decision producer and public publisher separately. (`README.md:182-195 "Release manifest v2"`; `scripts/verify-producer-derivation.mjs:104-140`; `scripts/generate-release-manifest-v2.mjs:179-261 "buildManifestV2"`)

## Artifact Lineage

```text
governance sources
      |
      v
signed policy envelope
      |
      v
decision producer revision + generator inputs
      |
      v
receipt / Fleet evidence / contract outputs
      |
      v
website copy + browser validators
      |
      v
allowlisted publication artifact
      |
      v
deployed bytes + time-bounded live observations
```

The website’s published fixtures include deterministic receipts, Fleet evidence, a signed policy vector, a signed round-trip record, the mirrored manipulator preview, and schemas. (`README.md:41-47 "creedspace-bounder-roundtrip-v1.json"`; `README.md:49 "Mirrored preview of the manipulator profile contract"`) The browser verifies strict structures, bounded transports, selected signatures, relationships, and freshness according to the surface being inspected. (`guides/INTEGRATION.md:74-84 "Inspection is entirely local"`; `SECURITY.md:47-54 "cannot authenticate those signatures"`)

## Proof Lattice

Each row is a separate claim class. Evidence may move upward only through the named gate.

| Claim class | Minimum proof | Stronger proof | Does not establish |
|---|---|---|---|
| Source syntax and contract behavior | Focused unit tests | Complete per-file coverage gate | Browser integration or deployment |
| Browser behavior | Built `_site` plus Playwright acceptance | Rendered manual review of nondeterministic qualities | Producer derivation or physical safety |
| Public inventory integrity | Allowlist inspection and byte-equivalent build | Release manifest bound to publisher commit | Decision-engine provenance |
| Producer derivation | Clean producer revision, deterministic generator, exact input and output hashes | Independent clean-checkout regeneration | Deployment or live health |
| Cross-repository compatibility | Exact copies or an explicit compatibility profile plus shared corpus | Bidirectional contract suite at both revisions | Physical response correctness |
| Deployment parity | Live bytes match the sealed publication artifact | Repeated checks from independent networks | Current continuity health |
| Live continuity | Trusted origin, exact signature, identity, replay, health, and freshness checks | Independently monitored lease history | Hardware connection or certification |
| Physical safety | Device hazard analysis, safe-state design, hardware-in-the-loop tests, operational controls | Independent review and applicable certification | Established by any website gate |
| Human, legal, rights, or regulatory assurance | Named competent authority and review record | Current independent approval | Established by software tests |

The repository already separates software evidence from physical certification in its security boundary. (`SECURITY.md:43-45 "Passing software tests does not establish any of those properties."`; `SECURITY.md:56-58 "Do not connect this reference site or its simulator to live hardware."`) The target lattice extends that separation to producer, publisher, deployment, and live-operation claims.

## Identity Tuple

Every derived evidence set should carry this tuple:

```text
artifact identity
  contract:       stable name and version
  producer:       repository, revision, clean-tree status, generator
  inputs:         ordered path and SHA-256 inventory
  output:         path, bytes, SHA-256
  publisher:      repository and source revision
  build:          command, toolchain, public inventory digest
  observation:    origin, retrieval time, verification time, expiry
```

Fields that do not apply remain absent by schema, rather than receiving placeholder values. Every revision is immutable. Every digest identifies exact bytes.

## Contract Ownership

The private decision producer owns the semantic receipt, policy, checkpoint, resilience, and observability contracts because it creates the authoritative decisions. The website publishes byte-identical copies of the thirteen shared contracts; the manipulator preview below is the one published schema that is not yet byte-identical to its producer copy. Browser-only restrictions belong in separately named profiles or validators.

Recommended rules:

1. One `$id` plus version has one canonical byte representation.
2. A stricter browser fixture profile receives a distinct name and `$id`.
3. Exact copies use byte equality.
4. Compatible projections use a shared golden corpus and explicit transformation.
5. Any incompatible change requires a contract version change.
6. Evidence generation and publication both fail when ownership or compatibility is ambiguous.

### Mirrored manipulator preview

One contract family is published without producer derivation. The manipulator profile schema, its example profile and a signed golden vector are copied from the private producer, which does not yet list them in its evidence statement, so no derivation run covers their bytes. The schema's `$id` was moved under `https://www.bounder.io/schemas/` in this repository ahead of the producer, so that one schema is not yet byte-identical to its source, which breaks recommended rule 3 until the producer adopts the same bytes. Two compensating controls hold meanwhile: new release manifests record each of the three files as a recorded observation with an explicit limitation, and a unit test pins all three SHA-256 digests, so a re-keyed or re-signed vector cannot pass by carrying its own public key. The golden vector declares `creedspace-bounder-manipulator-golden/v1`, which the browser's policy verifier rejects, and no schema is published for its signed `creedspace-bounder-manipulator-policy/v1` payload. The family is not registered as a descriptor artifact: every artifact entry describes a producer-derived output, and registration follows producer adoption. (`scripts/generate-release-manifest-v2.mjs:46-52 "no producer derivation covers these bytes"`; `tests/receipt-bundle.test.js:107-112 "mirrored manipulator contract bytes match the pinned mirror"`; `runtime/policy/contracts.js:155 "unsupported vector version"`; `guides/INTEGRATION.md:50-72 "Manipulator profile preview"`)

The website has closed schemas and independent semantic validators. The producer exporter copies the canonical contracts and regenerates the three derived website artifacts from a clean immutable producer commit; the website verifier checks every declared hash and byte. (`schemas/bounder.receipt.v1.schema.json:1-20`; `runtime/simulator/contracts-core.js:464-559`; `scripts/verify-producer-derivation.mjs:104-140`)

### Hybrid post-quantum policy envelope

The browser policy verifier also accepts a `creedspace-bounder-hybrid-golden/v2` vector whose `creedspace-bounder-envelope/v2` envelope carries the creed-hybrid-sig-v1 `Ed25519+ML-DSA-65` signature, and only when both the Web Crypto Ed25519 half and the vendored ML-DSA-65 half verify under a pinned hybrid Fleet key. No such key is pinned, so the public site still refuses every hybrid envelope; the unit suite supplies the key of a fleet-server-signed fixture explicitly. The ML-DSA code is the lockfile-pinned `@noble/post-quantum` release, relinked under `vendor/noble/` and loaded only on the hybrid path. No v2 envelope schema is mirrored under `schemas/` until the producer publishes one through derivation. (`runtime/policy/contracts.js:146 "HYBRID_GOLDEN_VERSION"`; `runtime/policy/contracts.js:215 "TRUSTED_FLEET_HYBRID_KEY = null"`; `runtime/policy/contracts.js:222 "loadMLDSA65"`; `runtime/policy/contracts.js:225 "verifyHybridSignature"`; `tests/policy-hybrid.test.js:73 "verifies only under a pinned hybrid key"`; `tests/policy-hybrid.test.js:136 "vendored noble modules match"`)

## Release Provenance v2

Manifest v2 replaces the overloaded field for new releases with explicit records:

```json
{
  "publisher_source": {
    "repository": "...",
    "commit": "..."
  },
  "evidence_producers": [
    {
      "role": "decision_producer",
      "repository": "...",
      "commit": "...",
      "generator": "scripts/export-website-artifacts.py@1",
      "outputs": ["..."]
    }
  ],
  "files": ["..."]
}
```

The `role` string is load-bearing rather than illustrative: `scripts/lib/release-producer.mjs` resolves the producer by exactly `decision_producer`, so a manifest that names the role anything else is rejected by the drift workflow. (`scripts/lib/release-producer.mjs:10 "PRODUCER_ROLE"`)

The schema uses exact keys, bounded arrays and strings, safe paths, canonical timestamps, full commit identifiers, and lowercase SHA-256 digests. It separately records deployment and live observation as unverified in a local candidate. (`schemas/bounder-release-manifest-v2.schema.json:1-117`; `scripts/generate-release-manifest-v2.mjs:248-250 "live_observation"`)

Historical manifests remain byte-immutable and retain their original semantics. The new format starts at a new manifest version.

`public_inventory_sha256` is the SHA-256 of `JSON.stringify(files)` plus a newline, taken over the `files` array exactly as the manifest records it; a verifier hashes the recorded array and never re-sorts it. Manifests v1.1.0 to v1.2.2 recorded `files` in ICU `en` collation. From v1.2.4, the first manifest generated after that change, `files` is in UTF-16 code-unit order, which any language can reproduce from a tree. (`scripts/generate-release-manifest-v2.mjs:40-45 "public_inventory_sha256 is sha256"`)

### Release status

Every version from 1.0.0 to 1.2.2, plus 1.2.4 and 1.2.6 through 1.2.11, has a sealed manifest in `release/`. Versions 1.2.3 and 1.2.5 were published without sealed manifests; their changes were carried into 1.2.4 and 1.2.6 respectively. Git tags stop at v1.1.1. The changelog names the prior sealing manifest, and a unit test refuses a changelog that calls a sealed release unsealed, except the current `VERSION`, whose commit-A heading must stand at its own seal commit B. (`CHANGELOG.md:3 "(source candidate, unsealed)"`; `CHANGELOG.md:22-24 "bounder-reference-v1.2.11.manifest.json"`; `tests/release-manifest.test.js:1029-1074 "the changelog never calls a sealed release unsealed"`)

## Cross-Repository Verification

The derivation gate performs this sequence:

1. Resolve an explicit producer checkout and require the expected repository identity, clean tree, and full commit.
2. Run the declared deterministic exporter outside the producer checkout.
3. Regenerate the receipt bundle, golden envelope, round-trip record, and producer Fleet fixture.
4. Compare every output byte and canonical contract byte with the website copy.
5. Run producer tests and website contract tests.
6. Emit a compact machine-readable result containing checked identities, hashes, commands, and exit status.

Pull requests run public contract tests in the local-check job and explicitly report that producer derivation is unverified. A separate runner performs private derivation only for main, after the local checks pass. It resolves the producer commit from the newest sealed manifest through `scripts/lib/release-producer.mjs`, which requires a manifest v2 record and a full forty-character `decision_producer` commit. (`.github/workflows/receipt-drift.yml:54-67 "Producer derivation is unverified on pull requests"`; `.github/workflows/receipt-drift.yml:95-102 "release-producer.mjs"`; `scripts/lib/release-producer.mjs:33-52 "resolveProducerCommit"`)

The private read token belongs only to the `producer-verification` environment, whose remote branch policy must permit the branch `main` and no tags or pull-request refs. The workflow condition is a second check; it cannot replace the remote environment restriction because a pull request can edit workflow conditions. The token is passed only to checkout, with credential persistence disabled. Full producer history supplies the default-branch ancestry proof. Generator output remains in runner-local scratch rather than public logs or uploaded artifacts, including when verification fails. A missing credential raises a warning and job-summary note. (`.github/workflows/receipt-drift.yml:67-74 "environment: producer-verification"`; `.github/workflows/receipt-drift.yml:103-125 "Generator output is withheld from public Actions logs."`; `.github/workflows/receipt-drift.yml:128-133 "Producer derivation is unverified in this run"`)

Working if: pull-request jobs cannot obtain the producer environment secret or private checkout, main derivation names the sealed producer revision, and an unavailable or failing derivation is explicitly identified.

## Evidence Accretion

New work should improve future agent understanding through durable structures:

1. Put enduring behavior in a named invariant test.
2. Put surprising architectural reasons in a short decision record.
3. Put artifact lineage in machine-readable provenance.
4. Generate current status from source and test results.
5. Keep transient task narration out of canonical documents.
6. Preserve explicit residual risks and the exact gate that would close each one.

This makes the system accretive: each verified change adds a reusable fact, proof route, or machine-readable edge instead of adding prose that a future agent must rediscover or distrust.

## Working If

This seam is working when a receipt displayed in the browser can be traced mechanically to exact producer inputs and code, exact publisher source and build output, and an explicitly bounded live observation, with no claim silently crossing from one proof class into another.

## Provenance

- Sources consulted: `README.md`, `guides/INTEGRATION.md`, `SECURITY.md`, `schemas/bounder.receipt.v1.schema.json`, `simulator-contracts.js`, `scripts/generate-release-manifest.js`, `scripts/generate-release-manifest-v2.mjs`, `scripts/verify-producer-derivation.mjs`, `scripts/lib/release-producer.mjs`, `.github/workflows/receipt-drift.yml`
- Also consulted: `CHANGELOG.md`, `release/`, `tests/receipt-bundle.test.js`, `tests/release-manifest.test.js`, `runtime/policy/contracts.js`
- Last verified against sources: 2026-09-26

## See Also

- [[bounder:systems/system-architecture]]
- [[bounder:flows/agent-operating-loop]]
- [[bounder:systems/site-architecture]]
