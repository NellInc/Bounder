# Bounder explainer production

A new 16:9, two-minute film, published in Bounder v1.2.8 at https://www.bounder.io/#explainer. Exact served bytes, responsive native playback, captions and transcript were verified on 2026-10-03. Publication evidence is retained in `receipts/publication-v1.2.8/`.

## Creative brief

Narrate like an engaging university professor, with connected explanatory sentences, British diction, thoughtful warmth and lucid emphasis. Avoid clipped promotional cadence, exaggerated delivery and decorative numbers. The visual sequence follows explicit intent through protective policy, local evaluation, bounded platform response and inspectable evidence. Bounder is simulation-only.

The existing charcoal, paper and lime identity grounds deterministic typography and diagrams. Sunburst keyframes lock the civilian drone, dusk plaza and laboratory references. Veo supplies environmental motion; Seedance supplies the laboratory camera shot. An actual browser capture represents the public verification laboratory.

## Production sources

- `script.json`: narration, visual beats and current repository grounding.
- `providers.py`: authorized OpenRouter API requests, reservations, recoverable job IDs, Gemini expressive speech metadata, measured Whisper timestamps and actual-media criticism.
- `manim_authority.py`: geometrically nested authority scopes.
- `motion-canvas/`: local Guardian input and bounded-response animation.
- `composition.html`: Hyperframes/GSAP picture composition.
- `prepare_media.py`: isolated media preparation.
- `music.py`: retained ElevenLabs predecessor generation. The current soundtrack is an original Suno v6 instrumental, generated under the existing Pro account and downloaded through official controls; `receipts/suno-generation.json` records the request and unchanged downloads.
- `burn_captions.py`: measured-timing transparent PNG/alpha-strip burn, compatible with the installed FFmpeg build without libass.
- `captions.py`: script spelling reconciled with genuine measured word spans, readable phrase grouping and hash receipts.
- `assemble.py`: editable OpenTimelineIO picture/audio tracks, exact frame cuts, two-pass loudness normalization and ffmpeg exports.
- `preview.mjs`: finite scene and transition-frame capture with explicit browser/server cleanup.

The installed `video-script-planning`, `video-expressive-tts`, `video-captions` and `video-quality-critic` skills are reused. Emotion is supplied in TTS provider metadata, separate from verbatim speech. Caption timestamps derive from actual narration, never estimated word counts. No stock clips were needed; Creative Commons retrieval remains an optional editorial path requiring per-clip licence evidence.

## Reproduction

The unused Python environment at `tmp/explainer-tools/python` was retired during authorized storage cleanup. Recreate it with the retained interpreter configuration and exact41-version freeze in `receipts/python-environment-freeze-20261003.txt`; the cleanup receipt records every retired path. The inactive Hyperframes, Motion Canvas and Vite dependency installation was retired on 2026-10-04. Its exact `package.json` and lockfile remain in ignored `tmp/explainer-tools/render`; reinstall there with `npm ci`, then apply the retained `receipts/hyperframes-no-orphan-cleanup-0.8.111.patch` from that directory before using the guarded wrapper. The wrapper refuses an unguarded installation. The website dependency tree is unchanged. See the production plan for authority and current status.

1. Render the Manim source with its documented command.
2. Run `motion-canvas/render.mjs` to export Guardian motion.
3. Prepare media and copy `composition.html` into `output/hyperframes/index.html`.
4. Run Hyperframes lint and render with one worker, existing Chromium, telemetry disabled and strict readiness, using `render_hyperframes.sh`. Its dependency guard prevents global orphan cleanup.
5. Build captions from the retained actual-audio ASR.
6. Generate music only within the recorded account authorization. Nell expressly authorized Suno; this task used existing Pro credits and download allocation, with no purchase or plan change. Prepare the retained official download with `ffmpeg -i output/suno-original.wav -af "volume=-3.8dB,apad,atrim=duration=120" -ar 48000 -ac 2 -c:a pcm_s24le output/score.wav`, running from this production directory. The original is unchanged, its timing is preserved and its119.6-second natural ending receives0.4 seconds of tail padding. Preparation hashes, gain and final ducking are recorded in `output/score-preparation.json`.
7. Run `assemble.py`, which writes and reads the OTIO timeline to execute the edit. The scene cache and verified caption picture can be reused for sound-only remixes; hashes must match before reuse.
8. Verify the complete decoded export, final-audio transcription, full-resolution scene/transition frames, actual-media critic response, loudness and caption hashes.

Generated media, references and billing receipts are ignored. Credentials are read from macOS Keychain at the point of use and never saved in files. Publication remains separate from local production. The current original Suno Pro generation and official allocated download support commercial soundtrack use under the [current Suno terms](https://suno.com/terms); copyright protection, uniqueness and third-party non-infringement are not guaranteed. See `receipts/suno-rights-review.json`. The earlier ElevenLabs export and its unresolved promotional-licensing evidence remain preserved under `output/revisions/`; that restriction is historical, rather than the active soundtrack's contractual pathway.

## Authority-layer correction

Chapter2 trims only the blank Manim canvas margins and uses explicit title/footer stacking. The current edit overrides that359-frame chapter, preserves the other seven authored clips, copies the accepted AAC unchanged and reburns captions. `output/scene-generation.json` records the source/render override; `output/layer-fix-receipt.json` binds current acceptance. The versioned `output/bounder-layer-fixed-captioned.mp4` preview points to the current verified export.
