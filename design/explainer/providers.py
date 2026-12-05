"""Task-scoped OpenRouter generation, recoverable receipts and spend reservations."""
import base64
import fcntl
import hashlib
import json
import pathlib
import subprocess
import time
import wave

import requests

ROOT = pathlib.Path(__file__).resolve().parent
RECEIPTS = ROOT / "receipts"
OUTPUT = ROOT / "output"
REFERENCES = ROOT / "references"
BASE = "https://openrouter.ai/api/v1"
CEILING = 100.0


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2))
    temporary.replace(path)


def session():
    key = subprocess.run(
        ["security", "find-generic-password", "-s", "openrouter", "-a", "api-key", "-w"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    result = requests.Session()
    result.headers.update({"Authorization": "Bearer " + key})
    return result


def ledger_update(name, entry=None):
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    with (RECEIPTS / "budget.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = RECEIPTS / "budget.json"
        ledger = json.loads(path.read_text()) if path.exists() else {"ceiling_usd": CEILING, "requests": {}}
        if entry is not None:
            ledger["requests"][name] = entry
            save(path, ledger)
        return ledger


def reserve(name, payload, maximum):
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    with (RECEIPTS / "budget.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = RECEIPTS / "budget.json"
        ledger = json.loads(path.read_text()) if path.exists() else {"ceiling_usd": CEILING, "requests": {}}
        if name in ledger["requests"]:
            raise RuntimeError(f"{name} already has a receipt; reconcile it instead of resubmitting")
        committed = sum(x.get("cost_usd") if x.get("cost_usd") is not None else x["reserved_usd"] for x in ledger["requests"].values())
        if committed + maximum > CEILING:
            raise RuntimeError("Task spending ceiling would be exceeded")
        entry = {"state": "reserved", "reserved_usd": maximum, "cost_usd": None,
                 "model": payload["model"], "request_sha256": hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest(),
                 "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        ledger["requests"][name] = entry
        save(path, ledger)
        return entry


def generate(name, endpoint, payload, maximum, kind):
    client = session()
    limits = client.get(BASE + "/key", timeout=45)
    limits.raise_for_status()
    remaining = limits.json()["data"].get("limit_remaining")
    if remaining is not None and remaining < maximum:
        raise RuntimeError("Key's remaining credit limit cannot cover this reservation")
    entry = reserve(name, payload, maximum)
    save(RECEIPTS / (name + ".request.json"), payload)
    try:
        response = client.post(BASE + endpoint, json=payload, timeout=(30, 360))
    except requests.RequestException as error:
        entry["state"] = "submission_uncertain"
        ledger_update(name, entry)
        raise RuntimeError(f"{name}: submission uncertain, do not repeat") from error
    entry.update({"http_status": response.status_code, "generation_id": response.headers.get("X-Generation-Id"),
                  "content_type": response.headers.get("Content-Type")})
    ledger_update(name, entry)
    if response.status_code >= 400:
        save(RECEIPTS / (name + ".error.json"), response.json())
        entry["state"] = "rejected"
        if response.status_code in (400, 401, 402, 404, 422):
            entry["cost_usd"] = 0.0
        ledger_update(name, entry)
        raise RuntimeError(f"{name}: HTTP {response.status_code}; see error receipt")
    if kind == "speech":
        if "audio/pcm" not in entry["content_type"]:
            raise RuntimeError("Expected documented 24kHz mono signed-16-bit PCM")
        raw = OUTPUT / (name + ".pcm")
        raw.write_bytes(response.content)
        with wave.open(str(OUTPUT / (name + ".wav")), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(24000)
            out.writeframes(response.content)
        entry["audio_sha256"] = hashlib.sha256(response.content).hexdigest()
    else:
        data = response.json()
        if kind == "image":
            for i, asset in enumerate(data["data"]):
                (REFERENCES / f"{name}-{i}.png").write_bytes(base64.b64decode(asset["b64_json"]))
                asset.pop("b64_json")
        save(RECEIPTS / (name + ".response.json"), data)
        entry["cost_usd"] = data.get("usage", {}).get("cost")
        if kind == "video":
            entry["job_id"] = data["id"]
            entry["state"] = "submitted"
            ledger_update(name, entry)
            return data
    entry["state"] = "completed"
    if entry.get("generation_id") and entry.get("cost_usd") is None:
        billing = client.get(BASE + "/generation", params={"id": entry["generation_id"]}, timeout=45)
        if billing.ok:
            receipt = billing.json()["data"]
            save(RECEIPTS / (name + ".billing.json"), receipt)
            entry["cost_usd"] = receipt.get("total_cost")
    ledger_update(name, entry)
    print(name, entry["state"], "cost", entry.get("cost_usd"), flush=True)
    return entry


def reference(path):
    return {"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode()}}


def poll_video(name):
    entry = ledger_update(name)["requests"][name]
    client = session()
    job = entry["job_id"]
    while True:
        response = client.get(BASE + "/videos/" + job, timeout=60)
        response.raise_for_status()
        data = response.json()
        save(RECEIPTS / (name + ".status.json"), data)
        status = data.get("status")
        if status in ("completed", "failed", "cancelled"):
            break
        time.sleep(15)
    entry["state"] = status
    entry["cost_usd"] = data.get("usage", {}).get("cost")
    ledger_update(name, entry)
    if status != "completed":
        raise RuntimeError(f"{name}: {status}; see status receipt")
    content = client.get(BASE + "/videos/" + job + "/content", params={"index": 0}, timeout=180)
    content.raise_for_status()
    (OUTPUT / (name + ".mp4")).write_bytes(content.content)
    print(name, status, "cost", entry["cost_usd"], flush=True)


if __name__ == "__main__":
    import sys
    script = json.loads((ROOT / "script.json").read_text())
    if sys.argv[1] == "sample":
        generate("narration-sample", "/audio/speech", {
            "model": "google/gemini-3.8-flash-tts", "voice": "Sadaltager", "response_format": "pcm",
            "input": script["scenes"][0]["narration"],
            "provider": {"options": {"google-ai-studio": {"speech_metadata": {"style": script["voice_style"]}}}},
        }, 0.5, "speech")
    elif sys.argv[1] == "hero":
        generate("plaza-master", "/images", {
            "model": "openai/gpt-image-2.5-sunburst", "n": 1, "aspect_ratio": "16:9", "quality": "high", "output_format": "png",
            "prompt": "Create the master keyframe for a premium university-level Bounder explainer, 16:9 cinematic environmental photography. A single elegant graphite civilian quadcopter with four clearly defined arms and propellers hovers above a contemporary European urban plaza at blue hour, distant pedestrians walking naturally below, warm windows, trees and pale stone. Physically plausible compact drone, peaceful civic setting. Drone in the right upper third, medium-wide view from rooftop height, foreground subtle out-of-focus architectural edge, fine atmospheric depth, subtle warm highlights against deep charcoal shadows, restrained natural colour. Beautiful composed real-world texture and photographic lighting, no fantasy neon, no sci-fi city, no weapons, no lettering, no logos, no UI, no diagram, no border. Leave dark quiet negative space on the left for separately typeset titles. This is an illustrative architectural scene, not documentary evidence.",
        }, 3.0, "image")
    elif sys.argv[1] == "narration":
        generate("narration", "/audio/speech", {
            "model": "google/gemini-3.8-flash-tts", "voice": "Sadaltager", "response_format": "pcm",
            "input": "\n\n".join(s["narration"] for s in script["scenes"]),
            "provider": {"options": {"google-ai-studio": {"speech_metadata": {"style": script["voice_style"]}}}},
        }, 0.5, "speech")
    elif sys.argv[1] == "robot":
        generate("workcell-master", "/images", {
            "model": "openai/gpt-image-2.5-sunburst", "n": 1, "aspect_ratio": "16:9", "quality": "high", "output_format": "png",
            "input_references": [reference(REFERENCES / "plaza-master-0.png")],
            "prompt": "A second keyframe in the same elegant photographic film as the reference, consistent charcoal, pale stone, warm natural highlights and quiet atmosphere. Peaceful contemporary engineering laboratory at dusk, one graphite collaborative robotic arm on a precision workbench, holding a small blank pale ceramic cylinder securely in a simple two-finger gripper, suspended motionless over a soft tray. A researcher in the distant background observes through glass, hands away from the mechanism. Wide cinematic side-on composition, arm in right half, dark quiet negative space on left, physically plausible industrial joints and one intact object, fine shallow depth of field and subtle reflections, realistic matte metal. No weapons, no brand, no writing, no sci-fi holograms, no projected UI. Beautiful understated art direction. This is an illustrative architecture scene, not proof of a working Bounder installation.",
        }, 3.0, "image")
    elif sys.argv[1] == "closing":
        generate("plaza-close", "/images", {
            "model": "openai/gpt-image-2.5-sunburst", "n": 1, "aspect_ratio": "16:9", "quality": "high", "output_format": "png",
            "input_references": [reference(REFERENCES / "plaza-master-0.png")],
            "prompt": "Use the provided reference as an exact drone and architectural identity lock. Closing shot of the same film, same graphite four-arm quadcopter and exactly the same peaceful European plaza at blue hour. Wider view, camera slightly lower, drone in upper right third with the same anatomy, same warm windows and pale stone landmarks, richer dark negative space over the left two thirds. Quiet elegant photographic composition, delicate atmospheric depth, plausible propellers and stable proportions. No text, UI, borders, logos, fantasy neon, weapons or new buildings. This will support a separately composited Bounder wordmark.",
        }, 3.0, "image")
    elif sys.argv[1] == "asr-sample":
        generate("sample-transcription", "/audio/transcriptions", {
            "model": "openai/whisper-1", "input_audio": {"data": base64.b64encode((OUTPUT / "narration-sample.wav").read_bytes()).decode(), "format": "wav"},
            "response_format": "verbose_json", "timestamp_granularities": ["word", "segment"], "language": "en",
        }, 0.1, "transcription")
    elif sys.argv[1] == "review-sample":
        generate("sample-performance-review", "/chat/completions", {
            "model": "google/gemini-3.8-flash", "max_tokens": 1800,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": "Assess the attached actual narration audio against this brief: an engaging British university professor, warm and thoughtful with connected explanatory sentences, lucid emphasis, no clipped advertising cadence or melodrama. Transcribe what you hear, assess diction, prosody, pacing, artifacts and emotional delivery. Cite audible specifics. Identify blocking defects only. Give Accept or Revise with a short reason. Do not infer quality from this prompt or filename. Approved words: " + script["scenes"][0]["narration"]},
                {"type": "input_audio", "input_audio": {"data": base64.b64encode((OUTPUT / "narration-sample.wav").read_bytes()).decode(), "format": "wav"}},
            ]}],
        }, 0.2, "text")
    elif sys.argv[1] == "asr":
        generate("narration-transcription", "/audio/transcriptions", {
            "model": "openai/whisper-1", "input_audio": {"data": base64.b64encode((OUTPUT / "narration.wav").read_bytes()).decode(), "format": "wav"},
            "response_format": "verbose_json", "timestamp_granularities": ["word", "segment"], "language": "en",
        }, 0.1, "transcription")
    elif sys.argv[1] == "review-animatic":
        generate("animatic-review", "/chat/completions", {
            "model": "google/gemini-3.8-flash", "max_tokens": 2400,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": "Review this actual two-minute still animatic, made with the commissioning assistant's input, for a Bounder architectural explainer. It is a planning artifact, not the finished film. Brief: warm university-professor delivery, naturally connected sentences; clear sequence from human intent to signed device-bound policy, local Guardian, device adapter, offline expiry and signed evidence. Simulation-only, no certified hardware claim. Check actual audio wording, pronunciation of Creed Space Fleet, pacing and scene-to-narration alignment. Chapter 7 currently has a deliberately blank UI placeholder; an actual captured public laboratory will replace it, and movement will be added to the other scenes. Ignore missing final polish or music, but flag any other blocking defect with timestamps. Conclude whether its cinematic reference shots are ready to animate. Report uncertain observations honestly. Approved narration: " + " ".join(s["narration"] for s in script["scenes"])},
                {"type": "video_url", "video_url": {"url": "data:video/mp4;base64," + base64.b64encode((OUTPUT / "bounder-animatic.mp4").read_bytes()).decode()}, "processing": "static"},
            ]}],
        }, 0.5, "text")
    elif sys.argv[1] == "billing":
        client=session()
        for name,entry in ledger_update("unused")["requests"].items():
            if entry.get("cost_usd") is None and entry.get("generation_id"):
                result=client.get(BASE+"/generation",params={"id":entry["generation_id"]},timeout=45)
                if result.ok:
                    bill=result.json()["data"];save(RECEIPTS/(name+".billing.json"),bill)
                    entry["cost_usd"]=bill.get("total_cost");ledger_update(name,entry)
                print(name,"billing status",result.status_code,"cost",entry.get("cost_usd"))
        ledger=ledger_update("unused")["requests"]
        print("Known billed:",sum(e.get("cost_usd") or 0 for e in ledger.values()))
        print("Unknown reserved:",sum(e["reserved_usd"] for e in ledger.values() if e.get("cost_usd") is None))
    elif sys.argv[1] == "asr-final":
        media=OUTPUT/"review-audio.wav"
        tag=hashlib.sha256(media.read_bytes()).hexdigest()[:10]
        generate("final-transcription-"+tag,"/audio/transcriptions",{
            "model":"openai/whisper-1","input_audio":{"data":base64.b64encode(media.read_bytes()).decode(),"format":"wav"},
            "response_format":"verbose_json","timestamp_granularities":["word","segment"],"language":"en",
        },0.1,"transcription")
    elif sys.argv[1] == "review-final":
        media=OUTPUT/"review-video.mp4"
        tag=hashlib.sha256(media.read_bytes()).hexdigest()[:10]
        generate("final-critic-"+tag+("-complete" if len(sys.argv)>2 else ""),"/chat/completions",{
            "model":"google/gemini-3.8-flash","max_tokens":8000,
            "messages":[{"role":"user","content":[
                {"type":"text","text":"Return only120-200 words and no numerical ratings. Give factual observations, any uncertainty, and blocking defects. Judge the finished scored export against the complete brief. The required instrumental music is now present; assess its restraint, development, ducking beneath speech and resolved outro. Review this actual two-minute Bounder explainer, produced with the commissioning assistant's input. This is the finite final-quality gate, not a promotional evaluation. Inspect the actual picture, movement and audio. Brief: a coherent charcoal/paper/lime branded film, legible restrained technical graphics, continuous warm university-professor narration, consistent dusk drone and laboratory identity, exact 16:9 two-minute architecture story. Product is simulation-only. Evidence/telemetry grants no actuator permission; Guardian evaluates locally. The decision-receipt card in chapter6 was repaired after root caught a clipped bottom row. At about78s, quote the three visible row labels and values and check that every row is fully within the paper card. Do not assume a repair succeeded. Check all eight scenes and every cut at 16.63,28.60,41.10,55.67,70.50,84.10,99.33 seconds, cinematic motion for morphing/flicker, blank regions, typography, caption placement and synchronization, intelligibility, audio artifacts and any music masking. Distinguish observations from uncertain inferences. Cite timestamps for defects. If no music is audible, flag the missing soundtrack. Check for unwanted singing, speech or vocal-like elements in the score and masking of the professor narration. Transcribe any disputed words, especially Creed Space Fleet. Give Accept or Revise, list only defects that invalidate the brief; do not propose extra features. This review proxy preserves the actual complete exported audio but uses reduced video resolution; root separately inspects full-resolution frames and decodes the full master. Approved speech: "+" ".join(x["narration"] for x in script["scenes"])},
                {"type":"video_url","video_url":{"url":"data:video/mp4;base64,"+base64.b64encode(media.read_bytes()).decode()},"processing":"static"},
            ]}],
        },0.5,"text")
    elif sys.argv[1] in ("video-open", "video-robot", "video-close"):
        verdict = RECEIPTS / "animatic-acceptance.json"
        if not verdict.exists() or not json.loads(verdict.read_text()).get("cinematic_generation_accepted"):
            raise RuntimeError("Animatic review/acceptance must precede motion generation")
        which = sys.argv[1]
        asset = {"video-open": "plaza-master-0.png", "video-robot": "workcell-master-0.png", "video-close": "plaza-close-0.png"}[which]
        prompts = {
            "video-open": "Eight-second cinematic architectural illustration. Preserve the exact reference drone, four-arm anatomy, lens, buildings, dusk colour and plaza. An extremely slow, smooth lateral camera drift reveals parallax in the rooftop edge and distant architecture; the drone hovers steadily with small plausible position corrections and natural propeller motion. Distant pedestrians walk calmly. Keep drone size nearly constant. Peaceful civilian environment, realistic fine texture, restrained photography, no new objects, no text, no overlays, no logos, no dramatic swoop or morphing. Silent footage.",
            "video-robot": "Eight-second cinematic architectural illustration. Preserve this exact graphite robotic arm, joints, two-finger gripper, ceramic cylinder, researcher and laboratory. A slow precise lateral dolly creates restrained parallax while the arm securely holds the cylinder motionless above the tray. The distant researcher shifts weight naturally, with hands away from the mechanism. This is a composed explanatory shot, not footage of a validated Bounder installation. Physically plausible anatomy, stable object, realistic warm dusk light. No object release, no contact with the person, no extra limbs, no text, no UI, no logos. Silent footage.",
            "video-close": "Eight-second closing cinematic illustration in exactly the same plaza, with this exact four-arm graphite drone and photographic blue-hour identity. A gentle camera pull-back makes the city feel spacious while the drone maintains a stable hover in the upper right. Restrained natural motion in distant pedestrians and propellers. Keep dark quiet space on the left. End with a calm settled composition. No text or graphics, no changed drone anatomy, no new buildings, no fantasy illumination. Silent footage.",
        }
        frame = reference(REFERENCES / asset)
        frame["frame_type"] = "first_frame"
        generate(which, "/videos", {
            "model": "bytedance/seedance-2.5" if which == "video-robot" else "google/veo-3.1",
            "prompt": prompts[which], "duration": 8, "aspect_ratio": "16:9",
            "resolution": "720p" if which == "video-robot" else "1080p", "generate_audio": False,
            "frame_images": [frame],
        }, 5.0 if which == "video-robot" else 2.0, "video")
        poll_video(which)
