# Site Architecture

<!-- wiki:type = system -->
<!-- wiki:scope = bounder -->
<!-- wiki:created = 2026-05-23 -->
<!-- wiki:updated = 2027-01-02 -->
<!-- wiki:status = active -->

## Summary

Bounder.io is the static public verification and presentation layer for a simulation-only physical-interlock reference architecture. The root source includes a Three.js simulator, recorded decision and Fleet evidence, strict browser verification, a signed live continuity view, published JSON Schemas, and an accessible evidence fallback. (`README.md:1-66`; `simulator-bootstrap.js:28-49`)

## Source and Archive Boundary

The Guardian explanation links to the recorded altitude check. The simulation shows a loiter request denied because the aircraft, at 120 metres, is above its signed ceiling. (`index.html:421 "recorded altitude check"`, `data/bounder-receipts.v1.json:478-504 "altitude_above_maximum"`)

The root pages and modules are the only active site source. The `docs/` tree is a preserved Squarespace-era snapshot with search exclusion and no production support. (`README.md:73-79 "preserved Squarespace-era clone"`; `SECURITY.md:3-10`; `tests/site-quality.test.js:49-55`)

The publication build uses an explicit recursive allowlist that excludes `docs/`, tests, repository automation, temporary design assets, and the wiki. It copies the accepted tree into `_site/` and verifies the promoted artifact byte for byte. (`scripts/build-site.mjs:10-19 "canonicalPublicPaths"`; `scripts/build-site.mjs:364-376`; `README.md:206-212 "deliberately allowlisted artifact"`)

The build takes an exclusive publication lock at `<output>.lock` and records its owner pid inside it. Ownership begins at the `mkdir`, not at the owner write, so an owner write that fails on a full or read-only filesystem still leaves a lock this build knows it holds and will release, rather than an ownerless directory that blocks every later build. A lock with no recorded owner is treated as held, because a peer may be between its `mkdir` and its owner write and stealing it there would let two builds promote at once. Only `ESRCH` proves the owner exited; `EPERM` is a live process owned by another user. (`scripts/build-site.mjs:554-555 "LOCK_OWNER_FILE"`; `scripts/build-site.mjs:696-703 "Ownership begins at mkdir"`; `scripts/build-site.mjs:569-577 "Only ESRCH proves the owner is gone."`; `scripts/build-site.mjs:727-743 "a peer may be between its mkdir"`)

Reclaiming a dead owner's lock is an atomic rename onto a unique `.stale-*` name, not a remove followed by a fresh `mkdir`. Two builders that both read the same dead pid would otherwise both proceed, and the loser's orphan sweep would delete the winner's live stage. Exactly one builder wins the rename; the loser sees the directory already gone and reports the lock as held. (`scripts/build-site.mjs:704-721 "A rename is the atomic claim"`)

While the lock is held the build sweeps orphaned `.stage-*` and `.backup-*` siblings left by an interrupted run, and deliberately preserves `.failed-*` quarantine trees, which are rollback evidence rather than litter. (`scripts/build-site.mjs:578-600 "sweepOrphanedScratch"`)

`SIGINT` and `SIGTERM` release the stage and the lock before the signal is re-raised — except during promotion, the one window where cleaning up is worse than not doing so. Removing the stage mid-promotion, or dying between the backup and the rename, can leave the published artifact half-replaced, so a signal arriving then is recorded and re-raised only after promotion has settled and the normal cleanup has run. (`scripts/build-site.mjs:745-768 "Release the lock and the stage on interruption."`; `scripts/build-site.mjs:748-755 "Promotion is the one window where cleaning up is worse than not"`; `scripts/build-site.mjs:836-838 "A signal deferred through promotion is re-raised only now"`)

## Runtime Decomposition

```text
index.html -> site.js + continuity-evidence.js + embedded simulator
simulator.html
  +-- simulator-bootstrap.js -> simulator.js -> simulator/controller.js
  |     +-- simulator/scene.js + simulator-world.js
  |     +-- runtime/receipts, fleet, resilience, transport
  |     +-- ui/fleet-view.js + staging-feed.js
  |     +-- simulator-fallback.js
  +-- ui/workbench.js
  +-- ui/policy-roundtrip-panel.js -> ui/policy-panel.js
        +-- runtime/policy/contracts.js + roundtrip.js + presentation-state.js
        +-- runtime/json/policy-json.js + runtime/transport/bounded-json.js
```

The controller and UI imports establish this dependency shape. (`simulator/controller.js:4 "createTownScene"`; `ui/policy-panel.js:1-6`; `ui/policy-roundtrip-panel.js:1 "policy-panel.js"`) The UI seam, not the policy runtime, mounts the round-trip panel. (`simulator.html:404 "ui/policy-roundtrip-panel.js"`; `simulator-bootstrap.js:28-49`; `simulator/controller.js:1-18`; `simulator-fallback.js:1-6`; `runtime/simulator/contracts-core.js:1-1`; `staging-feed.js:1-1`)

## Component Map

| Surface | Responsibility | Inputs | Output or effect | Safe failure |
|---|---|---|---|---|
| `continuity-evidence.js` | Verify, lease and refresh signed aggregate live proof | Bounded cross-origin evidence envelope | `LIVE_VERIFIED` homepage status | Named unavailable state (feed offline, proof expired, cannot verify here, not verified) with em-dash metrics and a link to the recorded run |
| `policy-roundtrip.js` | Strict JSON, exact policy signature, schema relations, request re-evaluation | Published or local policy vector | Local verification result | Authority held |
| `simulator-contracts.js` | Exact receipt, Fleet, resilience, URL, and transport contracts | Same-origin JSON and optional streams | Immutable validated models | Reject input |
| `staging-feed.js` | Load optional read-only staging pilot evidence | Configured URL or recorded fallback | Validated Fleet projection | Recorded fallback |
| `simulator-world.js` | Own finite world geometry and collision checks | Canonical route waypoints | Collision-free route model | Explicit rejection |
| `simulator.js` | Render scene, evidence, tour, Fleet, and resilience state | Validated models | Interactive evidence presentation | Stop animation and fallback |
| `simulator-fallback.js` | Present receipts, recorded Fleet pilot, and deterministic fault replay without WebGL | Same receipt bundle, Fleet timelines, and staging pilot | Accessible evidence view | Unavailable state; the bootstrap shows `bootstrap_unavailable` with a reload control when no view can load |
| `scripts/build-site.mjs` | Assemble the public inventory | Explicit root allowlist | Verified `_site` tree | Preserve prior valid artifact |
| `scripts/generate-release-manifest-v2.mjs` | Seal a release from an existing publisher commit plus producer and verification receipts | Publisher commit, producer-derivation receipt, verification receipt | Immutable manifest v2 | Refuse to seal on receipt or provenance mismatch |
| `scripts/generate-release-manifest.js` | Historical v1 generator, retained only for the byte-immutable v1 records | Version, source commit, pinned paths | Immutable v1 manifest | Exclusive rollback and no target |

The module exports, browser structure, and build code define these roles. (`continuity-evidence.js:160 "verifyContinuityEnvelope"`; `continuity-evidence.js:511 "startContinuityMonitor"`; `runtime/policy/contracts.js:145 "verifyEnvelope"`; `runtime/policy/roundtrip.js:44 "validateRoundTripEvidence"`; `runtime/simulator/contracts-core.js:197-849`; `staging-feed.js:117 "validatePilotEvidence"`; `staging-feed.js:438 "loadPilotEvidence"`; `simulator-world.js:7-143`; `scripts/build-site.mjs:379-534`; `scripts/generate-release-manifest.js:715-928`; `scripts/generate-release-manifest-v2.mjs:180-262 "buildManifestV2"`)

## Homepage explainer

The homepage offers a self-hosted two-minute film through a native player with controls, a poster and `preload="auto"`. English captions accompany the film, and an eight-paragraph transcript remains available in a disclosure. The caption and transcript retain the simulation-only boundary and separate physical safety validation from browser exploration. The film and its captions have different version names, so the build pairs them through the page's own `<video>` markup before comparing their lengths. (`scripts/build-site.mjs:1016-1030 "findCaptionPairs"`) (`index.html:361-389 "bounder-explainer"`; `index.html:370 "simulation-only"`; `index.html:381 "physical safety remains a separate engineering and validation responsibility"`)

## Contact and rendering lifecycle

The five copyright notices show the current UTC year on page load. On 1 January at 01:37 UTC, a read-only workflow checks the five markers and prepares a patch for any stale HTML fallback. Applying the patch still requires the protected publication process. (`index.html:583 "data-current-year"`, `ui/footer-year.js:1-4 "getUTCFullYear"`, `.github/workflows/update-footer-year.yml:3-65 "footer.patch"`)

The contact page progressively enhances its existing Formspree form through `ui/contact-form.js`. A successful HTTP response must also contain a string `next` and no error fields before the page displays acceptance; the browser does not follow that returned URL. Query parameters cannot display success. Failure keeps the entered message and exposes an explicit hosted submission option, with a warning that retrying an unconfirmed submission could duplicate a message. Native form submission remains available without JavaScript. This describes source behavior only; actual provider acceptance and recipient delivery require separate live evidence. (`contact.html:100 "https://formspree.io/f/xqalyykn"`; `ui/contact-form.js:13-17`; `ui/contact-form.js:25-54`)

The contact CSP permits connections to the same origin and Formspree. That submission channel is separate from local policy-file inspection. (`contact.html:8 "connect-src"`; `guides/INTEGRATION.md:128 "Selecting a JSON file reads its contents in the browser and does not upload it."`)

The simulator schedules rendering on demand: after a frame it continues only while a flight plays (never under reduced motion, where Play jumps to the recorded decision), a navigation key is held, or the camera is moving, otherwise it marks the animation idle; a finished flight stops playback so the loop idles on the recorded state. The scheduler waits for receipts to settle and a visible, operational scene. Fleet loads independently and its controls stay disabled until ready. Interaction can request another frame while paused. A size applied before bootstrap settles never counts as drawn, and of several queued visibility changes only the newest decides, so a stage cannot scroll into view blank. (`simulator/controller.js:1243-1246 "appliedSize = bootstrapSettled"`; `simulator/controller.js:1742-1745 "entries.at(-1).isIntersecting"`) An initially open fault disclosure selects its first recorded fault after Fleet evidence is ready, and the disclosure closes when a scenario takes the scene back, so a fault's details never sit beside another decision. (`simulator/controller.js:1456-1468 "leaveResilienceMode"`) Opening it by hand ends the guided tour. When the browser drops the WebGL context, the panel names the page's own 3D view as the source, never the engine, and a link's request for the tour, a fault or the Fleet view waits for the context to return. (`simulator/controller.js:1643-1647 "requestedViewPending"`) These are presentation transitions, never changes to policy authority. (`simulator/controller.js:1308 "if ((playing && !reduceMotion) || pressedNavigationKeys.size"`; `simulator/controller.js:1478 "Reduced motion: no flight"`; `simulator/controller.js:1432 "bootstrapSettled"`; `simulator/controller.js:1686 "bootstrapSettled = true"`; `simulator/controller.js:1802 "fault-replay"`)

The controller and fallback use the same selection, Fleet source, replay cursor and presentation functions. They retain separate camera and transport lifecycles. Text links skip the three 3D preloads. For the optional town atlas, scene mappings must cover both the façade and roof of every building before the shared procedural windows disappear. A failed application restores the procedural scene. (`ui/selection.js:48-108 "prepareFleetSource"`, `ui/selection.js:135-170 "replayFrame"`, `simulator/controller.js:1710-1721 "await prepareScene"`, `simulator.html:77-93 "modulepreload"`, `simulator/nb3-atlas-loader.js:249-283 "parts.size !== 2"`, `simulator/nb3-atlas-loader.js:318-325 "restore()"`)

Policy and telemetry share decimal normalization. Their conformance cases cover precision, signed zero, Unicode, decoded duplicate keys and `__proto__` as an own property. Both count UTF-8 bytes. Policy accepts text or bytes, labels errors and bounds depth at 64. Telemetry requires text, distinguishes syntax, duplicate and argument errors and defaults to depth 32 with an optional maximum of 256. (`runtime/json/decimal.js:2-14 "normalizedDecimal"`, `tests/browser-module-boundaries.test.js:96-143`)

## Evidence Modes

1. **Recorded receipts:** deterministic same-origin decisions drive every simulator scenario. (`README.md:45 "Deterministic decisions generated by the canonical Go interlock"`; `simulator/controller.js:1706 "loadReceiptBundle"`)
2. **Recorded Fleet pilot:** the pilot supplies the displayed Fleet snapshot. Faults use the separate laboratory timeline and its own subjects. A fault link waits for its timeline and reports missing evidence without taking a baseline verdict. The tour counts the rows of the displayed source. (`ui/selection.js:4-36 "fault_unavailable"`; `ui/resilience-view.js:5-24 "laboratorySubject"`; `ui/resilience-view.js:60-82 "displayed === laboratory"`) (`README.md:43 "Recorded 100-Guardian pilot"`; `simulator/controller.js:646 "loadPilotEvidence"`)
3. **Optional staging feed:** bounded external data can replace the recorded pilot only after validation; failure retains the fallback. The recorded fallback loads from any same-origin http(s) page, while the live URL stays behind the host allowlist. (`staging-feed.js:283 "resolveFeedURL"`; `staging-feed.js:300 "resolveRecordedURL"`; `staging-feed.js:438 "loadPilotEvidence"`)
4. **Optional resilience stream:** same-origin or loopback events can drive the lab; malformed or absent streams fall back to the committed timeline. (`runtime/simulator/contracts-core.js:763-849`; `simulator/controller.js:552 "resilience stream timed out"`)
5. **Live continuity proof:** the homepage verifies a signed aggregate envelope and expires it when its lease ends. A monitor re-reads the feed a minute before the lease ends and at least every five minutes, backs off after failures, pauses in hidden tabs, and keeps a still-valid proof on screen until its own expiry; a repeated proof counts as no newer proof, and rollback is still refused. Each failure is named rather than shown as recorded figures in live cells, and a browser without Ed25519 WebCrypto reads "Cannot verify here". Without JavaScript, a `<noscript>` note replaces the loading state. (`index.html:18-20 "bounder-continuity-feed"`; `index.html:532 "continuity-noscript"`; `continuity-evidence.js:396 "createContinuityLeaseController"`; `continuity-evidence.js:487-495 "CONTINUITY_REFRESH"`; `continuity-evidence.js:497 "classifyContinuityFailure"`; `continuity-evidence.js:511 "startContinuityMonitor"`)
6. **Local policy laboratory:** the browser verifies the published Fleet vector and recorded round trip without creating authority. (`guides/INTEGRATION.md:74-84 "Inspection is entirely local"`)

## Publication Pipeline

```text
source tree
   |
   +--> unit coverage
   +--> design lint
   +--> allowlisted build --> _site
                                |
                                +--> Chromium acceptance
                                |
                                +--> Pages artifact upload
                                           |
                                           +--> privileged deploy
```

Pages compares the staged artifact with the source tree. A current manifest requires a separate protected producer job and an unchanged seal tree, including when carried through a merge. The deploy job checks the inventory digest before publishing and tests served bytes afterwards. (`scripts/check-publication.mjs:20-62 "confirmProducer"`; `.github/workflows/deploy-pages.yml:50-130 "sha256sum --check"`; `scripts/check-live.mjs:135-192 "checkPendingFiles"`) The Pages workflow grants Pages and identity permissions only to the dependent deploy job. (`.github/workflows/deploy-pages.yml:19-62`)

Every published page carries a `Content-Security-Policy` `<meta>` element. GitHub Pages emits no response headers, so a meta policy is the only enforcement route available, and each inline script is allowed by its own SHA-256 hash rather than by `'unsafe-inline'`. `tests/page-security.test.js` recomputes those hashes, rejects a hash left behind after its script is gone, forbids reintroduced inline handlers and style attributes, and requires the configured continuity-feed origin to match the origin `connect-src` permits. Directives a meta policy cannot carry — `frame-ancestors` and `report-to` — are therefore undelivered, so the site claims no clickjacking protection or violation reporting. (`index.html:8 "Content-Security-Policy"`; `tests/page-security.test.js:8-11 "GitHub Pages cannot emit response headers"`; `tests/page-security.test.js:54-68 "dead policy weight"`; `SECURITY.md:38-41 "not delivered"`)

Playwright always builds and serves an isolated `_site` artifact, uses one Chromium worker, disables retries, and refuses reuse of an unrelated server. (`playwright.config.js:3-26`)

Failure traces retain DOM snapshots and sources without automatic filmstrip screenshots. Explicit workspace, mobile and Fleet screenshots are captured by the browser acceptance tests. This avoids incidental GPU readbacks during verification; it does not disable rendering or alter assertions. (`playwright.config.js:15-17`; `tests/browser/workspace.spec.js:25 "workspace-desktop.png"`)

## Design System

The root CSS defines font tokens for sans, condensed display, and monospace roles: system stacks led by Avenir Next and Menlo, plus a self-hosted OFL condensed fallback (`assets/fonts/`) for the display role on systems without Avenir Next Condensed. It applies those tokens across the shared pages and simulator presentation. (`styles.css:18-26 "--font-mono"`; `styles.css:33-36 "Bounder Display"`; `styles.css:53-60 "font-family: var(--font-sans)"`)

The current canonical domain file contains `www.bounder.io`, matching page canonical and Open Graph metadata. (`CNAME:1`; `README.md:64 "custom domain"`)

## Current Friction

1. Compatibility facades preserve existing imports while named policy modules own validation, evaluation, round-trip matching, and presentation state. The controller delegates scene creation and Fleet row rendering; controller orchestration and the simulator contract implementation remain broader maintenance surfaces. (`runtime/policy/contracts.js:145 "verifyEnvelope"`; `runtime/policy/roundtrip.js:44 "validateRoundTripEvidence"`; `runtime/simulator/contracts-core.js:197-849`; `simulator/controller.js:4 "createTownScene"`; `ui/policy-panel.js:44 "bootstrapPolicyRoundTrip"`)
2. The same evidence concept appears in recorded, staging, continuity, resilience-stream, and policy-laboratory forms. Their proof strength needs one shared state vocabulary. (`index.html:513-544 "continuity-proof"`; `simulator.html:251 "fleet-evidence"`; `simulator.html:278 "policy-roundtrip-title"`; `simulator.html:316 "fault-replay"`; `simulator.html:336 "continuity-proof-title"`)
3. Public independent producer regeneration still requires access to the private producer revision or a future public mirror or reviewable source bundle. ([[bounder:seams/evidence-provenance]])
4. Internal guidance previously described the source as having no build system, while release acceptance actually depends on an allowlisted build. (`README.md:134-137 "assembles the exact GitHub Pages payload"`; `scripts/build-site.mjs:10-19 "canonicalPublicPaths"`)

## Working If

This subsystem is working when an agent can identify a page, runtime, evidence mode, trust boundary, and exact gate from one table, while the built artifact contains only the declared public inventory and every failure preserves a visible evidence-only state.

## Provenance

- Sources consulted: `README.md`, `SECURITY.md`, `CNAME`, `index.html`, `simulator.html`, `styles.css`, runtime JavaScript modules, `scripts/build-site.mjs`, `scripts/generate-release-manifest.js`, `scripts/generate-release-manifest-v2.mjs`, `playwright.config.js`, `.github/workflows/deploy-pages.yml`, `tests/site-quality.test.js`, `tests/page-security.test.js`
- Last verified against sources: 2026-12-24

## See Also

- [[bounder:systems/system-architecture]]
- [[bounder:seams/evidence-provenance]]
- [[bounder:flows/agent-operating-loop]]
- [[bounder:domain/physical-interlock]]
