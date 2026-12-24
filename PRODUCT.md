# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** Robotics and autonomy engineers evaluating the Creed Space Fleet-to-Bounder contract, signed policy and receipt schemas, failure semantics, and platform-adapter seam.
- **Secondary:** AI safety researchers, governance stakeholders, and policymakers scrutinising physical-interlock proof limits, plus prospective hardware and pilot partners bringing real boundary use cases.

## Product Purpose

Public website and interactive browser verification laboratory for Bounder (`https://www.bounder.io/`), an open reference architecture for restraint-only physical interlocks at the last metre between a digital decision and a machine that moves.

It makes the narrow authority handoff, local signed-policy verification, recorded multi-platform Fleet exercises, deterministic failure timelines, and integration contracts inspectable in a browser without requiring access to the private decision-engine repository. Success means an engineer or reviewer can trace the contract boundary down to signed bytes, verify what the simulation proves and what it does not, and evaluate Bounder for integration, research, or critique.

## Positioning

Bounder is a restraint-only physical interlock: protective rules can only hold a requested action and never grant or broaden authority. The product enforces explicit separation across six distinct layers (policy authority, local decision authority, adapter authority, evidence, presentation, and publication proof) and states its simulation-only and private-producer provenance boundaries plainly instead of blurring recorded exercises with deployed hardware safety.

## Operating Context

- Static HTML, CSS, and JavaScript website (`index.html`, `simulator.html`, `contact.html`, `privacy.html`, `terms.html`, `404.html`) assembled into an allowlisted `_site/` artifact and published via GitHub Actions to GitHub Pages at `https://www.bounder.io/`.
- Local preview runs with `node scripts/serve-site.mjs --root . --port 8000` (and against `_site/` for release acceptance checks).
- Key evaluation workflows on the site: watching or reading the two-minute explainer (`index.html#explainer`), stepping through 15 recorded scenarios and a 6-step guided tour in the interactive simulator (`simulator.html`), inspecting 100 recorded Guardians in Fleet evidence, verifying a signed Ed25519 policy vector locally in WebCrypto, replaying recorded fault timelines, reading `guides/INTEGRATION.md` and `schemas/`, and submitting enquiries via `contact.html`.

## Capabilities and Constraints

- **Simulation-only public scope:** This repository (`NellInc/Bounder`) owns the public website, browser verification laboratory, recorded evidence copies, publication build, and release manifests. The canonical Go decision engine lives in the separate private producer repository `NellInc/Bounder-from-org`.
- **Restraint-only intended use:** Bounder is not designed, offered, or supported for weapons, targeting, or fire-control use. Public and simulator copy uses restraint language rather than targeting vocabulary.
- **Authority isolation:** Evidence, heartbeats, Fleet state, and browser presentation never become actuator authority. Optional live continuity feeds fail safely to the labelled recorded local fallback.
- **Privacy and security invariants:** Zero browser storage (`localStorage`, `sessionStorage`, `document.cookie`, `indexedDB`) in first-party JavaScript; strict meta Content-Security-Policy (no inline `style=""`, `<style>`, or `on*` handlers; inline scripts hash-pinned); Formspree handles `contact.html` submissions only with explicit consent.
- **Publication and release boundaries:** `canonicalPublicPaths` in `scripts/build-site.mjs` is the allowlist authority. `docs/` is a preserved legacy snapshot (never updated), `_site/` is generated (never edited directly), historical manifests in `release/` remain byte-immutable, and `CNAME` / canonical URLs use `https://www.bounder.io/`.

## Brand Commitments

- **Identity:** Bounder ("Trust at the point of action."), developed within the Creed Space / Creed Space Fleet ecosystem by Nell Watson, Inc.
- **Licensing boundary:** Code and text are licensed under Apache-2.0 (`LICENSE`, `NOTICE`), excluding the Bounder name, wordmark, mark (`assets/bounder-mark.svg`, `assets/bounder-wordmark.svg`), two-minute explainer film, and poster (`assets/video/`).
- **Voice:** Technical, direct, concise, and exact about proof limits. Keep development status concise without repeated disclaimer blocks, avoid bare "Go receipt" jargon in visitor copy, and never overstate hardware or regulatory readiness.

## Evidence on Hand

- Recorded Go-engine scenario receipts (`data/bounder-receipts.v1.json`) and 100-Guardian multi-platform staging pilot (`data/bounder-staging-pilot.v1.json`).
- Recorded 16-Guardian Fleet observation (`data/bounder-fleet-evidence.v1.json`), cross-language Ed25519 golden vector and Go round-trip receipt (`data/creedspace-bounder-golden-v1.json`, `data/creedspace-bounder-roundtrip-v1.json`), and manipulator and ground profile previews (`data/creedspace-bounder-manipulator-*.json`, `data/creedspace-bounder-ground-*.json`).
- Closed JSON Schemas (`schemas/`), immutable SHA-256 release manifests (`release/`), developer contract guide (`guides/INTEGRATION.md`), two-minute narrated explainer film with English captions and transcript (`assets/video/`), self-hosted Three.js (`vendor/three/`), and credited photography (`images/CREDITS.md`).
- **Explicit absences (do not fabricate):** Deployed hardware validation, hardware-in-the-loop testing, live Fleet backend performance measurements, customer testimonials or case studies, commercial pricing, and human or regulatory safety certification remain unverified and absent.

## Product Principles

1. **Restraint over permission:** Protective rules can only hold a requested action; presentation and observability never grant or widen authority.
2. **Separate every proof layer:** Keep source proof, producer derivation, browser proof, publication proof, live observation, physical safety, and regulatory review strictly distinct.
3. **Inspectable down to signed bytes:** Pair plain-language explanation with verifiable local records, closed schemas, and deterministic replay.
4. **Fail closed with honest fallback:** Missing WebGL, unsupported WebCrypto Ed25519, or unreachable live feeds degrade cleanly to accessible local evidence or reload states without faking verification.
5. **Minimal surface and zero tracking:** Ship self-hosted static assets under strict CSP with zero browser storage and zero third-party analytics.

## Accessibility & Inclusion

- Hard requirements across all published pages and simulator views: WCAG 2.2 AA compliance, zero detectable `@axe-core/playwright` violations, full keyboard navigation and focus restoration, `prefers-reduced-motion` support (removes autonomous motion without throttling user-driven frames), `forced-colors: active` parity for masked wordmarks and custom indicators, print stylesheet legibility, 44px coarse-pointer touch targets, captioned and transcribed video playback, and complete WebGL-independent accessible evidence fallback (`simulator-fallback.js`).
