"""Low-cost still animatic. Final-audio word timings determine scene boundaries."""
import hashlib
import json
import pathlib
import subprocess
import wave

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / "output"
REF = ROOT / "references"
INK = "#11130f"
PAPER = "#e9ece6"
LIME = "#c9ff57"
FONT = "/System/Library/Fonts/Avenir Next Condensed.ttc"


def text(draw, xy, value, size=58, color=PAPER, index=5):
    draw.text(xy, value, fill=color, font=ImageFont.truetype(FONT, size, index=index))


def wrapped(draw, xy, value, width=750, size=100):
    font = ImageFont.truetype(FONT, size, index=0)
    words = value.split()
    line = ""
    y = xy[1]
    for word in words:
        trial = (line + " " + word).strip()
        if line and draw.textlength(trial, font=font) > width:
            draw.text((xy[0], y), line, fill=PAPER, font=font)
            y += size * 1.05
            line = word
        else:
            line = trial
    draw.text((xy[0], y), line, fill=PAPER, font=font)


def background(name=None):
    if not name:
        return Image.new("RGB", (1920, 1080), INK)
    im = Image.open(REF / name).convert("RGB").resize((1920, 1080))
    shade = Image.new("RGBA", im.size)
    d = ImageDraw.Draw(shade)
    for x in range(1920):
        opacity = int(210 * max(0, 1 - x / 1400))
        d.line((x, 0, x, 1080), fill=(17, 19, 15, opacity))
    return Image.alpha_composite(im.convert("RGBA"), shade).convert("RGB")


def make_frames():
    script = json.loads((ROOT / "script.json").read_text())
    names = ["plaza-master-0.png", None, None, "workcell-master-0.png", None, None,
             "laboratory.png" if (REF / "laboratory.png").exists() else None, "plaza-close-0.png"]
    frames = []
    for i, scene in enumerate(script["scenes"]):
        im = background(names[i])
        d = ImageDraw.Draw(im)
        text(d, (90, 70), "BOUNDER", 38, LIME, 0)
        text(d, (90, 128), "A BOUNDARY FOR PHYSICAL ACTION", 22)
        if i in (0, 3, 7):
            wrapped(d, (90, 630), scene["headline"])
            if i == 7:
                text(d, (94, 940), "bounder.io", 44, LIME)
        else:
            wrapped(d, (90, 235), scene["headline"], 1600, 88)
        if i == 1:
            for bounds, label, pos in [((230, 480, 1690, 940), "Organisation", (280, 500)),
                                        ((490, 600, 1430, 920), "Mission", (540, 620)),
                                        ((735, 740, 1185, 900), "Device", (785, 765))]:
                d.rounded_rectangle(bounds, 16, outline=LIME, width=3)
                text(d, pos, label, 42)
        elif i == 2:
            for x, label, detail in [(135, "Authenticity", "Signed bytes"), (710, "Recipient", "Device binding"), (1285, "Validity", "Current permission")]:
                d.rounded_rectangle((x, 535, x + 500, 850), 20, outline=LIME, width=3)
                text(d, (x + 35, 605), label, 60)
                text(d, (x + 35, 720), detail, 35)
        elif i == 4:
            text(d, (250, 580), "Fleet", 50)
            d.line((445, 620, 825, 620), fill="#606858", width=3)
            text(d, (495, 660), "Audit unavailable", 32)
            d.ellipse((930, 450, 1360, 880), outline=LIME, width=4)
            text(d, (1015, 595), "Guardian", 54)
            text(d, (1025, 685), "Local decision", 32)
            text(d, (1400, 610), "Device", 45)
            d.line((1360, 655, 1585, 655), fill=LIME, width=3)
        elif i == 5:
            for j, label in enumerate(("Request", "Verified policy", "Outcome")):
                x = 125 + 585 * j
                d.rounded_rectangle((x, 560, x + 470, 825), 18, outline=LIME, width=3)
                text(d, (x + 35, 650), label, 52)
                if j < 2:
                    d.line((x + 470, 695, x + 585, 695), fill=PAPER, width=2)
            text(d, (130, 910), "Signed receipt", 38, LIME)
        elif i == 6:
            d.rounded_rectangle((85, 890, 465, 972), 12, fill=INK, outline=LIME, width=2)
            text(d, (115, 898), "Simulation-only", 45)
        frame = OUT / f"animatic-{i:02}.png"
        im.save(frame)
        frames.append(frame)
    return frames


def build():
    frames = make_frames()
    script = json.loads((ROOT / "script.json").read_text())
    asr = json.loads((ROOT / "receipts/narration-transcription.response.json").read_text())
    words = asr["words"]
    # Unique scene-opening phrases are matched to measured ASR words, not
    # distributed by script word counts. Spelling/punctuation is immaterial.
    import re
    clean = lambda value: "".join(re.findall("[a-z]+", value.lower()))
    keys = [clean(w["word"]) for w in words]
    starts = [0.0]
    cursor = 0
    for scene in script["scenes"][1:]:
        phrase = [clean(w) for w in scene["narration"].split()[:3]]
        found = next(i for i in range(cursor + 1, len(keys) - 3) if keys[i:i + 3] == phrase)
        starts.append(words[found]["start"] + 1.5)
        cursor = found
    with wave.open(str(OUT / "narration.wav")) as audio:
        duration = audio.getnframes() / audio.getframerate() + 8.04
    ends = starts[1:] + [duration]
    scenes = [{**scene, "start": round(a, 3), "end": round(b, 3)} for scene, a, b in zip(script["scenes"], starts, ends)]
    (OUT / "timing.json").write_text(json.dumps({"duration": duration, "narration_offset": 1.5, "scenes": scenes}, indent=2))
    concat = "".join(f"file '{p.name}'\nduration {b-a:.6f}\n" for p, a, b in zip(frames, starts, ends)) + f"file '{frames[-1].name}'\n"
    (OUT / "animatic.concat").write_text(concat)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(OUT / "animatic.concat"),
                    "-i", str(OUT / "narration.wav"), "-filter_complex", "[1:a]adelay=1500|1500,apad[a]",
                    "-map", "0:v", "-map", "[a]", "-t", str(duration), "-r", "30", "-c:v", "libx264",
                    "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart",
                    str(OUT / "bounder-animatic.mp4")], check=True)
    print("Animatic rendered", duration, "seconds")


if __name__ == "__main__":
    build()
