# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository. Tool-efficiency rules (Bash batching, Glob/Grep/Read, Do It Now) live in `~/.claude/CLAUDE.md` — not duplicated here.

---

---

---

## Commands

- `docu` - Document decisions
- `docu full` - Dump this entire conversation to an .md. No synthesis, just dump.

---

## Project Overview

This repository owns the public Bounder website, browser verification laboratory,
recorded evidence copies, publication build, and GitHub Pages release. It does not
contain the canonical Go decision engine. Bounder remains simulation-only.

The complete system model lives in `_wiki/systems/system-architecture.md`.
Evidence identity and proof limits live in `_wiki/seams/evidence-provenance.md`.
Task routing and verification selection live in `_wiki/flows/agent-operating-loop.md`.
Guardian heartbeat and Fleet observability semantics live in
`_wiki/systems/runtime-observability.md`.

**Working if:** a fresh agent reads this file, follows one wiki link, and can name the
authority owner, touched surfaces, and required proof before editing.

## Repository Boundary

1. Root HTML, CSS and JavaScript plus `.well-known/`, `assets/`, `data/`, `guides/`,
   `images/`, `release/`, `runtime/`, `schemas/`, `simulator/`, `ui/`, and `vendor/`
   are the canonical site source. `canonicalPublicPaths` in `scripts/build-site.mjs` is the
   authority, and any divergence from it is a bug in this list.
2. `docs/` is a preserved Squarespace-era snapshot. Do not update it or copy new work
   into it.
3. `_site/` is a generated, ignored, byte-checked publication artifact. Never edit it.
4. `_wiki/` is the agent knowledge graph. Factual claims require `file:line`
   provenance and every page change updates `_wiki/index.md` and `_wiki/log.md`.
5. `_contprompts/` contains executable cross-session plans. Design there before a
   multi-phase change and keep execution deviations in the plan.

## Authority Vocabulary

- **Policy authority:** a current signed device-bound policy.
- **Decision authority:** the local Guardian evaluation of policy, request, state, and
  evidence.
- **Adapter authority:** the device-specific safe response to a bounded decision.
- **Evidence:** receipts, audits, checkpoints, resilience events, and continuity proof.
- **Presentation:** browser verification and visualization of evidence.
- **Publication proof:** exact source, build, manifest, deployment, and live-byte state.

Never let evidence or presentation become actuator authority. Keep source proof,
producer derivation, browser proof, publication proof, live observation, physical
safety, and human or regulatory review as separate claims.

## Development

The source is static HTML, CSS, and JavaScript. Node provides the contract suites,
coverage gate, deterministic design lint, allowlisted build, browser acceptance, and
release sealing.

```bash
npm test                 # fast first-party unit suite
npm run test:coverage    # aggregate unit gate with per-file floors
npm run build            # assemble and byte-check _site
npm run test:browser     # build, serve isolated _site, run Chromium acceptance
npm run quality          # aggregate local quality gate
npm run inspect          # read-only repository and system orientation
npm run check:changed    # derive the least expensive sufficient proof plan
npm run verify:changed   # execute the derived proof plan and write a receipt
npm run verify:producer  # regenerate from an explicit clean producer checkout
npm run test:observability
npm run benchmark:observability
npm run docs:check
npm run verify           # canonical phases plus machine receipt
```

Heartbeats and Fleet state are observational evidence. They never grant, broaden, or
revoke local authority. Deployed performance remains unverified until the confirmed
Guardian producer and Fleet backend implement and measure the reference contracts.

**Working if:** heartbeat loss changes Fleet classification while local decisions
continue to follow only verified policy, evidence, checkpoint, and lease rules.

For a simple visual preview, run `node scripts/serve-site.mjs --root . --port 8000`
(or `python3 -m http.server 8000`) and open
`http://127.0.0.1:8000/`. Release claims use the built `_site` route through
Playwright, not the raw source preview.

All canonical and Open Graph URLs use `https://www.bounder.io/`. `CNAME` contains
`www.bounder.io`.

## Release Discipline

The manifest pins the core public evidence, contracts, guidance, and simulator source.
Every public file still belongs to the release artifact. Editing `README.md`,
`SECURITY.md`, `CHANGELOG.md`, `VERSION`, `guides/INTEGRATION.md`, the runtime,
evidence, schemas, or root presentation requires release-aware validation.

Use two commits:

1. Finalize every source byte, including `CHANGELOG.md` and `VERSION`. The new entry
   stays `(source candidate, unsealed)`; relabel the previous entry with the manifest
   that sealed it, or record that it was published without one. Renew the `Expires`
   field of `.well-known/security.txt` to under a year after the new entry's date.
2. Run the complete local gates and create source commit A.
3. Verify producer derivation against the clean private producer checkout.
4. Run `npm run verify` against clean source commit A.
5. Generate manifest v2 with commit A, the producer receipt, and verification receipt.
6. Create manifest commit B. Never amend source commit A after generation.
7. Check the staged tree and recent history for files larger than 50 MB.
8. Tag, push, deploy, or alter external state only with explicit publication authority.
9. Verify deployed bytes and live behavior separately from local proof.

Keep every historical manifest byte-immutable.

### Provenance boundary

Historical manifest v1 records retain their original `canonical_interlock` semantics
and remain byte-immutable. Manifest v2 names the private
`NellInc/Bounder-from-org` decision producer and the public `NellInc/Bounder`
publisher separately, with exact commits and generator inventories. Public independent
regeneration still requires producer access or a future public mirror or reviewable
source bundle.

**Working if:** a new release cannot describe a website commit as decision-engine
provenance, a producer mismatch fails before sealing, and historical manifests remain
untouched.

## Frontend Design System

Root pages use the tokens in `styles.css`: `--font-sans`, `--font-display`,
`--font-mono`, the shared color variables, spacing variables, and motion variables.
Run `node_modules/.bin/impeccable detect .` after frontend work and triage every finding.
Impeccable is a lockfile-pinned devDependency, so the command needs no network fetch.

## External Dependencies

- Canonical images are local under `images/`.
- Three.js is pinned and self-hosted under `vendor/three/`.
- Formspree handles contact delivery.
- The live continuity feed is optional evidence. Its failure must preserve the recorded
  local fallback.

---

## Wiki Knowledge Base

Compiled knowledge at `_wiki/`. Schema: `~/.claude/wiki/SCHEMA.md`. Shared concepts: `~/.claude/wiki/concepts/`. Maintain via `/wiki` (catchup + health check) or `/wiki bootstrap` (new repo). Provenance rule: every claim cites source.

---

## Browser test defaults

Browser specs import `test` from `tests/browser-fixtures.ts`. It derives sandboxed stable Chrome from the resolved Chromium engine and preserves Firefox and WebKit. Use the normal project test commands; security flags belong in the shared fixture.

Working if default and `--browser=all` runs resolve Chrome with sandboxing only for Chromium, and maintained browser specs do not import the unconfigured base test directly.
