# Music provider contracts for the Bounder explainer

Checked 2026-10-02 against public primary sources. Research only: no credentials, paid requests, account changes, browser instances or generation. Actual account plan, accepted licence, balance and generation cost are root execution evidence.

## ElevenLabs Music v2.5 API and price

The official compose endpoint accepts `model_id: "music_v2_5"`; default remains `music_v1`, so select v2.5 explicitly. POST `https://api.elevenlabs.io/v1/music`, `xi-api-key`, JSON `prompt`, `music_length_ms`, `force_instrumental: true`. The schema supports 3,000 to 600,000 ms, but product/pricing copy states five minutes. The intended 120-second bed fits either published bound. Prompt and composition_plan are mutually exclusive. Response is generated audio bytes. `output_format=auto` uses mp3_48000_192 for v2 models.

Source: [official compose API](https://elevenlabs.io/docs/api-reference/music/compose).

Current ElevenAPI pricing lists Eleven Music at $0.15 per generated minute, with commercial licensing advertised on Starter+ plans. A 120-second generation therefore has a listed usage estimate of $0.30, excluding subscriptions, taxes, plan-specific or additional costs. This is an estimate from the public price, not proof of the account's charged price. Retain generation ID, account usage delta and billing evidence. Source: [ElevenAPI pricing](https://elevenlabs.io/pricing/api).

## Rights and plan distinctions

The current model-specific terms cover v1/v2 families and related subversions. Free/Starter/Creator/Pro eligibility is individual-only; Scale covers entities below ten employees, Business below fifty. Self-serve media rights exclude film, TV, radio and Studio Games; full Enterprise Music removes those exclusions. Paid self-serve tiers do not require attribution. Starter does not allow distribution on third-party music-streaming platforms, which is separately defined from media use. Source: [binding model-specific terms](https://elevenlabs.io/eleven-music-model-specific-terms).

The official capabilities page explicitly lists advertisements, podcasts and social-media videos as commercial uses, subject to the plan terms. This supports treating a web product explainer as online promotional media rather than automatically equating every MP4 with excluded film. That classification is an inference, not an account-specific licence determination. Source: [music capabilities](https://elevenlabs.io/docs/overview/capabilities/music).

**Material unresolved conflict:** the current ElevenCreative FAQ says Eleven Music needs an additional licence for marketing campaigns, advertising, film, TV, games and enterprise distribution. Ordinary paid API access alone cannot prove this promotional use is covered. Confirm the account's applicable licence or obtain provider clarification before public promotional release. Local review assembly can be kept distinct from publication clearance. Source: [ElevenCreative FAQ, commercial use](https://elevenlabs.io/creative).

The September v2.5 announcement makes broader ownership/commercial statements for ElevenMusic, including Free with credit. It also distinguishes ElevenMusic from availability in ElevenCreative/API. Do not transplant the consumer product's free-plan promises onto an API licence or ignore the narrower terms/FAQ. Source: [v2.5 release announcement](https://elevenlabs.io/blog/music-v2-5-model).

Music Service Terms prohibit artist/songwriter names, song/album titles, label/publisher names and recognisable lyric references in prompts; known/likely infringing output and misleading artist impersonation remain prohibited. Terms disclaim non-infringement warranties and output exclusivity. Use original descriptive genre, tempo, instrumentation and mood language, with no copyrighted audio reference for this bed. [Music Service Terms](https://elevenlabs.io/music-terms).

## Genuine OpenRouter music fallback

**Confirmed listed music-generation model:** `google/lyria-3-pro-preview` generates full-length musical arrangements, 48 kHz stereo, with text/image input and text/audio output. Listed price is $0.08/song. This is a genuine music model, not TTS relabelled as music. [Current OpenRouter model page](https://openrouter.ai/google/lyria-3-pro-preview), [official audio model collection](https://openrouter.ai/collections/audio-models).

`google/lyria-3-clip-preview` is also listed, priced $0.04 per 30-second clip; it is less suitable for one coherent two-minute score. [Official comparison](https://openrouter.ai/compare/google/lyria-3-clip-preview/google/lyria-3-pro-preview).

OpenRouter audio-output contract uses POST `/api/v1/chat/completions`, `messages`, `modalities: ["text", "audio"]`, `audio` configuration and `stream: true`; audio arrives incrementally in `choices[].delta.audio.data`. The generic documentation's speech voice examples must not be assumed necessary or accepted by Lyria. Validate exact model-supported parameters and account availability before spending. [OpenRouter audio contract](https://openrouter.ai/docs/guides/overview/multimodal/audio).

Google's current direct Gemini music guide now documents Lyria 3.5 for full-length generation, while OpenRouter still lists Lyria 3 Pro Preview. Model-version parity and routing are therefore unverified, not inferred from a direct Google model name. [Google music guide](https://ai.google.dev/gemini-api/docs/music-generation).

Google's Gemini API terms state Google does not claim generated-content ownership and leave lawful use and attribution obligations with the user. This alone does not establish all OpenRouter/provider commercial-use terms or indemnity for a fallback. No account-specific Lyria rights determination was made. [Google API terms](https://ai.google.dev/gemini-api/terms).

## Historical ElevenLabs recommendation and remaining proof

Use the requested ElevenLabs v2.5 model with an original instrumental prompt for the local review master. Record exact tier and licence at generation time. Keep public promotional clearance unresolved unless the additional-licence conflict is resolved by applicable account terms or provider confirmation. OpenRouter Lyria is a real technical fallback; it remains a change of requested provider and requires its own rights/routing preflight. No fallback was invoked in this research lane.

## Current soundtrack: Suno, authorized 2026-10-02

Nell subsequently authorized Suno. One original instrumental batch was created under her existing Pro account; the selected output was obtained through official Download / Unlock & Download controls. Root checked the paid plan, remaining download allocation and unchanged local WAV/M4A hashes. No purchase, subscription change, remix, artist imitation or third-party audio upload was involved. The current score uses that download; the ElevenLabs predecessor and its unresolved promotional-licensing evidence are preserved separately.

The [current Suno terms](https://suno.com/terms), effective September 3,2026, permit commercial use of eligible output obtained through an approved allocated download. Incidental mixing and format conversion are permitted; deliberate concealment of provenance is prohibited. Copyright protection, uniqueness and third-party clearance are not guaranteed. This supports the recorded soundtrack use, without authorizing publication. Evidence and limits: `receipts/suno-rights-review.json` and `receipts/suno-rights-notes.md`.
