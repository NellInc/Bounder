# Bounder Wiki Log

## [2026-05-23] bootstrap | Initial wiki creation
Pages created: systems/site-architecture, domain/geofencing-product, index, log
Sources ingested: CLAUDE.md, directory listing

## [2026-08-31] synthesis | Agent control plane and system architecture
Created: systems/system-architecture, seams/evidence-provenance, flows/agent-operating-loop
Updated: systems/site-architecture, domain/physical-interlock, index
Renamed: domain/geofencing-product to domain/physical-interlock
Sources ingested: public runtime, schemas, tests, build and release tooling, CI workflows, release manifests, integration and security guidance
Finding: current release provenance conflates website publisher source with independent Go decision-producer provenance

## [2026-08-31] implementation | Executable control plane and observability reference
Created: system descriptor and schema, agent inspection and changed-path planning, documentation and verification commands, Guardian heartbeat and Fleet snapshot/event schemas, strict telemetry envelope, reference state model, virtual-time fault corpus, and observability benchmark
Updated: systems/system-architecture, flows/agent-operating-loop, systems/runtime-observability, index, CLAUDE routing
Boundary: external Guardian producer and Fleet backend remain unchanged and deployed performance remains unverified
Hold: four new public observability schemas enter the allowlisted build but remain unpinned by release v1.0.4 pending provenance v2

## [2026-09-01] implementation | Producer derivation and generated task routes
Created: clean producer export and website cross-repository verifier, byte-identical canonical contracts, browser ownership seams, generated task routes, generated CI impact data, and changed-path verification
Updated: system descriptor, build allowlist, repository inspection, public topology guidance, and verification routes
Boundary: the producer repository remains private; public source reproducibility therefore requires repository access or a future public mirror or reviewable source bundle
Hold: no tag, push, deployment, or live-state mutation occurs without explicit publication authority

## [2026-09-03] correction | Documentation repair after the agent-ergonomic code pass
Updated: systems/system-architecture, systems/site-architecture, systems/runtime-observability, flows/agent-operating-loop, seams/evidence-provenance, domain/physical-interlock, index
Also updated: README.md, CLAUDE.md, SECURITY.md, guides/INTEGRATION.md
Repointed drifted `file:line` citations across every hand-written page and converted the touched ones to the anchored `path:N-M "fragment"` form that `npm run docs:check` enforces
Corrected: operating loop now names `npm run release:manifest:v2` as the sanctioned generator; the provenance-gap section describes verification against an explicit producer checkout rather than regeneration from `../Bounder-Drone`; README states the GitHub Actions Pages source instead of branch-and-folder; CLAUDE.md rule 1 enumerates the full published set and names `canonicalPublicPaths` as its authority; the producer checkout path is a placeholder in README and the integration guide; the design-lint command is the lockfile-pinned `node_modules/.bin/impeccable`
Recorded: publication lock owner pid, stale-lock reclaim, orphaned scratch sweep and `.failed-*` preservation, signal release; per-page meta Content-Security-Policy with hash-allowed inline scripts; receipt-drift producer commit resolved from the newest sealed manifest with a step-scoped private token; observability event, telemetry-parser, checkpoint-zero, and schema tightening changes; UI seam mounting of the policy panel; `design/brand-source/` outside the publication allowlist
Re-verified after concurrent tooling work: descriptor and publication-lock citations repointed, and the lock description rewritten for the atomic stale-lock rename, mkdir-time ownership, and promotion-deferred signal handling
Hold released: the four observability schemas are pinned by manifest v2 from v1.1.0 onward; `npm run inspect` reports unpinned schemas against the current `VERSION`, so a release cycle before its manifest is sealed reports them unpinned by design
Boundary: README.md, SECURITY.md, CHANGELOG.md, VERSION, and guides/INTEGRATION.md are release-pinned; these edits require release-aware validation and a regenerated manifest before sealing

## [2026-09-07] reconciliation | Browser workbench and named policy seams
Updated: systems/site-architecture, systems/system-architecture, systems/runtime-observability, domain/physical-interlock, flows/agent-operating-loop, seams/evidence-provenance, index, generated/task-routes
Rebased source citations to the current guide, page, controller, and named policy implementations. Replaced obsolete monolithic policy implementation references with validation, evaluator, round-trip, and presentation-state seams. Recorded extracted scene creation, Fleet rendering, and workbench UI ownership.
Updated the system component inventories and impact routing for the new source modules, then regenerated task routes and CI impact rules.
Boundary: these are local source-candidate documentation changes. Producer derivation, sealed release identity, deployed bytes, and physical authority remain separate proof gates. Historical manifests remain unchanged.

## [2026-09-07] reconciliation | Contact confirmation and demand rendering
Updated: systems/site-architecture, systems/system-architecture, index, generated/task-routes and CI impact rules
Recorded: contact progressive enhancement, explicit native hosted submission, preserved input on unconfirmed response, query-independent confirmation, and separate live-delivery proof; simulator demand-driven frames and evidence-settled fault initialization.
Routed ui/contact-form.js through the existing public-copy validation lane and rebased moved controller citations. No production code, tests, or deployment changed by this documentation pass.

## [2026-09-07] reconciliation | Browser capture overhead
Updated: systems/site-architecture and index
Recorded: automatic trace filmstrips disabled while DOM/source traces and explicit QA captures remain. Assertions and application limits are unchanged.

## [2026-09-07] reconciliation | Restored hero release readiness
Updated: systems/site-architecture, systems/system-architecture and index
Rebased the UI mounting citations after the restored illustrated hero moved the simulator script entry points. No authority or contract semantics changed.

## [2026-09-07] reconciliation | Concise testbed presentation
Updated: systems/site-architecture, systems/system-architecture and index
Rebased simulator mounting citations after removing repetitive presentation disclaimers. Development status is stated once on the homepage; verification and decision behavior are unchanged.

## [2026-09-26] reconciliation | Contact form, icons and legal pages
Updated: systems/site-architecture, domain/physical-interlock and index
Rebased the contact-form and homepage citations after the contact form gained a required-fields note, the submit label moved into its own span, and every page gained ICO and touch-icon links. The contact submission boundary is unchanged: only a provider-confirmed response shows acceptance.

## [2026-09-26] reconciliation | Observability reference hardening
Updated: systems/runtime-observability, systems/system-architecture, systems/site-architecture, domain/physical-interlock and index
Recorded: evidence lag judged at the heartbeat's generation time rather than re-aged at observation; liveness capped by Fleet receive time; same-boot clock regressions as a diagnostic, not a lockout; telemetry keys bound to one Guardian or the Fleet aggregator; guard retirement; snapshot expiry folding policy and lease deadlines; strict and quarantining aggregation; one evaluation per Guardian before public projection; `signed_audits` as a per-cohort count; the stable interval lowered to 40 seconds so one lost report cannot mark a stable Guardian unreachable; and the three distinct continuity freshness bounds.
Rebased observability, policy-contract and integration-guide citations moved by these edits. The telemetry-envelope `public_key_id` pattern is still unanchored in the producer-owned schema and is recorded as a producer change.
Boundary: reference-model and documentation changes only. Heartbeat loss still changes Fleet classification only; local authority rules are unchanged. guides/INTEGRATION.md is release-pinned and needs release-aware validation before sealing.

## [2026-09-26] reconciliation | Homepage typography tokens
Updated: systems/site-architecture
Rebased the font-token citations after the mono stack gained Menlo and the per-platform monospaces, and the display role gained a self-hosted OFL condensed fallback (`assets/fonts/open-sans-condensed-latin.woff2`, licence in `assets/fonts/OFL.txt`). Apple visitors keep Avenir Next and never fetch the fallback.
Boundary: presentation only; no evidence, contract or authority rule changed.

## [2026-09-26] implementation | Tooling, CI and publication hardening
Updated: flows/agent-operating-loop, seams/evidence-provenance, systems/system-architecture and index
Recorded: changed-path plans fail closed (an undescribed path selects the complete gate) and a unit test requires every tracked path to match an impact rule; the dead `release:manifest` v1 entry point is removed; `test:coverage` gates Node modules per file and reports browser-only modules without gating, in a private temporary directory it removes; focused `verify --phase` runs claim nothing and never replace `latest.json`; sealing refuses incomplete verification receipts, producer-commit mismatches and producer-statement hashes that disagree with the inventory; new manifests record `files` in code-unit order and the inventory hash is defined over the array as recorded; the publication walk skips operating-system metadata and rejects other stray dotfiles; browser acceptance serves `_site` through a keep-alive Node server; every checkout drops its persisted credential and the unconfigured producer token is reported as a warning.
Rebased the receipt-drift, descriptor and agent-command citations these edits moved.
Boundary: tooling and CI only. No authority, evidence or deployment trigger changed; deploy gating on sealed manifests remains an owner decision.

## [2026-09-26] implementation | Simulator page shell and accessible evidence view
Updated: systems/site-architecture, systems/system-architecture
The simulator page now leads with its own heading and hands over to the workbench (`#scenario-lab`, the skip-link and tour deep-link target). The accessible evidence view renders the recorded 100-Guardian pilot as well as the receipts; when neither entry module can load, the bootstrap retries the accessible entry once and otherwise resolves every panel to `bootstrap_unavailable` with no command authority and a reload control. Rebased the `simulator.html` and `ui/policy-panel.js` citations these edits moved.
Boundary: presentation only; no evidence, contract or authority rule changed. simulator.html, README.md, SECURITY.md and guides/INTEGRATION.md are release-pinned and need release-aware validation before sealing.

## [2026-09-26] implementation | Simulator scene fidelity, motion and recovery
Updated: systems/site-architecture, systems/system-architecture
The render loop now idles once a flight reaches its recorded decision and never throttles user input; under reduced motion Play jumps to the recorded decision instead of flying the route. Fault replay events re-render the envelope from the recorded timeline, including when scrubbed back. A lost WebGL context pauses fail-closed and recovers when the browser restores it; recorded receipts stay inspectable from the scenario buttons meanwhile. Rebased the `simulator/controller.js` citations these edits moved.
Boundary: presentation only; no evidence, contract or authority rule changed.

## [2026-09-26] reconciliation | Integration of the launch-readiness pass
Updated: domain/physical-interlock, systems/site-architecture
Rebased the homepage boundary citation and the contact-form action citation after the parallel page edits moved them.
Boundary: citation positions only; no claim, authority or evidence rule changed.

## [2026-09-26] reconciliation | Backfill for unlogged 2026-09-11 and 2026-09-20 changes
Recorded after the fact; these changes were made without a log entry or index update.
2026-09-11 (commit 56fdbed, v1.2.3 source): the visitor-facing copy pass moved SECURITY.md lines, and citations in domain/physical-interlock, seams/evidence-provenance, systems/site-architecture and systems/system-architecture were repointed without bumping their `wiki:updated` markers.
2026-09-20 (commit bd8daec, local only): the manipulator profile schema, example and signed golden vector were mirrored from the private producer under `schemas/`; the example and vector have since moved to `data/`, and the schema `$id` now sits under `https://www.bounder.io/schemas/`.
Boundary: no page content changed by those commits beyond citation positions.

## [2026-09-26] reconciliation | Documentation and release-status pass for the 1.2.4 candidate
Updated: seams/evidence-provenance, systems/runtime-observability, systems/site-architecture, flows/agent-operating-loop, domain/physical-interlock, systems/system-architecture and index
Recorded: the mirrored manipulator preview and why it sits outside producer derivation (manifest observation, SHA-256 pin, `$id` ahead of the producer, verifier rejection, no payload schema); the `public_inventory_sha256` definition and the switch to code-unit order from v1.2.4; release status (1.0.0 to 1.2.2 sealed, 1.2.3 deployed without a manifest, 1.2.4 the unsealed candidate, tags stopping at v1.1.1); the changelog relabel convention and its unit test; the staging continuity feed's observed cadence and why the reference model would reject it; the continuity monitor and named failure states; the same-origin recorded fallback; the `npm run system:check` command in place of an argument npm swallows.
Rebased every README, SECURITY and integration-guide citation moved by the manipulator section, the published-surface table and the release-step text, and repointed drifted unanchored citations into the manifest generator, continuity verifier, staging feed, fallback and Playwright configuration, mostly to anchored form. Replaced the stale simulator citation that pointed at hero markup with anchored evidence-section ids.
Boundary: documentation and release labelling only. No authority, evidence or contract byte changed. README.md, SECURITY.md, CHANGELOG.md, VERSION, guides/INTEGRATION.md and the new `.well-known/security.txt` are release-pinned and need release-aware validation before sealing.

## [2026-09-26] update | Receive time required for Fleet-side liveness; every duplicate copy quarantined
Updated: systems/runtime-observability, systems/system-architecture, domain/physical-interlock
Recorded: `classifyGuardianHeartbeat`, both aggregation modes, `projectPublicContinuityFromHeartbeats` and `deriveFleetEvents` now require Fleet's own receive time and refuse to classify without it, so liveness can no longer fall back to a Guardian-declared expiry that a fast clock stretches by up to the five-minute skew; the replay guard exposes `receiveTimes()` for aggregation. Quarantining aggregation now lists the first copy of a duplicated Guardian in `rejected`, ordered by input position. The integration guide states the receive-time requirement.
Repointed every citation into `runtime/observability/guardian-fleet-state.js`, `scripts/benchmark-observability.mjs` and the later part of `guides/INTEGRATION.md` moved by those edits.
Boundary: observational reference model only. Local authority, evidence and contract bytes are unchanged.

## [2026-09-26] update | Producer discovery ref, seal completeness and descriptor ownership
Updated: systems/system-architecture, seams/evidence-provenance, flows/agent-operating-loop, systems/site-architecture, systems/runtime-observability
Recorded: sealed manifests v1.1.2 to v1.2.4 name producer commit `d058ae1` with `discovery_ref` `master`, but the commit is reachable only from the producer branch `codex/agent-ergonomic-system`; the derivation receipt now records the remote-tracking refs that contain the producer commit, and sealing refuses a commit not seen on `origin/master`. The descriptor hold says the same. The descriptor now names an owner for the browser receipt, Fleet and resilience validators (`browser_evidence_verifier`) and for the public pages (`public_pages`).
Repointed citations into `system/bounder-system.v1.json`, the manifest generator, the producer verifier, `scripts/system-inspect.mjs`, `scripts/docs-check.mjs` and the benchmark that these edits moved, and two citations to the non-existent line after the final newline of `tests/release-manifest.test.js`, which docs:check now rejects.
Boundary: provenance tooling and documentation only. No evidence, contract or authority byte changed; historical manifests are untouched.

## [2026-09-26] update | Simulator scene presentation pass: citations repointed
Updated: systems/site-architecture, systems/system-architecture
Repointed anchored citations into `simulator/controller.js`, `simulator-fallback.js` and `simulator.html` that the scene presentation fixes moved (plain stage labels, en-GB receipt glosses in `ui/receipt-copy.js`, overlay-aware framing, banded Fleet formation, touch-scroll restore, starting render quality). No claim changed.
Boundary: presentation only. Recorded receipts, Fleet evidence and schemas are untouched; no evidence or presentation path gained actuator authority.

## [2026-09-26] update | Integration pass: 1.2.5 source candidate, ownership and citations
Updated: seams/evidence-provenance, systems/site-architecture, systems/system-architecture, systems/runtime-observability, flows/agent-operating-loop, domain/physical-interlock
Recorded: 1.2.4 is sealed by `release/bounder-reference-v1.2.4.manifest.json` and 1.2.5 is the current unsealed source candidate. The descriptor now names `runtime/json/strict-json.js` under `continuity_verifier` (its live consumer is `continuity-evidence.js`) and `ui/receipt-copy.js` under `simulator`.
Repointed anchored citations into `index.html`, `continuity-evidence.js`, `ui/policy-panel.js`, `simulator/controller.js`, `simulator-fallback.js`, `CHANGELOG.md` and the descriptor that the second launch-readiness pass moved.
Boundary: documentation, ownership and release-line labelling only. No evidence, contract or authority byte changed; historical manifests are untouched.

## [2026-09-27] update | 1.2.6 documentation follow-up: release steps, live check and release status
Updated: flows/agent-operating-loop, seams/evidence-provenance, systems/site-architecture, systems/system-architecture, index
Recorded: the operating loop's Seal step names the three commit-A steps that gates enforce (renewing `.well-known/security.txt` Expires, adding the previous manifest's digest to `HISTORICAL_MANIFEST_SHA256`, and sealing from a clean producer checkout whose fetched `origin/master` contains its commit), and its Publish step names `npm run check:live` as the read-only served-VERSION check. Release status now says 1.2.5 is deployed without a sealed manifest, so live bytes and the newest manifest (v1.2.4) disagree until it is sealed, and that 1.2.6 is the current source candidate.
Repointed citations into `README.md`, `CHANGELOG.md`, `playwright.config.js` and `scripts/verify.mjs` moved by the README intended-use section, preview note, published-file row and release-step text, the 1.2.6 changelog entry, and the reworded web-server and signal-forwarding comments.
Boundary: documentation only. No evidence, contract or authority byte changed; historical manifests are untouched.

## [2026-09-27] correction | Private producer CI isolation
Updated: seams/evidence-provenance, flows/agent-operating-loop (shifted test citations), index
Sources ingested: .github/workflows/receipt-drift.yml, tests/site-quality.test.js, tests/release-manifest.test.js
Boundary: public PR checks and private main-only derivation use separate runners; environment-secret branch restrictions are remote controls and require independent readback. Generator output is withheld from public logs. Post-deploy VERSION and homepage observation is a smoke check, not full artifact parity.

## [2026-10-01] implementation | Public llms.txt publication metadata
Added: concise public site overview and curated links in `llms.txt:1-16`.
Retention: canonical publication allowlist and regression inventory include llms.txt (`scripts/build-site.mjs:10-21`; `tests/publication.test.js:25-36`).
Routing: llms.txt follows the existing publication impact rule (`system/bounder-system.v1.json:1475-1498`); task routes and CI impact rules regenerated, index updated.
Boundary: source metadata changes confer no device authority. Full release verification, producer derivation, sealing, and live-byte evidence remain separate root-owned gates.

## [2026-10-01] preparation | Bounder llms.txt release
Prepared 1.2.7 source candidate, corrected the prior 1.2.6 seal label, renewed security expiry, and pinned the historical 1.2.6 manifest digest (`CHANGELOG.md:3-13`; `.well-known/security.txt:1-5`; `scripts/generate-release-manifest-v2.mjs:17-30`).
Updated: evidence-provenance, index and local release contprompt. Machine gating and a new immutable manifest are required before local sealing; remote publication remains outside this task.

## [2026-10-03] update | Explainer publication source and citation refresh
Updated: systems/site-architecture, systems/system-architecture, flows/agent-operating-loop, seams/evidence-provenance, index.
Recorded the native homepage film, English captions, full transcript and simulation-only boundary (`_wiki/systems/site-architecture.md:62-64 "Homepage explainer"`). Repointed shifted homepage, manifest-generator, changelog and site-quality test citations.
Release status records the prior 1.2.7 seal and the current 1.2.8 source candidate (`CHANGELOG.md:3-22`). Publication verification, producer derivation, sealing and live observation remain separate gates.

## [2026-11-25] implementation | Comprehensive audit remediation across runtime, simulator, media, CI, and docs
Updated: systems/site-architecture, systems/system-architecture, systems/runtime-observability, flows/agent-operating-loop, seams/evidence-provenance, domain/physical-interlock, index, generated/task-routes.
Fixed: exact BigInt nanosecond conversion in `classifyAuthority`; finite-number and unknown-key guards plus nanosecond timestamp ordering in `guardian-fleet-state.js`; `.mp4`/`.vtt` MIME types, streaming, and HTTP `Range` support in `scripts/serve-site.mjs`; simulator 3D/UI/fallback state bugs, touch-listener cleanup, shared `ui/resilience-view.js`, and deterministic Fault Replay in `simulator-fallback.js`; `preload="auto"` on the faststart homepage explainer and merged 200 ms orphan `"it."` caption cue; narrowed CSP `form-action` on non-form pages and removed the dead inline reveal script from `simulator.html`; WCAG touch-target, contrast, print, forced-colors, and 404 layout polish; extracted zero-dependency `scripts/lib/cli-helpers.mjs` to drop uncached `npm ci` from Pages `deploy`; deduplicated JSON/Base64/SHA-256 runtime primitives and enabled APFS clone-first copying in `scripts/build-site.mjs`; finalized Chrome/Playwright/Node migration, prepared the 1.2.10 source-candidate transition (relabelled 1.2.9 seal, pinned 1.2.9 manifest digest, renewed `.well-known/security.txt`), and regenerated system views.
Boundary: local verified source candidate only; no tag, push, manifest seal, or live deployment performed.


## [2026-12-06] polish | Site-wide presentation, workbench instrumentation, and 3D architectural maquette pass
Updated: systems/site-architecture, systems/system-architecture, index
Polished: clipped unfocused `.skip-link` to prevent above-viewport bleed in scrolled captures; tightened mobile header navigation spacing and fade handling; themed browser surfaces (`::selection`, `caret-color`, `tabular-nums`, dark scrollbars, custom selects, range scrubber, custom checkbox); replaced raw browser disclosure triangles with architectural `+ / −` toggles; elevated the simulator decision receipt, scenario rail, evidence console disclosures, and interior pages; upgraded the 3D town scene with deterministic procedural PBR textures (asphalt, grass, plaster, roof seams, vertical-gradient safety curtains, aviation altitude grid, segmented interlock reticle, dusk lamp halos), 3-point rim lighting, park plaza footpaths, window sills, and synced nose status beacon. Repointed shifted `styles.css` and `simulator/controller.js` citations.
Boundary: presentation only; no evidence, schema, contract, CSP weakening, browser storage, or authority rule changed.

## [2026-12-08] release | v2 homepage explainer and 1.2.12 source candidate
Updated: seams/evidence-provenance, index, log
Changed: replaced `assets/video/bounder-explainer-v1.mp4` and `.jpg` with the "Flight Test Ledger" v2 explainer (`assets/video/bounder-explainer-v2.mp4`, 29.1 MB faststart H.264 1080p30, and `.jpg`), preserving the verified narration, Suno Pro score, and 40-cue English captions (`assets/video/bounder-explainer-v1.vtt`); updated `index.html`, `assets/video/README.md`, `tests/site-quality.test.js`, `CHANGELOG.md`, and `.well-known/security.txt`; repointed the shifted `CHANGELOG.md:22-25` citation in `seams/evidence-provenance.md`.
Boundary: presentation media and release metadata only; no evidence schema, contract, CSP, or local authority rule changed.

## [2026-12-18] Recorded altitude check

Recorded the homepage link to the altitude scenario in [[bounder:systems/site-architecture]]. Refreshed release citations for the 1.2.14 candidate and the 1.2.13 seal (`CHANGELOG.md:3-11`).

## [2026-12-24] update | Site, simulator and 3D town audit; 1.2.16 source candidate
Updated: systems/site-architecture, systems/system-architecture, systems/runtime-observability, flows/agent-operating-loop, seams/evidence-provenance, index, generated/task-routes
Recorded: the continuity feed's current host, cadence and cycle time; when the simulator counts a stage as drawn; when Fault replay opens, closes and ends the guided tour; what the panel names as its source when the browser drops the WebGL context; how the build pairs the film with its captions; `check:live --full` comparing the served homepage with this checkout's; 1.2.15 as published without a manifest and 1.2.16 as the unsealed source candidate.
Corrected: the 2026-09-26 integration entry says `continuity-evidence.js` consumes `runtime/json/strict-json.js`. It imports `runtime/json/policy-json.js`; only `tests/guardian-fleet-observability.test.js` imports `strict-json.js`.
Repointed citations into `index.html`, `simulator.html`, `simulator/controller.js`, `simulator-fallback.js`, `tests/policy-roundtrip.test.js` and `CHANGELOG.md` that these edits moved.
Boundary: presentation, browser verification and tooling only. No recorded evidence, schema or authority rule changed. Nothing is sealed or tagged: 1.2.16 is published without a manifest, as 1.2.15 was.

## [2026-12-25] update | 1.2.17 source candidate
Updated: seams/evidence-provenance, index
Recorded: 1.2.16 as published without a manifest and 1.2.17 as the unsealed source candidate. Repointed the `CHANGELOG.md` citation that the new entry moved.
Boundary: two raster icons, the social card, tests, development packages and workflow actions. No recorded evidence, schema or authority rule changed.


## [2026-12-26] Remediation of evidence presentation and verification

Updated site and system architecture, observability, operating loop, provenance, physical interlock and index. Fault links and lab identities have dedicated presentation, advisory exports require an explicit policy and checkout integration runs separately. (`ui/selection.js:4-33 "fault_pending"`, `ui/resilience-view.js:71-82 "displayed === laboratory"`, `guides/INTEGRATION.md:163-198 "mission-brief-v1"`, `tests/checkout.integration.js:13-28 "BOUNDER_CHECKOUT_INTEGRATION"`)

## [2026-12-26] Publication and heartbeat contracts

Updated provenance, site architecture, runtime observability and index. Publication now checks manifest lineage, fresh producer agreement and served inventory. The heartbeat schedule can reserve a margin inside the signed lifetime. (`scripts/check-publication.mjs:20-75 "confirmProducer"`, `tests/guardian-fleet-observability.test.js:433-460 "two jittered delays"`)

## [2026-12-26] Simulator, benchmark and atlas verification

Updated site architecture, observability, operating loop, generated routes and index. Receipt drawing precedes Fleet completion, JSON conformance covers both entry points, four workloads check aggregation and atlas changes select the offline generator gate. (`simulator/controller.js:1710-1718 "await prepareScene"`, `tests/browser-module-boundaries.test.js:96-143`, `scripts/benchmark-observability.mjs:62-75 "staggered"`, `scripts/verify.mjs:22 "test:atlas"`)

## [2026-12-26] Publication candidate 1.2.18

Recorded 1.2.17 as published without a manifest and 1.2.18 as the unsealed candidate. Clarified how surplus and duplicate reports affect Fleet completeness. Updated the provenance seam, observability and architecture pages, and index. (`CHANGELOG.md:3-9 "1.2.18"`, `tests/guardian-fleet-observability.test.js:341-370 "surplus"`)

## [2027-01-02] Annual footer year

The five canonical pages update the year at page load. An annual read-only job prepares the HTML fallback patch for review. The existing publication and inventory checks still apply. (`ui/footer-year.js:1-4`, `.github/workflows/update-footer-year.yml:3-65`)
