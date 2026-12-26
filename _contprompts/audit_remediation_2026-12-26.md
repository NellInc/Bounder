# Bounder remediation

All three phases covered 15 findings, with regression checks before each transition. Baseline `Bounder` at `980e585`. Source audit `tmp/bounder-audit-2026-12-26.md`, SHA-256 `41395f73b1c27b4dc0a68c03a2bffc706c3d6b6423626e541c58a9e8d27494a4`. Seven pre-existing changes in both JSON parsers, both observability modules, atlas generator, inspect command and agent tests are recorded by the local initial diff `tmp/initial-980e585-audit-remediation.patch`, SHA-256 `da7011a363b148f952167da3f8fe80a88a8cafacdb3a6a77ba1bd018408431d5`.

The implementation phases used local evidence and made no publication or private derivation claim. The subsequent publication request covers an ordinary unsealed Pages candidate. Keep the original evidence and historical manifests unchanged.

## Final verification before publication

On 2026-12-26 a single pooled `devin-run` job ran both complete suites on Node 22.23.4 and Playwright 1.64.1. The runner checked 286 input hashes before and after the run. The local manifest `tmp/bounder-source-original-1226.sha256` has SHA-256 `d9ebf08b0149dcd404010fe7e6bf0193dd90f5220b163627f0255f9eb9fbfd54`. Temporary Git metadata supported the repository tests. The following results supersede the interrupted local runs recorded below.

| Gate | Result | Local evidence |
| --- | --- | --- |
| `npm run test:coverage` | All 612 tests passed, with zero failures, skips or cancellations. Every per-file floor passed. Gated coverage reached 95.85% lines, 89.67% branches and 98.17% functions. Browser-only modules are reported separately. | `tmp/bounder-devin-02/coverage.log` |
| `npm run test:browser` | All 57 discovered cases across four files passed in 3.1 minutes on the default sandboxed Chrome project. | `tmp/bounder-devin-02/browser.log` |
| Build and loopback comparison | All 132 files matched the source. All 131 served paths matched their expected bytes. The comparison excludes the Pages domain metadata file `CNAME`. | `tmp/bounder-loopback-1226.json` |

These results cover the remediation working tree while it still carried the 1.2.17 label. Publication as 1.2.18 excludes independent parser and Fleet optimizations, Blender staging and the separate manifest inspection edit. It includes the advisory backup and batch paths and verification receipt checks exercised by the findings. The protected branch checks and Pages verification must test the selected commit. Confirm deployment separately against the upload inventory, canonical site and apex redirect. Private derivation requires its own evidence.

The 1.2.18 preflight loaded the selected module versions from the Git index. All 139 focused Node tests and six Python atlas tests passed. All four 10,000-Guardian workloads passed the 2,000 ms median process CPU budget. Synchronized arrivals took 406.848 ms, staggered arrivals 413.551 ms, expired reports 453.775 ms and partial arrivals 392.165 ms. The local logs are `tmp/release-1226-selected.log` and `tmp/release-1226-bench.json`. The system descriptor, generated views, documentation, workflow lint and design lint also passed.

On [PR 68](https://github.com/NellInc/Bounder/pull/68), the [site quality job](https://github.com/NellInc/Bounder/actions/runs/51994322150/job/160759558179) for `b7728e3` passed both checkout integration cases and the selected gates. CodeQL flagged case-sensitive tag matching in the preload test. The follow-up handles mixed-case tags and requires the import map to exist before the preload script. All 26 interface tests passed locally. This correction changes no published file.

## Execution gates

1. H1/H2/H3/M6. Resolve intent, state, facts, original exercise identity and tour in both simulator views. H5/M2. Preserve advisory holds and limit external context. M7. Repair wiki and isolate checkout-dependent tests from routine verification. Verify focused regressions, browser behaviour, docs and descriptor before phase 2.
2. H4/M1. Check generator input bytes and receipt identities, label reusable evidence separately, distinguish sealed and unsealed publication and check parity. M3/M4. Bound quarantine independently and account for heartbeat lifetime. Verify publication, derivation, observability and workflow regressions before phase 3.
3. M5/M8. Share simulator selection and replay state, start independent rendering, defer 3D-only preloads and compare both parser contracts. M9/M10. Add varied workloads, atlas completeness and Python gate selection. Verify targeted regressions, coverage, browser, lint, build, benchmark, docs and descriptor. Reconcile existing edits.

## Deviations and verification

Record implementation decisions and observed results here. Unavailable external proof remains explicit.

### Phase 1

The shared status renderer and built fallback passed pending, unavailable, override, successful and unknown-link checks with local JSON and a DOM substitute. The core presentation, advisory and contract selection passed 100 tests plus the new fault-status regression. The checkout split passed its five focused checks. The build verified 131 files. Descriptor and design lint passed. Documentation now validates 337 citations with no routing warnings after correcting the initial failures. Retained legacy aliases as unused compatibility exports. Retired UI assertions that required false attribution, invented proof fields and raw provider export now check the approved contracts. Browser acceptance remains a separate cumulative check as Chrome is queued on a busy host. CI integration is explicitly outside local proof. Proceed on these phase-specific runtime checks.

### Phase 2

Verified 62 publication, workflow and observability checks, nine loopback parity checks and seven focused receipt and producer checks. All workflow files pass actionlint. System and documentation checks pass with 347 citations. The old local derivation for e9bda6f is now explicitly equivalent bytes without producer credit. Verification and derivation receipts use v2 while old manifest bytes and manifest v2 stay unchanged. Direct B and the observed tree-identical main merge are supported. Fresh protected producer confirmation is distinct from a seal-time receipt. No private derivation or Pages action ran. The scheduler accepts actual lifetime data without extending expiry. Proceed to phase 3.

### Phase 3

I reviewed this session's own changes, including the merged simulator controller and receipt checks. Two follow-up checks exposed an unresolved fault that could be overwritten by a Fleet toggle and a replay description presented as an adapter response. The final implementation preserves the link and reports unrecorded adapter and individual rule results. The atlas gate includes the design palette. Current receipts require unique successful phases including atlas. The old unversioned inspection fixture remains compatible.

| Finding | Implementation | Regression evidence |
| --- | --- | --- |
| H1 | `ui/selection.js`, `simulator/controller.js` and `simulator-fallback.js` keep fault intent separate from the return scenario. | `tests/simulator-presentation.test.js`, `tests/browser/evidence-selection.spec.js` |
| H2 | `ui/resilience-view.js` renders the selected checkpoint event. Reset has no event. Missing adapter telemetry stays unknown. | `tests/resilience-view.test.js`, `tests/interface.test.js` |
| H3 | Only the originating laboratory can highlight affected rows. No positional mapping is used for pilot identity. | `tests/resilience-view.test.js`, `tests/browser/site.spec.js` |
| H4 | `verifyCommittedInputs` checks declared inputs in Git. Verification and sealing bind the publisher, producer and exact receipt digest. | `tests/producer-derivation.test.js`, `tests/release-manifest-v2.test.js`, `tests/agent-commands.test.js` |
| H5 | `triageFleetObservability` keeps the stronger action and separates source confidences. Backup remains opt-in. | `tests/decision-triage.test.js` |
| M1 | `scripts/check-publication.mjs` classifies the exact upload. Pages requires independent producer agreement for a seal. `check-live --parity` accounts for every inventory entry with CNAME excluded as domain metadata. | `tests/check-publication.test.js`, `tests/check-live.test.js` |
| M2 | Provider calls require an explicit export policy. Fleet counts and an explicitly approved mission brief have different disclosure limits. | `tests/decision-triage.test.js`, `guides/INTEGRATION.md` |
| M3 | `aggregateFleetObservations` bounds the report batch independently and accounts for both sides of duplicates. | `tests/guardian-fleet-observability.test.js` |
| M4 | `planHeartbeatDelay` budgets for lifetime, jitter and delivery without moving expiry. | `tests/guardian-fleet-observability.test.js` |
| M5 | `prepareScene` restores on-demand drawing before Fleet settles. Text visits skip Three.js preloads. | `tests/interface.test.js`, `tests/browser/evidence-selection.spec.js` |
| M6 | `fleetTourProof` uses displayed source and available platform counts. | `tests/resilience-view.test.js`, `tests/browser/evidence-selection.spec.js` |
| M7 | Anchored citations and routing agree. CI checkout integration is explicit and local receipts exclude it. | `tests/agent-commands.test.js`, `tests/checkout.integration.js`, `tests/tooling-hygiene.test.js` |
| M8 | Shared selection, lab preparation and replay rendering live in `ui/selection.js`. Both parsers share decimal normalization and keep distinct depth, byte and error contracts. | `tests/simulator-presentation.test.js`, `tests/browser-module-boundaries.test.js` |
| M9 | Four distributions check every measured result, median process CPU and payload budgets. | `tests/observability-benchmark.test.js` |
| M10 | The atlas loader validates all buildings and restores resources on error. Generated routes, quality, verification and CI include pinned offline Python tests. | `tests/simulator-world.test.js`, `tests/generated-control.test.js`, `scripts/test_nb3_town_atlas.py` |

### Earlier local verification

- All 33 Node unit files ran with normal process isolation in seven groups. 612 passed, zero failed or skipped. Counts by group were 332 runtime, 94 interface and tooling, 61 observation, 48 release, 36 control, 24 build and 17 server tests. Logs are under `tmp/final-isolated-*.log`. A diagnostic run sharing globals across files mixed DOM fixtures. The isolated runs supersede it.
- The combined V8 report used the project's c8 includes, exclusions and per-file floors. All floors passed, with 95.91% lines, 89.80% branches and 98.17% functions. Browser-only modules are outside these floors. The shortfall in the publication helper was closed with an actual Git fixture. This is grouped local coverage, separate from a complete verification receipt.
- All six offline Python tests passed. The 10,000-Guardian benchmark passed each distribution with median CPU times in milliseconds of 128.384 synchronized, 173.807 staggered, 161.589 expired and 147.569 partial. These are synthetic measurements only.
- The rebuilt allowlist contained 132 files. Four fallback cases passed using local fixtures and a DOM substitute. Six controller checks passed with a simulated renderer, including first draw, idle, context recovery, unavailable faults and manual override. The hidden in-app browser showed the original lab subject, recorded baseline and hold, neutral reset, and the manual Civilian buffer selection with its corresponding URL. Two short Chrome attempts exited with status 143 before assertions. An initial in-app navigation timed out. A fresh hidden tab then rendered the WebGL scene at 1658 × 932, idled, stepped to the recorded continuity hold, reset and returned to the Civilian buffer receipt with no console errors.
- In a local eight-second Fleet delay the browser rendered three WebGL frames and went idle with receipts ready, Play enabled and Fleet disabled. After Fleet arrived it enabled the control and idled at four frames with `civilian_proximity` preserved. The text fault link showed `fault_pending`, then `fault_unavailable` on HTTP 503 and allowed manual selection. The server observed no Three.js or controller requests from the text visit. The temporary tabs were closed.
- The initial patch remained intact under the digest above. The advisory precedence and export rules revised the earlier backup branch in place. At this point the implementation had no private derivation, Actions integration or deployed parity result.
- The queued Chrome smoke also exited with status 143 before reporting assertions. Re-inspection after the exit matched all 132 allowlisted files. In the hidden browser, omitting the pilot yielded “Recorded Fleet laboratory · 16 Guardians” in the tour and “16 of 16 recorded Guardians” in the list. An unknown fault stayed unavailable with Play disabled when Fleet was toggled. Choosing Civilian buffer updated the link and enabled Play. The temporary browser tabs were closed.
- The earlier `heavy npm run test:coverage` invocation exited with status 143 after reporting 558 passes, zero failures and six cancellations. The seven isolated runs above covered all 33 files, including the cancelled files. Their c8 report is in `tmp/final-coverage-table.log`. The interrupted invocation is recorded separately in `tmp/remediation-coverage.log`.
- The six cancelled files also passed together on a targeted retry. All 88 tests passed, with zero skips or cancellations (`tmp/check-cancelled-files.log`). This overlaps the 612-test count above.
