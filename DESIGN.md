---
name: Bounder
description: Trust, at the point of action.
colors:
  lime-signal: "#a8cb67"
  oxide-red: "#b83d26"
  held-crimson: "#9b3020"
  cleared-forest: "#356419"
  warm-amber: "#efc178"
  ochre-amber: "#d69223"
  cobalt-blue: "#3f91c9"
  seafoam-teal: "#4eb5a0"
  meadow-green: "#69a63c"
  deep-charcoal-olive: "#11130f"
  muted-slate-olive: "#353930"
  mineral-paper: "#e9ece6"
  alabaster-white: "#ffffff"
  paper-card: "rgba(255, 255, 255, 0.56)"
  graphite-olive: "#181b17"
  basalt-olive: "#20241e"
  hairline-dark: "rgba(17, 19, 15, 0.2)"
  hairline-strong: "rgba(17, 19, 15, 0.34)"
  hairline-light: "rgba(255, 255, 255, 0.2)"
typography:
  display:
    fontFamily: '"Avenir Next Condensed", "Bounder Display", "Arial Narrow", "Avenir Next", Avenir, "Segoe UI", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif'
    fontSize: "clamp(4rem, 9.3vw, 8.7rem)"
    fontWeight: 760
    lineHeight: 0.88
    letterSpacing: "-0.04em"
  headline:
    fontFamily: '"Avenir Next Condensed", "Bounder Display", "Arial Narrow", "Avenir Next", Avenir, "Segoe UI", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif'
    fontSize: "clamp(2.4rem, 5vw, 4.3rem)"
    fontWeight: 750
    lineHeight: 0.96
    letterSpacing: "-0.03em"
  title:
    fontFamily: '"Avenir Next Condensed", "Bounder Display", "Arial Narrow", "Avenir Next", Avenir, "Segoe UI", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif'
    fontSize: "clamp(1.4rem, 2.4vw, 2rem)"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  body:
    fontFamily: '"Avenir Next", Avenir, "Segoe UI", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0em"
  label:
    fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, "Cascadia Mono", "Segoe UI Mono", Consolas, "Roboto Mono", "Liberation Mono", "DejaVu Sans Mono", monospace'
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.08em"
  code:
    fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, "Cascadia Mono", "Segoe UI Mono", Consolas, "Roboto Mono", "Liberation Mono", "DejaVu Sans Mono", monospace'
    fontSize: "0.74rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "0em"
rounded:
  none: "0px"
  keycap: "2px"
  pill: "999px"
spacing:
  xs: "0.4rem"
  sm: "0.75rem"
  md: "1.25rem"
  lg: "1.75rem"
  xl: "3rem"
  content: "1180px"
  workbench: "1440px"
components:
  button-primary:
    backgroundColor: "{colors.lime-signal}"
    textColor: "{colors.deep-charcoal-olive}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0.85rem 1.35rem"
    height: "50px"
  button-primary-hover:
    backgroundColor: "{colors.alabaster-white}"
    textColor: "{colors.deep-charcoal-olive}"
  button-dark:
    backgroundColor: "{colors.deep-charcoal-olive}"
    textColor: "{colors.alabaster-white}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0.85rem 1.35rem"
    height: "50px"
  button-dark-hover:
    backgroundColor: "{colors.lime-signal}"
    textColor: "{colors.deep-charcoal-olive}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.alabaster-white}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0.85rem 1.35rem"
    height: "50px"
  sim-control:
    backgroundColor: "{colors.paper-card}"
    textColor: "{colors.deep-charcoal-olive}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0.7rem 1.05rem"
    height: "46px"
  sim-control-active:
    backgroundColor: "{colors.deep-charcoal-olive}"
    textColor: "{colors.lime-signal}"
  decision-panel:
    backgroundColor: "{colors.paper-card}"
    textColor: "{colors.deep-charcoal-olive}"
    rounded: "{rounded.none}"
    padding: "1.5rem 1.5rem 1.65rem"
  status-block:
    backgroundColor: "{colors.paper-card}"
    textColor: "{colors.deep-charcoal-olive}"
    rounded: "{rounded.none}"
    padding: "1.4rem 1.5rem 1.5rem"
  input-field:
    backgroundColor: "transparent"
    textColor: "{colors.deep-charcoal-olive}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0.9rem 0.2rem"
  evidence-disclosure:
    backgroundColor: "{colors.deep-charcoal-olive}"
    textColor: "{colors.alabaster-white}"
    rounded: "{rounded.none}"
    padding: "1.45rem 2.5rem 1.45rem 0"
  header-nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.alabaster-white}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
---

# Design System: Bounder

## Overview

**Creative North Star: "The Flight Test Ledger"**

Bounder reads like an aviation flight-test ledger paired with an architectural drafting sheet. Editorial reading bands rest on cool mineral paper separated by 1px hairline rules, while active authority boundaries, the hero frame, and deep evidence consoles drop into deep charcoal olive calibrated for a single high-visibility lime signal. Condensed display headlines carry authority through tight leading and sheer typographic scale rather than decoration, and monospace metadata tracks every timestamp, policy digest, and decision verdict with tabular precision.

As the visual system evolves from this baseline, it remains calm, architectural, and unhurried. Every colour shift, accent rule, and state transition exists to report a factual condition: whether a policy holds, which boundary fired, whether an evidence feed is live or recorded, and where keyboard focus sits. Decorative bloat, ungrounded cards, and noisy motion stay out so the underlying contract evidence leads every viewport.

**Key Characteristics:**
- Zero-radius architectural geometry with 1px hairline grids and 2px to 4px directional top bars signalling state.
- Dual-polarity pacing: mineral paper for reading and verification ledgers, deep charcoal olive for dark telemetry and evidence consoles.
- High-contrast condensed display typography paired with clean humanist sans prose and explicit cross-platform monospace telemetry.
- Lime signal reserved strictly for primary actions, active interlock boundaries, and dark-surface focus rings.
- Self-hosted static craft: zero third-party font requests, zero browser storage, strict meta CSP, and complete parity across reduced motion, forced-colors, print, and non-WebGL fallbacks.

## Colors

The palette anchors dark olive-tinted neutrals and cool mineral paper against a single luminous lime signal and an oxide-red safety channel, supplemented by calibrated boundary hues inside the simulator laboratory.

### Primary
- **Lime Signal** (`lime-signal`, `#a8cb67`): Primary call-to-action fill on dark surfaces, active interlock boundary lines, dark-surface `:focus-visible` outlines, text selection highlight on paper, and active console controls. Also pinned in `assets/bounder-mark.svg`.

### Secondary
- **Oxide Red** (`oxide-red`, `#b83d26`): Safety-critical highlights, protected-zone indicators, the ground of the safety band, principle and application marks, form validation errors, and the status-card top rule.
- **Held Crimson** (`held-crimson`, `#9b3020`): High-contrast decision verdict ink and 3px top accent bar when a recorded interlock receipt holds a requested action, plus solid failed-rule badges.
- **Cleared Forest** (`cleared-forest`, `#356419`): High-contrast decision verdict ink and 3px top accent bar when all recorded interlock checks pass.

### Tertiary
- **Warm Amber** (`warm-amber`, `#efc178`): Caution and monitoring indicators inside the dark evidence console (defined once as `--caution` in `simulator.css`).
- **Ochre Amber** (`ochre-amber`, `#d69223`): Civilian separation boundary marker in the simulator legend and 3D scene.
- **Cobalt Blue** (`cobalt-blue`, `#3f91c9`): Friendly-force separation boundary marker and recorded pilot telemetry indicator.
- **Seafoam Teal** (`seafoam-teal`, `#4eb5a0`): Humanitarian corridor boundary marker in the simulator.
- **Meadow Green** (`meadow-green`, `#69a63c`): Illustrative route projection line in the simulator legend and 3D town. The town paints it as dashes over a dark casing, without tone mapping, so it matches the legend and reads on tarmac, paving and grass alike.

### Neutral
- **Deep Charcoal Olive** (`deep-charcoal-olive`, `#11130f`): Primary ink on light surfaces, dark-section canvas, header/footer ground, dark evidence console ground, and light-surface `:focus-visible` ring. Pinned in `assets/bounder-mark.svg`.
- **Muted Slate Olive** (`muted-slate-olive`, `#353930`): Secondary reading ink, captions, form hints, and supporting descriptions on mineral paper.
- **Mineral Paper** (`mineral-paper`, `#e9ece6`): Default page ground for reading sections, interior pages, and the simulator workbench.
- **Alabaster White** (`alabaster-white`, `#ffffff`): Primary light-on-dark typography, primary-button hover fill on dark grounds, and active form input background on focus.
- **Paper Card** (`paper-card`, `rgba(255, 255, 255, 0.56)`): Translucent raised ledger surface for the status block, decision receipt card, and idle workbench controls over mineral paper.
- **Graphite Olive** (`graphite-olive`, `#181b17`): First recessed dark surface step inside the dark evidence console (dropdowns, inputs, nested cards).
- **Basalt Olive** (`basalt-olive`, `#20241e`): Second elevated dark surface step for expanded rows, interactive console states, and recessed JSON evidence blocks.
- **Hairline Dark** (`hairline-dark`, `rgba(17, 19, 15, 0.2)`): Default 1px structural divider on mineral paper.
- **Hairline Strong** (`hairline-strong`, `rgba(17, 19, 15, 0.34)`): Reinforced hairline border for active frames, key ledger containers, and subtle emphasis without heavy ink weight.
- **Hairline Light** (`hairline-light`, `rgba(255, 255, 255, 0.2)`): Default 1px structural divider on deep charcoal olive surfaces.

### Named Rules
**The Rare Signal Rule.** Lime Signal (`#a8cb67`) stays strictly rationed to primary triggers, active states, interlock lines, and dark-ground focus rings; never use it as a broad reading background or low-contrast text on mineral paper.

**The Contrast-Aware Focus Rule.** Every surface declares `--focus-ring` explicitly (`#11130f` on light grounds, `#a8cb67` on dark grounds) so keyboard focus always achieves high contrast without specificity overrides.

**The Semantic Restraint Rule.** Held Crimson (`#9b3020`), Cleared Forest (`#356419`), and Oxide Red (`#b83d26`) appear only when reporting an actual evaluated outcome, protected boundary, or failure; idle, loading, and unavailable states stay neutral.

## Typography

**Display Font:** Avenir Next Condensed (with self-hosted metric-matched `Bounder Display` Open Sans Condensed Latin WOFF2, then Arial Narrow)
**Body Font:** Avenir Next (with Avenir, Segoe UI, Roboto, Helvetica Neue, Helvetica, Arial, sans-serif)
**Label/Mono Font:** `ui-monospace` (with SF Mono, SFMono-Regular, Menlo, Cascadia Mono, Segoe UI Mono, Consolas, Roboto Mono, Liberation Mono, DejaVu Sans Mono, monospace)

**Character:** Compressed, authoritative headlines set tight like cockpit placards and technical broadsheets, balanced by open humanist prose and crisp tabular monospace telemetry. Self-hosted metric overrides (`ascent-override: 100%`, `descent-override: 36.6%`) keep tight display leading identical across macOS, Windows, and Linux.

### Hierarchy
- **Display** (`760`, `clamp(4rem, 9.3vw, 8.7rem)`, line-height `0.88`, tracking `-0.04em`): Full-bleed homepage hero statement; tightens on mobile (`clamp(3.2rem, 18vw, 6rem)`) with `text-wrap: balance`.
- **Headline** (`750`, `clamp(2.4rem, 5vw, 4.3rem)`, line-height `0.96`, tracking `-0.03em`): Major section statements, simulator hero (`clamp(3.2rem, 6.4vw, 5.8rem)`), and decision receipt outcome (`clamp(2.1rem, 3.2vw, 3.1rem)`).
- **Title** (`700`, `clamp(1.4rem, 2.4vw, 2rem)`, line-height `1.12`, tracking `-0.02em`): Subsection headings, legal/policy `h2` headings (`1.75rem`), and evidence disclosure titles.
- **Body** (`400`, `1rem` / `16px`, line-height `1.6`): Running editorial prose and explanations; legal and policy columns constrain measure to `58ch` (roughly 72 characters in Avenir) with `text-wrap: pretty`.
- **Label** (`700`, `0.68rem` to `0.8rem`, tracking `0.04em` to `0.1em`, uppercase): Navigation links (`0.73rem` desktop, `0.6875rem` mobile), button labels, and receipt and metric field names. Headings stand alone: no eyebrows, kickers or taglines.
- **Code** (`600`, `0.74rem`, line-height `1.5`): Decision reason codes (`civilian_proximity`), policy digests, JSON receipts, and timestamps.

### Named Rules
**The Tabular Telemetry Rule.** All timestamps, step counters, continuity metrics, error codes, and policy dates use `font-variant-numeric: tabular-nums` so columns align cleanly as live or scrubbed evidence updates.

**The Tight-Lead Parity Rule.** Never alter condensed display line-height below `0.88` without verifying punctuation clearance across both native `Avenir Next Condensed` and the `Bounder Display` WOFF2 fallback.

## Layout

Bounder uses a two-measure structural grid anchored by shared outer margins (`calc(100% - 3rem)` minimum gutter):
- **Editorial measure (`1180px`)**: Governs the homepage, contact page, privacy notice, terms, and 404 page. Section headings hold a `720px` column set in behind a `180px` margin, and multi-column grids (`architecture-flow`, `principle-grid`, `application-list`, `continuity-metrics`) separate cells with 1px structural rules rather than card gaps.
- **Workbench measure (`1440px`)**: Governs the standalone simulator page so header, hero, workbench, context band, and footer align on one outer edge. On desktop, `.simulator-grid` pairs the 16:9 3D stage (`minmax(0, 2.35fr)`) beside the Decision Receipt instrument card (`minmax(280px, 1fr)`), keeping both top edges aligned within `2px`. Where the window is at least `760px` tall, the scene stays in view beside an opened receipt.

**Responsive breakpoints (9 declared bands verified by Playwright sweep):**
- `1050px`: Compresses `.simulator-grid` to `minmax(0, 1.6fr) minmax(260px, 1fr)`, gives the guided tour's buttons a row of their own, and moves Fleet filters and Resilience scenarios to 2-column grids.
- `1023px`: Drops the hero's interlock drawing, which no longer fits beside the headline.
- `960px`: Stacks the fault replay's details above its console and shifts policy round-trip step/field strips to 2 columns.
- `900px`: Sets the architecture and principle grids in 2 columns and the continuity figures in 3.
- `760px`: Collapses `.simulator-grid` to 1 column, shifts `.simulator-stage` to `4 / 3` aspect ratio, moves `.scenario-quick` to a 2x2 connected grid, and stacks the two-column layouts of the homepage, contact and policy pages.
- `680px`: Stacks `.site-header` into two rows (wordmark above a single-row 5-link nav that runs to the right screen edge, so all five links fit a 390px phone; narrower widths scroll horizontally with scroll-driven edge fade).
- `560px`: Full-width policy round-trip controls and 1-column round-trip field stacks.
- `420px`: Compact control padding and 1-column resilience event list.
- `360px`: Single-column Fleet filter stack.

**Container queries:** `.simulator-stage` uses `@container stage` to adapt its overlays: the scene's keys appear from `min-width: 640px`, only while the canvas has focus and the pointer can hover; the legend turns compact at `max-width: 700px` and hides at `max-width: 419px`, where `.scene-column` (`@container scene`) moves the same key into the caption below.

## Elevation & Depth

Bounder is **flat and hairline-ruled by default**. Spatial hierarchy comes from surface polarity shifts (Mineral Paper vs. Deep Charcoal Olive), 1px structural rules, and tonal layering (`--paper-card` on light; `--surface-dark-2` and `--surface-dark-3` on dark). Subtle structural framing shadows appear only around primary standalone artifacts (the 3D stage, explainer film, guided-tour banner, and dark evidence console) or as restrained hover elevation on primary buttons and focused skip links. Inside the 3D scene, depth uses a single vertex-coloured atmospheric sky dome and a single instanced soft contact-AO shadow layer so both Standard and Low-Power/shadowless WebGL modes stay visually grounded. The dome travels with the camera, and its horizon is the colour of the fog that the countryside fades into.

### Shadow Vocabulary
- **Artifact Frame** (`box-shadow: 0 24px 60px -22px rgba(17, 19, 15, 0.32), 0 4px 16px -4px rgba(17, 19, 15, 0.14)`): Frames the explainer film as a physical instrument on the page. The 3D stage carries a tighter version (`0 20px 48px -24px`), and the homepage's simulator frame a deeper one (`0 32px 72px -28px`) on its dark ground.
- **Evidence Console** (`box-shadow: 0 22px 52px -28px rgba(17, 19, 15, 0.45)`): Grounds the dark `.evidence-tools` drawer stack below the light simulator workbench.
- **Guided Tour Banner** (`box-shadow: 0 14px 32px -22px rgba(17, 19, 15, 0.28)`): Gently lifts the active lime-tinted `.operator-tour` bar above the workbench grid.
- **Primary Button Hover** (`box-shadow: 0 10px 28px -10px rgba(168, 203, 103, 0.45)`): Subtle luminous lift on hover-capable pointers for `.button-primary`.
- **Skip Link Focus** (`box-shadow: 0 12px 28px -8px rgba(17, 19, 15, 0.35)`): Ensures the fixed keyboard skip link floats cleanly above any hero or dark header on focus.

### Named Rules
**The Flat-By-Default Rule.** Reading surfaces, ledger rows, and form containers sit flat with 1px hairlines; reserve drop shadows exclusively for primary framed artifacts, floating overlays, and interactive hover feedback.

## Shapes

Every structural element in Bounder is **strictly zero-radius (`0px`)**: buttons, scenario rails, receipt cards, inputs, checkboxes, select menus, disclosure rows, and media frames all meet at crisp 90-degree corners. State and hierarchy are carved through:
- **1px hairline borders** (`--line`, `--line-strong`, `--line-light`) that collapse adjacent edges into seamless grids (e.g., `.scenario-quick` connected rail, `.continuity-metrics` dashed dividers).
- **2px to 4px directional top bars** that announce status without colour-washing a whole card (2px Oxide Red on `.status-block`, 3px outcome-coded top rule on `.decision-panel`, 3px inset Lime Signal top bar on selected `.scenario-button`, 4px top bar on `.form-notice`).
- **Survey grid texture** (`72px × 72px` faint Lime Signal hairlines masked into dark sections `.hero-grid`, `.section-dark`, `.cta`, and `.error-page`) echoing calibrated cartographic boundaries.
- **Two deliberate micro-exceptions:** `2px` radius on keyboard keycaps (`.stage-keys kbd`) for tactile key recognition, and `999px` pill geometry strictly on live/recorded feed status badges (`.continuity-state`) so transient telemetry separates visually from permanent structural controls.

## Components

**Component Philosophy:** Crisp, tactile, and zero-radius: square corners, 1px hairline structure, immediate high-contrast state shifts, and restrained motion (`160ms cubic-bezier(0.22, 1, 0.36, 1)`, suppressed under `prefers-reduced-motion`).

### Buttons
- **Shape:** Square zero-radius (`0px`), minimum height `50px` for page CTAs and `46px` for workbench controls (`44px` minimum for toolbar and coarse-pointer targets).
- **Primary:** Lime Signal fill (`#a8cb67`) with Deep Charcoal Olive (`#11130f`) uppercase monospace label (`0.75rem`, weight `700`, `0.85rem 1.35rem` padding). On hover-capable pointers, shifts to Alabaster White (`#ffffff`) with subtle Lime Signal hover shadow and `3px` right-shift on trailing arrows; presses `1px` down on `:active`.
- **Dark Action:** Deep Charcoal Olive (`#11130f`) fill with Alabaster White (`#ffffff`) label on light paper (`.button-dark`, `.sim-play` with Lime Signal label); flips to Lime Signal fill with Deep Charcoal Olive ink on hover.
- **Secondary / Quiet:** `1px` outlined transparent fill (`rgba(255,255,255,0.56)` on dark, `#11130f` on light) with full solid inversion on hover; `.text-link` pairs an uppercase monospace label with a bottom underline rule.

### Chips & Status Badges
- **Decision Code Chip:** Square (`0px`), subtle dark tint (`rgba(17, 19, 15, 0.06)`) with 1px hairline border (`--line`) and monospace `0.74rem` code (`civilian_proximity`).
- **Rule Verdict Badge:** Compact square (`0px`) right-aligned pill inside `.rule-stack` (`0.14rem 0.42rem`, `0.69rem` bold monospace): neutral tint while idle, Cleared Forest tint on pass, solid Held Crimson (`#9b3020`) with white text on failed/held rule, warm amber tint on monitoring.
- **Feed Status Badge:** Pill (`999px`) with live/unavailable dot indicator (`.continuity-state`) and forced-colors `CanvasText` parity.

### Cards / Containers
- **Corner Style:** Zero-radius (`0px`).
- **Background:** Paper Card (`rgba(255, 255, 255, 0.56)`) on Mineral Paper; Graphite Olive (`#181b17`) and Basalt Olive (`#20241e`) inside dark consoles.
- **Shadow Strategy:** Flat by default; see Elevation & Depth for artifact frames.
- **Border:** `1px solid var(--line)` with optional `2px` to `3px` top accent rule.
- **Internal Padding:** `1.4rem` to `1.65rem` on desktop cards, compressing to `1.25rem` to `1.3rem` at narrow breakpoints.

### Inputs / Fields
- **Style:** Minimalist underline fields (`border-bottom: 1px solid #11130f`, transparent background, `0px` radius) for single-line text inputs on `contact.html`, full `1px` boxed frame for `<textarea>`, and Graphite Olive (`#181b17`) `1px`-bordered inputs/selects with custom inline SVG chevrons inside the simulator. Custom `0px` checkbox with inverted `#11130f` checked fill and `clip-path` Lime Signal checkmark.
- **Focus:** Shifts light-surface inputs to Alabaster White (`#ffffff`) with a `3px solid var(--focus-ring)` outline (`2px` offset).
- **Error / Disabled:** `:user-invalid` shifts border to Oxide Red (`#b83d26`); disabled workbench controls drop to muted `#60665a` on transparent ground with `not-allowed` cursor.

### Navigation
- **Desktop Header:** Full-measure bar (`1180px` on editorial pages, `1440px` on simulator) pairing the masked SVG wordmark (`assets/bounder-wordmark.svg`) with five uppercase monospace links (`0.73rem`, `0.06em` tracking, `1.75rem` gap). Hover draws a `1px` Lime Signal bottom rule left-to-right; `[aria-current="page"]` holds the active rule and colour.
- **Mobile (`<= 680px`):** Stacks wordmark above a single-row `44px`-tall nav bar (`0.6875rem`, `0.02em` tracking, `0.55rem` gap) that runs to the right screen edge, so all five links fit a 390px phone without clipping; narrower viewports scroll horizontally with scroll-driven edge fade.

### Decision Receipt Panel
The workbench's primary instrument card (`.decision-panel`): translucent Paper Card surface, 1px hairline border, and a 3px top bar dynamically coded via `:has(.decision-outcome[data-outcome=...])` (Held Crimson for held, Cleared Forest for allowed, Deep Charcoal Olive while loading). Houses the `Decision receipt` title, the line naming who recorded the decision, the oversized condensed verdict headline, monospace code chip, plain-language reason, recessed `Recorded adapter response` box, and a full-width Lime Signal `Inspect receipt evidence +` disclosure toggle revealing the evaluated rule stack and signed receipt fields.

### Evidence Console Disclosures
Dark Deep Charcoal Olive (`#11130f`) accordion stack (`.evidence-tools`) beneath the workbench housing **Fleet evidence**, **Contract inspector**, and **Fault replay**. Each `<details>` header sets a condensed display title, without a subtitle, beside a square `1.75rem` `+ / −` button that inverts to solid Lime Signal when open, revealing tonal dark sub-panels (`#181b17`, `#20241e`), dark thin scrollbars, custom range scrubbers, and recessed JSON `<pre>` blocks.

### 3D Simulator Stage & HUD
Framed `16 / 9` (`4 / 3` below `760px`) interactive architectural maquette (`.simulator-stage`) with `Artifact Frame` shadow, dark frosted-glass status badge (`backdrop-filter: blur(10px)`), a bottom key legend only as wide as its entries, a chip of Lime Signal keycaps that appears while the canvas has focus, and a single-row camera/detail toolbar below. The guided-tour card opens directly above the stage, so a step and its scene share the window. In the scene, marker labels are square dark plates drawn at the stage's own pixel size on the side of the marker away from the aircraft. Switches seamlessly to a full-height white editorial text view (`.scene-explanation`) without nested scrolling when WebGL is absent or Text View is selected.

## Do's and Don'ts

### Do:
- **Do** keep every structural surface, button, input, and disclosure at `0px` border-radius; reserve rounding exclusively for `2px` keycaps and `999px` telemetry status pills.
- **Do** declare `--focus-ring` whenever a container switches between light and dark polarity (`#11130f` on light, `#a8cb67` on dark).
- **Do** wrap all hover-fill rules in `@media (hover: hover)` so touch taps never leave controls stuck in a hover fill.
- **Do** enforce `font-variant-numeric: tabular-nums` on every counter, timestamp, digest index, and metric readout.
- **Do** preserve `forced-colors: active` `CanvasText` overrides on every masked wordmark, status dot, and checkbox tick. A legend swatch keeps the scene's own colour, so the key still matches what it names.
- **Do** restrict media queries to the nine verified breakpoint widths (`1050`, `1023`, `960`, `900`, `760`, `680`, `560`, `420`, `360px`) covered by `tests/browser/site.spec.js`.

### Don't:
- **Don't** use Lime Signal (`#a8cb67`) as text on light paper or as a large page background; its contrast belongs exclusively against Deep Charcoal Olive (`#11130f`).
- **Don't** introduce inline `style=""` attributes, `<style>` blocks, or external CDN fonts/scripts; strict meta CSP and self-hosted asset discipline forbid them.
- **Don't** add drop shadows to routine ledger cards, form rows, or interior text blocks; use 1px hairlines and tonal shifts instead.
- **Don't** redefine `--caution` (`#efc178`) in multiple files or drift `--ink` / `--signal` away from `assets/bounder-mark.svg`.
- **Don't** colour idle, loading, or unavailable verification states with green pass or red fail hues; reserve outcome colours strictly for evaluated receipts.
- **Don't** ship autonomous animations without a `prefers-reduced-motion: reduce` off-switch that leaves the resting state composed and legible.
