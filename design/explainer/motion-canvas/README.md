# Local Guardian, scene 04

A twelve-second silent architecture animation for the Bounder explainer. Ink, paper and lime match the film brief. All evidence inputs end at the Guardian. Only the bounded result crosses the adapter boundary.

## Run

Use the isolated dependency installation, without adding website dependencies:

```sh
cd /Users/nellwatson/Documents/GitHub/Bounder/design/explainer/motion-canvas
ln -s ../../../tmp/explainer-tools/render/node_modules node_modules
../../../tmp/explainer-tools/render/node_modules/.bin/vite --config vite.config.ts
```

Open `http://127.0.0.1:9014/`. The checked-in project metadata selects **1920 × 1080**, **30 fps**, **0–12 seconds**, and the FFmpeg MP4 exporter. Open the Video Settings panel and render. The Vite configuration enables the FFmpeg exporter. No audio is included. The first frame intentionally begins at black; the title and architecture fade into place. Frame 258 onward is the fully settled architecture.

The source uses Arial with no network font fetch. The narration and final compositor supply the continuing context. Output is ignored and should be copied into the root production output only after visual acceptance.

## Claim boundary

This diagram depicts the simulation architecture. It grants no actuator authority, certifies no physical response, and connects no observational telemetry to the adapter command path. Source: `guides/INTEGRATION.md`, local evaluation, platform adapters and fail-safe invariants.

## Programmatic render

The following command owns one temporary Chromium browser and a local Vite server, and closes both in `finally`. Coordinate with any other automation browser before running it:

```sh
node /Users/nellwatson/Documents/GitHub/Bounder/design/explainer/motion-canvas/render.mjs
```

The command loads `render.html`, calls `window.renderGuardian()` and writes `output/guardian-local.mp4` plus `output/render-receipt.json`. Success requires the Motion Canvas `onFinished` result to be `RendererResult.Success`, no error-level project logs, and a non-empty output file. The root must separately verify encoded duration, frame count, absence of audio and visual acceptance.
