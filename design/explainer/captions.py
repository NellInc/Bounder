#!/usr/bin/env python3
"""Build and verify captions from the measured narration transcription.

The Whisper word spans are the timing authority.  Caption text follows the
approved script spelling and punctuation, while the raw measured words remain
unchanged in ``words.json``.  Cue edges are only measured word edges plus the
final-video narration placement offset from timing.json.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable


ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent.parent
SCRIPT_PATH = ROOT / "script.json"
ASR_PATH = ROOT / "receipts" / "narration-transcription.response.json"
TIMING_PATH = ROOT / "output" / "timing.json"
NARRATION_PATH = ROOT / "output" / "narration.wav"
OUTPUT_DIR = ROOT / "output"
SRT_PATH = OUTPUT_DIR / "bounder.srt"
VTT_PATH = OUTPUT_DIR / "bounder.vtt"
WORDS_PATH = OUTPUT_DIR / "words.json"
RECEIPT_PATH = OUTPUT_DIR / "caption-receipt.json"

EXPECTED_DURATION = 120.0
EXPECTED_OFFSET = 1.5
MAX_LINE_CHARS = 42
MAX_MEASURED_WORDS = 9
MIN_TARGET_SECONDS = 0.8
MAX_TARGET_SECONDS = 3.5
TIMESTAMP_TOLERANCE_SECONDS = 0.00051
WORD_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?")
TIMESTAMP_RE = re.compile(
    r"^(?P<h>\d{2,}):(?P<m>[0-5]\d):(?P<s>[0-5]\d)(?P<sep>[,.])(?P<ms>\d{3})$"
)


@dataclass(frozen=True)
class ScriptToken:
    value: str
    start: int
    end: int


@dataclass(frozen=True)
class Cue:
    number: int
    start: float
    end: float
    word_start: int
    word_end: int
    text: str
    lines: tuple[str, ...]


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def relpath(path: Path) -> str:
    return path.relative_to(REPO).as_posix()


def script_text(script: dict[str, Any]) -> str:
    return " ".join(scene["narration"] for scene in script["scenes"])


def script_tokens(text: str) -> list[ScriptToken]:
    return [ScriptToken(match.group(0), match.start(), match.end()) for match in WORD_RE.finditer(text)]


def lexical(value: str) -> str:
    return value.casefold().replace("’", "'")


def align_words(
    raw_words: list[dict[str, Any]], tokens: list[ScriptToken]
) -> tuple[list[tuple[int, int]], list[dict[str, Any]]]:
    """Align measured words to script token spans, recording approved deltas."""

    mappings: list[tuple[int, int]] = []
    normalizations: list[dict[str, Any]] = []
    raw_index = 0
    token_index = 0
    while raw_index < len(raw_words) and token_index < len(tokens):
        measured = lexical(str(raw_words[raw_index]["word"]))
        scripted = lexical(tokens[token_index].value)
        if measured == scripted:
            mappings.append((token_index, token_index + 1))
            raw_index += 1
            token_index += 1
            continue

        if measured == "organizational" and scripted == "organisational":
            normalizations.append(
                {
                    "word_index": raw_index,
                    "measured": raw_words[raw_index]["word"],
                    "caption": tokens[token_index].value,
                    "kind": "spelling",
                    "reason": "approved British English spelling normalization",
                }
            )
            mappings.append((token_index, token_index + 1))
            raw_index += 1
            token_index += 1
            continue

        if (
            measured == "spacefleet"
            and scripted == "space"
            and token_index + 1 < len(tokens)
            and lexical(tokens[token_index + 1].value) == "fleet"
        ):
            normalizations.append(
                {
                    "word_index": raw_index,
                    "measured": raw_words[raw_index]["word"],
                    "caption": f"{tokens[token_index].value} {tokens[token_index + 1].value}",
                    "kind": "spacing",
                    "reason": "approved fused proper-name spacing normalization",
                }
            )
            mappings.append((token_index, token_index + 2))
            raw_index += 1
            token_index += 2
            continue

        raise ValueError(
            "ASR/script alignment mismatch at measured word "
            f"{raw_index}: {raw_words[raw_index]['word']!r} versus "
            f"script token {token_index}: {tokens[token_index].value!r}"
        )

    if raw_index != len(raw_words) or token_index != len(tokens):
        raise ValueError(
            "ASR/script alignment did not consume both streams: "
            f"measured={raw_index}/{len(raw_words)}, script={token_index}/{len(tokens)}"
        )
    if len(normalizations) != 2:
        raise ValueError(f"Expected exactly two approved caption normalizations, found {len(normalizations)}")
    return mappings, normalizations


def punctuation_suffix(text: str, end: int) -> str:
    """Return sentence punctuation immediately following a final token."""

    index = end
    suffix: list[str] = []
    while index < len(text) and text[index] in ".,;:!?":
        suffix.append(text[index])
        index += 1
    return "".join(suffix)


def render_word_range(
    text: str,
    tokens: list[ScriptToken],
    mappings: list[tuple[int, int]],
    word_start: int,
    word_end: int,
) -> str:
    first_token = mappings[word_start][0]
    final_token = mappings[word_end][1] - 1
    start = tokens[first_token].start
    end = tokens[final_token].end
    rendered = text[start:end] + punctuation_suffix(text, end)
    return re.sub(r"\s+", " ", rendered).strip()


def wrap_lines(text: str, width: int = MAX_LINE_CHARS) -> tuple[str, ...]:
    if len(text) <= width:
        return (text,)
    words = text.split()
    options = []
    for split in range(1, len(words)):
        first, second = " ".join(words[:split]), " ".join(words[split:])
        if max(len(first), len(second)) <= width:
            options.append((abs(len(first) - len(second)), first, second))
    if options:
        _, first, second = min(options)
        return (first, second)
    return (text,) if len(words) == 1 else (text, "", "")


def build_cues(
    raw_words: list[dict[str, Any]],
    text: str,
    tokens: list[ScriptToken],
    mappings: list[tuple[int, int]],
    offset: float,
) -> list[Cue]:
    cues: list[Cue] = []
    word_start = 0
    while word_start < len(raw_words):
        candidates: list[Cue] = []
        max_word_end = min(len(raw_words), word_start + MAX_MEASURED_WORDS)
        for word_end_exclusive in range(word_start + 1, max_word_end + 1):
            word_end = word_end_exclusive - 1
            caption_text = render_word_range(text, tokens, mappings, word_start, word_end)
            lines = wrap_lines(caption_text)
            if len(lines) > 2:
                break
            start = float(raw_words[word_start]["start"]) + offset
            end = float(raw_words[word_end]["end"]) + offset
            candidate = Cue(
                number=len(cues) + 1,
                start=start,
                end=end,
                word_start=word_start,
                word_end=word_end,
                text=caption_text,
                lines=lines,
            )
            candidates.append(candidate)
            if end - start > MAX_TARGET_SECONDS and word_end > word_start:
                break

        positive = [candidate for candidate in candidates if candidate.end > candidate.start]
        if not positive:
            raise ValueError(
                f"No positive measured span available for caption word {word_start}; "
                "zero-length ASR words must be grouped with a later measured span"
            )

        within_target = [candidate for candidate in positive if candidate.end - candidate.start <= MAX_TARGET_SECONDS]
        available = within_target or positive
        # Sentence and clause endings preserve the explanation's natural flow.
        sentence_ends = [c for c in available if c.text.endswith((".", "?", "!"))
                         and c.end > c.start]
        clause_ends = [c for c in available if c.text.endswith((",", ";", ":"))
                       and c.word_end - c.word_start >= 2
                       and c.end - c.start >= MIN_TARGET_SECONDS]
        chosen = sentence_ends[0] if sentence_ends else (clause_ends[-1] if clause_ends else available[-1])
        hanging = {"a", "an", "the", "its", "that", "every", "with", "into", "and", "to", "for", "of", "under", "whether", "while"}
        if not sentence_ends and not clause_ends:
            while lexical(str(raw_words[chosen.word_end]["word"])) in hanging and chosen.word_end - chosen.word_start >= 4:
                chosen = available[available.index(chosen) - 1]
        # A cue may be shorter than the target when a measured phrase or line
        # boundary makes adding the next word less natural.  Never pad it.
        cues.append(chosen)
        word_start = chosen.word_end + 1

    return [
        Cue(
            number=index,
            start=cue.start,
            end=cue.end,
            word_start=cue.word_start,
            word_end=cue.word_end,
            text=cue.text,
            lines=cue.lines,
        )
        for index, cue in enumerate(cues, start=1)
    ]


def timestamp(seconds: float, separator: str) -> str:
    milliseconds = int(round(seconds * 1000))
    if milliseconds < 0:
        raise ValueError(f"Negative timestamp: {seconds}")
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    seconds_part, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{seconds_part:02d}{separator}{millis:03d}"


def parse_timestamp(value: str) -> float:
    match = TIMESTAMP_RE.fullmatch(value.strip())
    if not match:
        raise AssertionError(f"Invalid caption timestamp: {value!r}")
    return (
        int(match.group("h")) * 3600
        + int(match.group("m")) * 60
        + int(match.group("s"))
        + int(match.group("ms")) / 1000
    )


def write_srt(cues: Iterable[Cue]) -> str:
    blocks = []
    for cue in cues:
        blocks.append(
            f"{cue.number}\n{timestamp(cue.start, ',')} --> {timestamp(cue.end, ',')}\n"
            + "\n".join(cue.lines)
        )
    return "\n\n".join(blocks) + "\n"


def write_vtt(cues: Iterable[Cue]) -> str:
    blocks = []
    for cue in cues:
        blocks.append(
            f"{timestamp(cue.start, '.')} --> {timestamp(cue.end, '.')}\n" + "\n".join(cue.lines)
        )
    return "WEBVTT\n\n" + "\n\n".join(blocks) + "\n"


def audio_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as audio:
        return audio.getnframes() / audio.getframerate()


def source_context() -> dict[str, Any]:
    script = read_json(SCRIPT_PATH)
    asr = read_json(ASR_PATH)
    timing = read_json(TIMING_PATH)
    raw_words = asr.get("words")
    if not isinstance(raw_words, list) or not raw_words:
        raise ValueError("ASR response has no measured words")
    if len(raw_words) != 257:
        raise ValueError(f"Expected 257 measured words, found {len(raw_words)}")
    duration = float(timing["duration"])
    offset = float(timing["narration_offset"])
    if duration != EXPECTED_DURATION:
        raise ValueError(f"Expected final timeline duration {EXPECTED_DURATION}, found {duration}")
    if offset != EXPECTED_OFFSET:
        raise ValueError(f"Expected narration offset {EXPECTED_OFFSET}, found {offset}")
    measured_duration = audio_duration(NARRATION_PATH)
    if abs(measured_duration - float(asr["duration"])) > 0.01:
        raise ValueError(
            f"Narration/ASR duration mismatch: audio={measured_duration:.6f}, "
            f"ASR={float(asr['duration']):.6f}"
        )
    text = script_text(script)
    tokens = script_tokens(text)
    mappings, normalizations = align_words(raw_words, tokens)
    cues = build_cues(raw_words, text, tokens, mappings, offset)
    return {
        "script": script,
        "asr": asr,
        "timing": timing,
        "raw_words": raw_words,
        "text": text,
        "tokens": tokens,
        "mappings": mappings,
        "normalizations": normalizations,
        "cues": cues,
        "duration": duration,
        "offset": offset,
        "audio_duration": measured_duration,
    }


def source_hashes() -> dict[str, dict[str, Any]]:
    return {
        "narration": {
            "path": relpath(NARRATION_PATH),
            "sha256": sha256(NARRATION_PATH),
            "duration_seconds": audio_duration(NARRATION_PATH),
        },
        "asr": {"path": relpath(ASR_PATH), "sha256": sha256(ASR_PATH)},
        "script": {"path": relpath(SCRIPT_PATH), "sha256": sha256(SCRIPT_PATH)},
        "timing": {"path": relpath(TIMING_PATH), "sha256": sha256(TIMING_PATH)},
    }


def word_payload(context: dict[str, Any]) -> dict[str, Any]:
    cues: list[Cue] = context["cues"]
    return {
        "schema": "bounder.measured-words.v1",
        "source": {
            "asr_path": relpath(ASR_PATH),
            "asr_sha256": sha256(ASR_PATH),
            "word_count": len(context["raw_words"]),
        },
        "placement": {
            "narration_offset_seconds": context["offset"],
            "timeline_duration_seconds": context["duration"],
            "word_times": "raw ASR spans remain unshifted; captions add narration_offset_seconds",
        },
        "normalization": context["normalizations"],
        # This list is intentionally the response's raw measured word objects,
        # with no offset, rounding, subdivision, or invented entries.
        "words": context["raw_words"],
        "cue_ranges": [
            {
                "id": cue.number,
                "word_start": cue.word_start,
                "word_end": cue.word_end,
                "start": cue.start,
                "end": cue.end,
                "text": cue.text,
            }
            for cue in cues
        ],
    }


def receipt_payload(context: dict[str, Any], output_hashes: dict[str, dict[str, str]]) -> dict[str, Any]:
    cues: list[Cue] = context["cues"]
    durations = [cue.end - cue.start for cue in cues]
    return {
        "schema": "bounder.caption-receipt.v1",
        "inputs": source_hashes(),
        "placement": {
            "narration_offset_seconds": context["offset"],
            "timeline_duration_seconds": context["duration"],
            "measured_narration_duration_seconds": context["audio_duration"],
            "cue_edges": "raw ASR word start/end plus the documented 1.5 second final placement",
        },
        "caption_normalization": context["normalizations"],
        "outputs": output_hashes,
        "cue_summary": {
            "cue_count": len(cues),
            "measured_word_count": len(context["raw_words"]),
            "min_duration_seconds": min(durations),
            "max_duration_seconds": max(durations),
            "cue_ranges": [
                {
                    "id": cue.number,
                    "word_start": cue.word_start,
                    "word_end": cue.word_end,
                    "start": cue.start,
                    "end": cue.end,
                    "text": cue.text,
                }
                for cue in cues
            ],
        },
        "final_video": {
            "path": relpath(OUTPUT_DIR / "bounder-final.mp4"),
            "sha256": None,
            "status": "pending root final-video binding",
        },
    }


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build() -> dict[str, Any]:
    context = source_context()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    WORDS_PATH.write_text(
        json.dumps(word_payload(context), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    SRT_PATH.write_text(write_srt(context["cues"]), encoding="utf-8")
    VTT_PATH.write_text(write_vtt(context["cues"]), encoding="utf-8")
    output_hashes = {
        "srt": {"path": relpath(SRT_PATH), "sha256": sha256(SRT_PATH)},
        "vtt": {"path": relpath(VTT_PATH), "sha256": sha256(VTT_PATH)},
        "words": {"path": relpath(WORDS_PATH), "sha256": sha256(WORDS_PATH)},
    }
    write_json(RECEIPT_PATH, receipt_payload(context, output_hashes))
    return context


def parse_srt(path: Path) -> list[dict[str, Any]]:
    text = path.read_text(encoding="utf-8")
    blocks = [block for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n").strip()) if block]
    parsed: list[dict[str, Any]] = []
    for block in blocks:
        lines = block.split("\n")
        if len(lines) < 3 or not lines[0].isdigit():
            raise AssertionError(f"Malformed SRT cue in {path}: {block!r}")
        match = re.fullmatch(r"([^ ]+) --> ([^ ]+)", lines[1])
        if not match:
            raise AssertionError(f"Malformed SRT timing: {lines[1]!r}")
        parsed.append(
            {
                "number": int(lines[0]),
                "start": parse_timestamp(match.group(1)),
                "end": parse_timestamp(match.group(2)),
                "lines": tuple(lines[2:]),
            }
        )
    return parsed


def parse_vtt(path: Path) -> list[dict[str, Any]]:
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    if not text.startswith("WEBVTT\n"):
        raise AssertionError("VTT must begin with WEBVTT")
    blocks = [block for block in re.split(r"\n\s*\n", text.strip()) if block]
    parsed: list[dict[str, Any]] = []
    for block in blocks[1:]:
        lines = block.split("\n")
        if not lines or "-->" not in lines[0]:
            raise AssertionError(f"Malformed VTT cue: {block!r}")
        match = re.fullmatch(r"([^ ]+) --> ([^ ]+)", lines[0])
        if not match or len(lines) < 2:
            raise AssertionError(f"Malformed VTT timing: {lines[0]!r}")
        parsed.append(
            {
                "start": parse_timestamp(match.group(1)),
                "end": parse_timestamp(match.group(2)),
                "lines": tuple(lines[1:]),
            }
        )
    return parsed


def assert_close(actual: float, expected: float, label: str) -> None:
    if abs(actual - expected) > TIMESTAMP_TOLERANCE_SECONDS:
        raise AssertionError(f"{label}: {actual:.6f} != measured {expected:.6f}")


def verify(check_final_media: bool = True) -> dict[str, Any]:
    context = source_context()
    if not all(path.exists() for path in (SRT_PATH, VTT_PATH, WORDS_PATH, RECEIPT_PATH)):
        missing = [str(path) for path in (SRT_PATH, VTT_PATH, WORDS_PATH, RECEIPT_PATH) if not path.exists()]
        raise AssertionError(f"Missing generated caption artifact(s): {', '.join(missing)}")

    receipt = read_json(RECEIPT_PATH)
    words = read_json(WORDS_PATH)
    raw_words = context["raw_words"]
    if words.get("words") != raw_words:
        raise AssertionError("words.json does not preserve the raw ASR measured word objects")
    if words.get("normalization") != context["normalizations"]:
        raise AssertionError("words.json normalization record differs from approved ASR/script deltas")
    if words.get("placement", {}).get("narration_offset_seconds") != context["offset"]:
        raise AssertionError("words.json does not document the final narration placement offset")

    expected_inputs = source_hashes()
    if receipt.get("inputs") != expected_inputs:
        raise AssertionError("caption receipt source hashes or metadata do not match current inputs")
    expected_output_hashes = {
        "srt": {"path": relpath(SRT_PATH), "sha256": sha256(SRT_PATH)},
        "vtt": {"path": relpath(VTT_PATH), "sha256": sha256(VTT_PATH)},
        "words": {"path": relpath(WORDS_PATH), "sha256": sha256(WORDS_PATH)},
    }
    if receipt.get("outputs") != expected_output_hashes:
        raise AssertionError("caption receipt output hashes do not match generated caption artifacts")
    final = receipt.get("final_video", {})
    if check_final_media and final.get("sha256") is not None:
        final_path = REPO / final["path"]
        if not final_path.exists() or sha256(final_path) != final["sha256"]:
            raise AssertionError("Final video binding does not match the actual export")
    if receipt.get("placement", {}).get("narration_offset_seconds") != EXPECTED_OFFSET:
        raise AssertionError("caption receipt must document the 1.5 second final placement")

    burned = receipt.get("captioned_video", {})
    if check_final_media and burned.get("sha256") is not None:
        burned_path = REPO / burned["path"]
        if not burned_path.exists() or sha256(burned_path) != burned["sha256"]:
            raise AssertionError("Captioned export binding does not match actual bytes")
    srt = parse_srt(SRT_PATH)
    vtt = parse_vtt(VTT_PATH)
    cues: list[Cue] = context["cues"]
    if len(srt) != len(cues) or len(vtt) != len(cues):
        raise AssertionError(f"Caption cue count mismatch: expected {len(cues)}, SRT {len(srt)}, VTT {len(vtt)}")
    receipt_ranges = receipt.get("cue_summary", {}).get("cue_ranges")
    expected_ranges = [
        {
            "id": cue.number,
            "word_start": cue.word_start,
            "word_end": cue.word_end,
            "start": cue.start,
            "end": cue.end,
            "text": cue.text,
        }
        for cue in cues
    ]
    if receipt_ranges != expected_ranges or words.get("cue_ranges") != expected_ranges:
        raise AssertionError("Cue word ranges in receipts do not match regenerated measured ranges")

    represented: list[int] = []
    previous_end = -1.0
    for index, cue in enumerate(cues):
        if cue.word_end - cue.word_start + 1 > MAX_MEASURED_WORDS:
            raise AssertionError(f"Cue {cue.number} exceeds {MAX_MEASURED_WORDS} measured words")
        if len(cue.lines) > 2 or any(len(line) > MAX_LINE_CHARS for line in cue.lines):
            raise AssertionError(f"Cue {cue.number} exceeds two lines or {MAX_LINE_CHARS} chars per line")
        if cue.start < 0 or cue.end > context["duration"] or cue.end <= cue.start:
            raise AssertionError(f"Cue {cue.number} is outside the positive [0, duration] interval")
        if cue.start < previous_end:
            raise AssertionError(f"Cue {cue.number} overlaps the preceding cue")
        previous_end = cue.end
        represented.extend(range(cue.word_start, cue.word_end + 1))

        expected_start = float(raw_words[cue.word_start]["start"]) + context["offset"]
        expected_end = float(raw_words[cue.word_end]["end"]) + context["offset"]
        assert_close(cue.start, expected_start, f"Cue {cue.number} start")
        assert_close(cue.end, expected_end, f"Cue {cue.number} end")
        expected_lines = cue.lines
        for parsed, kind in ((srt[index], "SRT"), (vtt[index], "VTT")):
            if parsed["lines"] != expected_lines:
                raise AssertionError(f"{kind} cue {cue.number} text differs from measured/script-aligned caption")
            assert_close(parsed["start"], expected_start, f"{kind} cue {cue.number} start")
            assert_close(parsed["end"], expected_end, f"{kind} cue {cue.number} end")
        if srt[index]["number"] != cue.number:
            raise AssertionError(f"SRT cue numbering is not ordered at cue {cue.number}")

    if represented != list(range(len(raw_words))):
        raise AssertionError("Caption cue ranges do not represent every measured word exactly once")
    if not cues or cues[-1].end > context["duration"]:
        raise AssertionError("Caption cues exceed final timeline duration")
    return {"cue_count": len(cues), "word_count": len(raw_words), "srt": str(SRT_PATH), "vtt": str(VTT_PATH)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "command",
        nargs="?",
        choices=("all", "build", "verify"),
        default="all",
        help="build artifacts, verify existing artifacts, or do both (default: all)",
    )
    parser.add_argument("--verify", action="store_true", help="verify existing artifacts without rebuilding")
    args = parser.parse_args()
    command = "verify" if args.verify else args.command
    if command in ("all", "build"):
        context = build()
        print(f"built {len(context['cues'])} cues for {len(context['raw_words'])} measured words")
    if command in ("all", "verify"):
        result = verify()
        print(f"verified {result['cue_count']} ordered cues and {result['word_count']} measured words")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
