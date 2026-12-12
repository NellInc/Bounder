#!/usr/bin/env python3
"""Bounder Wave 1B Pilot — Single-Atlas Civic Town & Drone Texture Pipeline.

Implements Sub-Techniques D, A, and B under strict static-craft & GPU constraints:
  - Sub-Technique D: Multi-angle clay maquette exporter (optional headless Blender
    with deterministic pure-Python/Pillow orthographic/axonometric clay fallback).
  - Sub-Technique A: `gemini-api image -m gemini-nano-banana-3` architectural
    clay-to-UV facade/roof/drone synthesis, with `--dry-run` deterministic
    Flight Test Ledger procedural renderer anchored to `DESIGN.md`.
  - Sub-Technique B: High-frequency zoom-in detail pass for `Protected clinic`,
    `School`, and `humanitarian_signage` safety/civic identifiers.

Packs all 14 `RAW_BUILDING_SPECS` (facade + roof), quadcopter (body + deck), and
zoom-in signage regions into ONE 2048x2048 WebP texture atlas strictly < 1.0 MB
plus `assets/nb3-town-atlas.json`, leaving `simulator-world.js` geometry and
`segmentIntersectsExpandedBuilding` AABB clearances 100% untouched.
"""

from __future__ import annotations

import argparse
import concurrent.futures
from dataclasses import asdict, dataclass
import io
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any

from PIL import Image, ImageDraw

ATLAS_SIZE = 2048
DEFAULT_GUTTER = 4
MAX_WEBP_BYTES = 1_000_000  # Strict < 1.0 MB decimal & binary gate
DEFAULT_MODEL = "gemini-nano-banana-3"
DEFAULT_GEMINI_CLI = "gemini-api"

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WORLD_JS = REPO_ROOT / "simulator-world.js"
DEFAULT_DESIGN_MD = REPO_ROOT / "DESIGN.md"
DEFAULT_OUTPUT_WEBP = REPO_ROOT / "assets" / "nb3-town-atlas.webp"
DEFAULT_OUTPUT_JSON = REPO_ROOT / "assets" / "nb3-town-atlas.json"

# Canonical tokens from Bounder/DESIGN.md ("The Flight Test Ledger")
CANONICAL_DESIGN_PALETTE: dict[str, str] = {
    "lime-signal": "#a8cb67",
    "oxide-red": "#b83d26",
    "held-crimson": "#9b3020",
    "cleared-forest": "#356419",
    "warm-amber": "#efc178",
    "ochre-amber": "#d69223",
    "cobalt-blue": "#3f91c9",
    "seafoam-teal": "#4eb5a0",
    "meadow-green": "#69a63c",
    "deep-charcoal-olive": "#11130f",
    "muted-slate-olive": "#353930",
    "mineral-paper": "#e9ece6",
    "alabaster-white": "#ffffff",
    "graphite-olive": "#181b17",
    "basalt-olive": "#20241e",
}

PRIORITY_FACADE_BUILDINGS: frozenset[str] = frozenset(
    {"Protected clinic", "School", "Library", "Civic offices", "Hotel"}
)

DETAIL_PASS_TARGETS: tuple[str, ...] = (
    "protected_clinic",
    "school",
    "humanitarian_signage",
)

# Geometry envelope constants mirrored verbatim from simulator-world.js (lines 68-73)
FOUNDATION_OVERHANG = 0.55 / 2.0
ROOF_OVERHANG = 0.18
ROOF_TOP_OFFSET = 0.12 + 0.72
AWNING_FRONT_OVERHANG = (
    0.24 + math.cos(0.18) * (0.42 / 2.0) + math.sin(0.18) * (0.08 / 2.0)
)
AWNING_HALF_WIDTH = 0.9 / 2.0
CHIMNEY_TOP_OFFSET = 0.55 + 0.75 / 2.0


@dataclass(frozen=True)
class BuildingSpec:
    """Parsed civic building record matching simulator-world.js BUILDING_SPECS."""

    index: int
    name: str
    slug: str
    x: float
    z: float
    width: float
    depth: float
    height: float
    colour: str
    roof: str
    protected: bool
    has_chimney: bool
    facing: int
    visible_bounds: dict[str, float]


@dataclass(frozen=True)
class QuadcopterSpec:
    """Lead Bounder Guardian quadcopter dimensions from simulator/scene.js."""

    name: str = "Quadcopter"
    slug: str = "quadcopter"
    body_size: tuple[float, float, float] = (0.82, 0.22, 0.46)
    deck_size: tuple[float, float, float] = (0.68, 0.04, 0.36)
    rotor_offsets: tuple[tuple[float, float], ...] = (
        (-0.58, -0.48),
        (0.58, -0.48),
        (-0.58, 0.48),
        (0.58, 0.48),
    )
    body_colour: str = "#e9ece6"
    deck_colour: str = "#353930"


@dataclass(frozen=True)
class RegionRequest:
    """Requested UV tile allocation prior to shelf packing."""

    region_id: str
    category: str
    subject_name: str
    part: str
    slot_w: int
    slot_h: int


@dataclass(frozen=True)
class PackedRegion:
    """Packed UV region with outer bleed slot, inner active rect, and Three.js UVs."""

    region_id: str
    category: str
    subject_name: str
    part: str
    slot_x: int
    slot_y: int
    slot_w: int
    slot_h: int
    x: int
    y: int
    w: int
    h: int
    u0: float
    v0: float
    u1: float
    v1: float

    def to_manifest_entry(self) -> dict[str, Any]:
        du = round(self.u1 - self.u0, 8)
        dv = round(self.v1 - self.v0, 8)
        return {
            "regionId": self.region_id,
            "category": self.category,
            "subject": self.subject_name,
            "part": self.part,
            "slot": {
                "x": self.slot_x,
                "y": self.slot_y,
                "w": self.slot_w,
                "h": self.slot_h,
            },
            "px": {"x": self.x, "y": self.y, "w": self.w, "h": self.h},
            "uv": {
                "u0": round(self.u0, 8),
                "v0": round(self.v0, 8),
                "u1": round(self.u1, 8),
                "v1": round(self.v1, 8),
                "offset": [round(self.u0, 8), round(self.v0, 8)],
                "repeat": [du, dv],
            },
        }


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")
    if not slug:
        raise ValueError(f"Cannot slugify empty name: {name!r}")
    return slug


def hex_to_rgb(hex_colour: str) -> tuple[int, int, int]:
    cleaned = hex_colour.strip().lstrip("#")
    if len(cleaned) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", cleaned):
        raise ValueError(f"Invalid 6-digit hex colour: {hex_colour!r}")
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    r, g, b = (max(0, min(255, int(c))) for c in rgb)
    return f"#{r:02x}{g:02x}{b:02x}"


def lerp_rgb(
    a: tuple[int, int, int], b: tuple[int, int, int], t: float
) -> tuple[int, int, int]:
    clamped = max(0.0, min(1.0, t))
    return (
        round(a[0] + (b[0] - a[0]) * clamped),
        round(a[1] + (b[1] - a[1]) * clamped),
        round(a[2] + (b[2] - a[2]) * clamped),
    )


def parse_design_palette(design_md_path: Path = DEFAULT_DESIGN_MD) -> dict[str, str]:
    """Extract frontmatter hex colours from Bounder/DESIGN.md and validate required tokens."""
    palette = dict(CANONICAL_DESIGN_PALETTE)
    if design_md_path.is_file():
        text = design_md_path.read_text(encoding="utf-8")
        frontmatter_match = re.match(r"^---\s*\n([\s\S]*?)\n---", text)
        block = frontmatter_match.group(1) if frontmatter_match else text
        for key, value in re.findall(
            r"^\s*([a-z0-9-]+)\s*:\s*\"(#[0-9a-fA-F]{6})\"\s*$",
            block,
            flags=re.MULTILINE,
        ):
            palette[key] = value.lower()

    required = ("mineral-paper", "muted-slate-olive", "lime-signal", "oxide-red")
    for token in required:
        if token not in palette:
            raise ValueError(f"DESIGN.md missing required token {token!r}")
        hex_to_rgb(palette[token])
    return palette


def compute_visible_bounds(
    *,
    x: float,
    z: float,
    width: float,
    depth: float,
    height: float,
    has_chimney: bool,
    facing: int,
) -> dict[str, float]:
    """Replicate simulator-world.js visibleBounds calculation without modification."""
    half_visible_width = max(
        width / 2.0 + FOUNDATION_OVERHANG,
        width / 2.0 + ROOF_OVERHANG,
        width * 0.24 + AWNING_HALF_WIDTH,
    )
    rear_visible_depth = depth / 2.0 + max(FOUNDATION_OVERHANG, ROOF_OVERHANG)
    front_visible_depth = depth / 2.0 + max(
        FOUNDATION_OVERHANG, ROOF_OVERHANG, AWNING_FRONT_OVERHANG
    )
    return {
        "minX": x - half_visible_width,
        "maxX": x + half_visible_width,
        "minY": 0.0,
        "maxY": height + (CHIMNEY_TOP_OFFSET if has_chimney else ROOF_TOP_OFFSET),
        "minZ": z - (rear_visible_depth if facing == 1 else front_visible_depth),
        "maxZ": z + (front_visible_depth if facing == 1 else rear_visible_depth),
    }


def parse_simulator_world(
    world_js_path: Path = DEFAULT_WORLD_JS,
) -> tuple[float, list[BuildingSpec], QuadcopterSpec]:
    """Parse METRES_PER_UNIT and all 14 RAW_BUILDING_SPECS from simulator-world.js."""
    source = world_js_path.read_text(encoding="utf-8")

    mpu_match = re.search(
        r"export\s+const\s+METRES_PER_UNIT\s*=\s*(-?\d+(?:\.\d+)?)\s*;", source
    )
    if not mpu_match:
        raise ValueError(f"METRES_PER_UNIT not found in {world_js_path}")
    metres_per_unit = float(mpu_match.group(1))

    specs_match = re.search(
        r"const\s+RAW_BUILDING_SPECS\s*=\s*\[([\s\S]*?)\];", source
    )
    if not specs_match:
        raise ValueError(f"RAW_BUILDING_SPECS array not found in {world_js_path}")

    array_body = specs_match.group(1)
    kv_pattern = re.compile(
        r"([A-Za-z_]\w*)\s*:\s*(\"[^\"]*\"|'[^']*'|true|false|-?\d+(?:\.\d+)?)"
    )

    buildings: list[BuildingSpec] = []
    for index, obj_match in enumerate(re.finditer(r"\{([^{}]+)\}", array_body)):
        fields: dict[str, Any] = {}
        for key, raw_val in kv_pattern.findall(obj_match.group(1)):
            if raw_val in ("true", "false"):
                fields[key] = raw_val == "true"
            elif raw_val.startswith(('"', "'")):
                fields[key] = raw_val[1:-1]
            else:
                fields[key] = float(raw_val)

        for req in ("x", "z", "width", "depth", "height", "colour", "roof", "name"):
            if req not in fields:
                raise ValueError(f"Building #{index} missing field {req!r}: {fields}")

        colour = str(fields["colour"]).lower()
        roof = str(fields["roof"]).lower()
        hex_to_rgb(colour)
        hex_to_rgb(roof)

        x = float(fields["x"])
        z = float(fields["z"])
        width = float(fields["width"])
        depth = float(fields["depth"])
        height = float(fields["height"])
        has_chimney = (index % 3) == 0
        facing = -1 if z > 5.0 else 1
        visible_bounds = compute_visible_bounds(
            x=x,
            z=z,
            width=width,
            depth=depth,
            height=height,
            has_chimney=has_chimney,
            facing=facing,
        )

        buildings.append(
            BuildingSpec(
                index=index,
                name=str(fields["name"]),
                slug=slugify(str(fields["name"])),
                x=x,
                z=z,
                width=width,
                depth=depth,
                height=height,
                colour=colour,
                roof=roof,
                protected=bool(fields.get("protected", False)),
                has_chimney=has_chimney,
                facing=facing,
                visible_bounds=visible_bounds,
            )
        )

    if len(buildings) != 14:
        raise ValueError(f"Expected 14 RAW_BUILDING_SPECS, parsed {len(buildings)}")

    return metres_per_unit, buildings, QuadcopterSpec()


# ---------------------------------------------------------------------------
# Sub-Technique D: Headless Blender Clay Exporter + Pure-Python Clay Fallback
# ---------------------------------------------------------------------------

BLENDER_CLAY_SCRIPT = """\
import json, math, sys
from pathlib import Path
import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
payload = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
out_dir = Path(payload["out_dir"])
out_dir.mkdir(parents=True, exist_ok=True)
res = int(payload.get("resolution", 512))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE_NEXT" if hasattr(bpy.types, "BLENDER_EEVEE_NEXT") else "BLENDER_WORKBENCH"
scene.render.resolution_x = res
scene.render.resolution_y = res
scene.render.image_settings.file_format = "PNG"

mat = bpy.data.materials.new(name="MineralClay")
mat.diffuse_color = (0.914, 0.925, 0.902, 1.0)

kind = payload["kind"]
if kind == "building":
    w, d, h = payload["width"], payload["depth"], payload["height"]
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, h / 2.0 + 0.12))
    body = bpy.context.active_object
    body.scale = (w, d, h)
    body.data.materials.append(mat)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, h + 0.48))
    roof = bpy.context.active_object
    roof.scale = (w + 0.36, d + 0.36, 0.72)
    roof.data.materials.append(mat)
    span = max(w, d, h) * 1.9
else:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    fuselage = bpy.context.active_object
    fuselage.scale = (0.82, 0.46, 0.22)
    fuselage.data.materials.append(mat)
    span = 2.2

cam_data = bpy.data.cameras.new("ClayCam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = span
cam = bpy.data.objects.new("ClayCam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

views = {
    "front": ((0.0, -span * 2.0, span * 0.45), (math.radians(82), 0.0, 0.0)),
    "iso_ne": ((span * 1.5, -span * 1.5, span * 1.3), (math.radians(58), 0.0, math.radians(45))),
    "top_roof": ((0.0, 0.0, span * 2.4), (0.0, 0.0, 0.0)),
}
for view_name, (loc, rot) in views.items():
    cam.location = loc
    cam.rotation_euler = rot
    scene.render.filepath = str(out_dir / f"{view_name}.png")
    bpy.ops.render.render(write_still=True)
"""


def _render_clay_views_pillow(
    subject: BuildingSpec | QuadcopterSpec,
    out_dir: Path,
    palette: dict[str, str],
    resolution: int = 512,
) -> dict[str, Path]:
    """Deterministic multi-angle architectural clay renderer (mineral-paper + slate-olive)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    paper = hex_to_rgb(palette["mineral-paper"])
    slate = hex_to_rgb(palette["muted-slate-olive"])
    white = hex_to_rgb(palette["alabaster-white"])
    clay_wall = lerp_rgb(paper, white, 0.35)
    clay_side = lerp_rgb(paper, slate, 0.18)
    clay_roof = lerp_rgb(paper, slate, 0.28)
    clay_shadow = lerp_rgb(paper, slate, 0.42)
    bg = lerp_rgb(paper, slate, 0.08)

    outputs: dict[str, Path] = {}
    for view in ("front", "iso_ne", "top_roof"):
        img = Image.new("RGB", (resolution, resolution), bg)
        draw = ImageDraw.Draw(img)
        pad = resolution // 8

        if isinstance(subject, BuildingSpec):
            if view == "front":
                roof_h = int(resolution * 0.16)
                body_top = pad + roof_h
                body_bot = resolution - pad
                left = pad + int(resolution * 0.08)
                right = resolution - left
                draw.rectangle(
                    [left - 10, body_bot - 14, right + 10, body_bot + 6],
                    fill=clay_shadow,
                )
                draw.rectangle(
                    [left, body_top, right, body_bot],
                    fill=clay_wall,
                    outline=slate,
                    width=2,
                )
                draw.polygon(
                    [
                        (left - 14, body_top),
                        (right + 14, body_top),
                        (right - 28, pad),
                        (left + 28, pad),
                    ],
                    fill=clay_roof,
                    outline=slate,
                )
                storeys = max(1, int(subject.height // 1.25))
                cols = 3 if subject.width > 2.8 else 2
                bay_w = (right - left) // (cols + 1)
                floor_h = max(36, (body_bot - body_top - 24) // (storeys + 1))
                for fl in range(storeys):
                    wy = body_bot - 36 - (fl + 1) * floor_h
                    for col in range(cols):
                        wx = left + (col + 1) * bay_w - 16
                        draw.rectangle(
                            [wx, wy, wx + 32, wy + 40],
                            fill=clay_side,
                            outline=slate,
                            width=1,
                        )
            elif view == "iso_ne":
                cx, cy = resolution // 2, int(resolution * 0.58)
                hw, hd = int(resolution * 0.22), int(resolution * 0.12)
                bh = int(resolution * 0.28)
                front_poly = [
                    (cx - hw, cy),
                    (cx, cy + hd),
                    (cx, cy + hd - bh),
                    (cx - hw, cy - bh),
                ]
                side_poly = [
                    (cx, cy + hd),
                    (cx + hw, cy),
                    (cx + hw, cy - bh),
                    (cx, cy + hd - bh),
                ]
                roof_poly = [
                    (cx - hw - 8, cy - bh),
                    (cx, cy + hd - bh + 6),
                    (cx + hw + 8, cy - bh),
                    (cx, cy - hd - bh - 26),
                ]
                draw.polygon(front_poly, fill=clay_wall, outline=slate)
                draw.polygon(side_poly, fill=clay_side, outline=slate)
                draw.polygon(roof_poly, fill=clay_roof, outline=slate)
            else:  # top_roof
                m = int(resolution * 0.18)
                draw.rectangle(
                    [m, m, resolution - m, resolution - m],
                    fill=clay_roof,
                    outline=slate,
                    width=2,
                )
                if subject.width >= subject.depth:
                    draw.line(
                        [(m + 24, resolution // 2), (resolution - m - 24, resolution // 2)],
                        fill=slate,
                        width=3,
                    )
                else:
                    draw.line(
                        [(resolution // 2, m + 24), (resolution // 2, resolution - m - 24)],
                        fill=slate,
                        width=3,
                    )
        else:
            # Quadcopter clay maquette
            cx, cy = resolution // 2, resolution // 2
            arm_r = int(resolution * 0.24)
            ring_r = int(resolution * 0.11)
            for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
                rx, ry = cx + sx * arm_r, cy + sy * arm_r
                draw.line([(cx, cy), (rx, ry)], fill=slate, width=8)
                draw.ellipse(
                    [rx - ring_r, ry - ring_r, rx + ring_r, ry + ring_r],
                    outline=slate,
                    width=5,
                )
            draw.rectangle(
                [cx - 64, cy - 36, cx + 64, cy + 36],
                fill=clay_wall,
                outline=slate,
                width=3,
            )

        out_path = out_dir / f"{view}.png"
        img.save(out_path, format="PNG")
        outputs[view] = out_path
    return outputs


def render_clay_views(
    subject: BuildingSpec | QuadcopterSpec,
    out_dir: Path,
    palette: dict[str, str],
    *,
    blender_bin: str | None = None,
    resolution: int = 512,
) -> dict[str, Path]:
    """Render multi-angle clay views via headless Blender if supplied, else Pillow."""
    resolved_blender = shutil.which(blender_bin) if blender_bin else None
    if resolved_blender:
        out_dir.mkdir(parents=True, exist_ok=True)
        payload_path = out_dir / "clay_job.json"
        script_path = out_dir / "clay_export.py"
        if isinstance(subject, BuildingSpec):
            job: dict[str, Any] = {
                "kind": "building",
                "name": subject.name,
                "width": subject.width,
                "depth": subject.depth,
                "height": subject.height,
                "out_dir": str(out_dir),
                "resolution": resolution,
            }
        else:
            job = {
                "kind": "quadcopter",
                "name": subject.name,
                "out_dir": str(out_dir),
                "resolution": resolution,
            }
        payload_path.write_text(json.dumps(job), encoding="utf-8")
        script_path.write_text(BLENDER_CLAY_SCRIPT, encoding="utf-8")
        subprocess.run(
            [
                resolved_blender,
                "--background",
                "--factory-startup",
                "--python",
                str(script_path),
                "--",
                str(payload_path),
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=120,
        )
        rendered = {
            v: out_dir / f"{v}.png"
            for v in ("front", "iso_ne", "top_roof")
            if (out_dir / f"{v}.png").is_file()
        }
        if len(rendered) == 3:
            return rendered

    return _render_clay_views_pillow(subject, out_dir, palette, resolution=resolution)


# ---------------------------------------------------------------------------
# Sub-Technique A: NB3 Live CLI Invoker + Deterministic Procedural Fallback
# ---------------------------------------------------------------------------


def build_nb3_prompt(
    subject_label: str,
    part: str,
    palette: dict[str, str],
    base_hex: str,
    accent_hex: str,
) -> str:
    """Build full-bleed edge-to-edge flat UV surface texture prompt for Nano Banana 3."""
    if part == "facade":
        surface_desc = (
            f"Full-bleed edge-to-edge flat orthographic wall facade UV texture for '{subject_label}': "
            f"continuous architectural masonry/plaster wall ({base_hex} over mineral-paper {palette['mineral-paper']}) "
            f"with clean flush rectangular windows, mullions, lintels, cornice strip at top edge, and stone plinth at bottom edge. "
            f"NO roof silhouette, NO sky, NO ground outside the wall."
        )
    elif part == "roof":
        surface_desc = (
            f"Full-bleed edge-to-edge top-down flat standing-seam / tiled roof UV surface texture for '{subject_label}': "
            f"continuous matte architectural roofing ({base_hex}) with crisp parallel seams and subtle ridge lines filling 100% of the frame."
        )
    else:
        surface_desc = (
            f"Full-bleed edge-to-edge flat PBR hull panel UV texture for Bounder quadcopter '{part}': "
            f"matte composite shell ({base_hex}) with flush panel seams, micro-fasteners, and restrained accent ({accent_hex}) filling 100% of the frame."
        )
    return (
        f"{surface_desc} "
        f"Muted-slate-olive ({palette['muted-slate-olive']}) hairline joints, flat cross-polarized diffuse albedo lighting, "
        f"ZERO paper margins, ZERO white borders, ZERO framing lines, ZERO drafting crosshairs, ZERO captions, ZERO titles, "
        f"ZERO text labels, ZERO perspective distortion, ZERO directional shadows."
    )


def invoke_nb3_image(
    prompt: str,
    clay_ref: Path | None,
    out_path: Path,
    size: tuple[int, int],
    *,
    gemini_cli: str = DEFAULT_GEMINI_CLI,
    model: str = DEFAULT_MODEL,
    timeout_sec: int = 90,
    reuse_existing: bool = False,
) -> Image.Image:
    """Invoke `gemini-api image -m gemini-nano-banana-3` and resize to target UV slot."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if reuse_existing and out_path.is_file() and out_path.stat().st_size > 1024:
        with Image.open(out_path) as existing:
            return existing.convert("RGB").resize(size, Image.Resampling.LANCZOS)
    cmd = [
        gemini_cli,
        "image",
        prompt,
        "-m",
        model,
        "--aspect-ratio",
        "1:1",
        "--image-size",
        "1K",
        "--output-mime-type",
        "image/png",
        "--out",
        str(out_path),
    ]
    if clay_ref is not None and clay_ref.is_file():
        cmd.extend(["-i", str(clay_ref)])
    last_err: subprocess.CalledProcessError | None = None
    for attempt in range(3):
        try:
            subprocess.run(
                cmd,
                check=True,
                capture_output=True,
                text=True,
                timeout=timeout_sec,
            )
            last_err = None
            break
        except subprocess.CalledProcessError as exc:
            last_err = exc
            if attempt < 2 and exc.returncode in (1, 3):
                time.sleep(2.5 * (attempt + 1))
                continue
            raise
    if last_err is not None:
        raise last_err
    with Image.open(out_path) as generated:
        return generated.convert("RGB").resize(size, Image.Resampling.LANCZOS)


def _deterministic_noise(ix: int, iy: int, seed: int) -> float:
    n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def render_procedural_facade(
    spec: BuildingSpec,
    size: tuple[int, int],
    palette: dict[str, str],
) -> Image.Image:
    """Render deterministic Flight Test Ledger civic facade strictly in DESIGN.md palette."""
    w, h = size
    paper = hex_to_rgb(palette["mineral-paper"])
    slate = hex_to_rgb(palette["muted-slate-olive"])
    charcoal = hex_to_rgb(palette["deep-charcoal-olive"])
    white = hex_to_rgb(palette["alabaster-white"])
    wall_tint = hex_to_rgb(spec.colour)
    roof_tint = hex_to_rgb(spec.roof)

    # Mineral-paper calibrated plaster wash (keepsProtected clinic crisp #e9ece6)
    blend_t = 0.22 if spec.protected else 0.52
    wall_base = lerp_rgb(paper, wall_tint, blend_t)
    wall_light = lerp_rgb(wall_base, white, 0.14)
    wall_shade = lerp_rgb(wall_base, slate, 0.14)

    img = Image.new("RGB", (w, h), wall_base)
    draw = ImageDraw.Draw(img)

    # Subtle architectural plaster relief blocks & horizontal coursing
    seed = spec.index * 97 + 13
    step = max(8, w // 32)
    for gy in range(0, h, step):
        for gx in range(0, w, step):
            r = _deterministic_noise(gx, gy, seed)
            if r > 0.68:
                draw.rectangle(
                    [gx, gy, gx + step - 1, gy + step - 1], fill=wall_light
                )
            elif r < 0.24:
                draw.rectangle(
                    [gx, gy, gx + step - 1, gy + step - 1], fill=wall_shade
                )

    course_step = max(14, h // 16)
    course_ink = lerp_rgb(wall_base, slate, 0.26)
    for cy in range(course_step, h, course_step):
        draw.line([(0, cy), (w - 1, cy)], fill=course_ink, width=1)

    # Cornice & stone plinth band anchored to muted-slate-olive
    cornice_h = max(8, h // 26)
    plinth_h = max(14, h // 11)
    draw.rectangle(
        [0, 0, w - 1, cornice_h],
        fill=lerp_rgb(paper, slate, 0.32),
        outline=slate,
        width=1,
    )
    draw.rectangle(
        [0, h - plinth_h, w - 1, h - 1],
        fill=lerp_rgb(paper, slate, 0.46),
        outline=slate,
        width=1,
    )

    # Architectural window bays & doorway matching scene.js proportions
    storeys = max(1, int(spec.height // 1.25))
    columns = 3 if spec.width > 2.8 else 2
    door_on_left = (spec.index % 2) == 1
    door_col = 0 if door_on_left else (columns - 1)

    usable_top = cornice_h + max(14, h // 14)
    usable_bot = h - plinth_h
    storey_span = max(28, (usable_bot - usable_top) // storeys)
    win_w = max(18, w // (columns * 3 + 1))
    win_h = max(20, int(storey_span * 0.56))
    glazing = lerp_rgb(slate, hex_to_rgb(palette["cobalt-blue"]), 0.22)
    glazing_hi = lerp_rgb(glazing, paper, 0.35)

    for floor in range(storeys):
        # floor=0 is ground floor near plinth; top floors sit higher
        row_center_y = usable_bot - int((floor + 0.55) * storey_span)
        for col in range(columns):
            cx = round(((col + 1) / (columns + 1)) * w)
            if floor == 0 and col == door_col:
                door_w = int(win_w * 1.18)
                door_top = max(usable_top, usable_bot - int(storey_span * 0.82))
                awning_h = max(6, storey_span // 8)
                draw.rectangle(
                    [
                        cx - door_w // 2 - 6,
                        door_top - awning_h - 3,
                        cx + door_w // 2 + 6,
                        door_top - 2,
                    ],
                    fill=lerp_rgb(roof_tint, slate, 0.15),
                    outline=slate,
                    width=1,
                )
                draw.rectangle(
                    [cx - door_w // 2, door_top, cx + door_w // 2, usable_bot - 1],
                    fill=lerp_rgb(slate, charcoal, 0.35),
                    outline=paper,
                    width=2,
                )
                continue

            x0, x1 = cx - win_w // 2, cx + win_w // 2
            y0, y1 = row_center_y - win_h // 2, row_center_y + win_h // 2
            draw.rectangle(
                [x0 - 3, y0 - 3, x1 + 3, y1 + 3],
                fill=paper,
                outline=slate,
                width=1,
            )
            draw.rectangle([x0, y0, x1, y1], fill=glazing, outline=slate, width=1)
            draw.line(
                [(x0 + 2, y0 + 2), (x1 - 2, y0 + 2)], fill=glazing_hi, width=2
            )
            draw.line([((x0 + x1) // 2, y0), ((x0 + x1) // 2, y1)], fill=paper, width=1)
            draw.line([(x0, (y0 + y1) // 2), (x1, (y0 + y1) // 2)], fill=paper, width=1)
            draw.rectangle(
                [x0 - 5, y1 + 2, x1 + 5, y1 + 6],
                fill=lerp_rgb(paper, slate, 0.28),
            )

    return img


def render_procedural_roof(
    spec: BuildingSpec,
    size: tuple[int, int],
    palette: dict[str, str],
) -> Image.Image:
    """Render standing-seam architectural roof tile anchored to spec.roof & DESIGN.md."""
    w, h = size
    paper = hex_to_rgb(palette["mineral-paper"])
    slate = hex_to_rgb(palette["muted-slate-olive"])
    oxide = hex_to_rgb(palette["oxide-red"])
    roof_rgb = oxide if spec.protected else hex_to_rgb(spec.roof)

    base = lerp_rgb(roof_rgb, paper, 0.12)
    rib_dark = lerp_rgb(base, slate, 0.38)
    rib_light = lerp_rgb(base, paper, 0.22)

    img = Image.new("RGB", (w, h), base)
    draw = ImageDraw.Draw(img)

    seam_pitch = max(10, w // 18)
    for sx in range(0, w, seam_pitch):
        draw.line([(sx, 0), (sx, h - 1)], fill=rib_dark, width=2)
        if sx + 2 < w:
            draw.line([(sx + 2, 0), (sx + 2, h - 1)], fill=rib_light, width=1)

    course_pitch = max(16, h // 12)
    for sy in range(course_pitch, h, course_pitch):
        draw.line([(0, sy), (w - 1, sy)], fill=lerp_rgb(base, slate, 0.22), width=1)

    # Central ridge cap
    ridge_y = h // 2
    ridge_half = max(5, h // 28)
    draw.rectangle(
        [0, ridge_y - ridge_half, w - 1, ridge_y + ridge_half],
        fill=lerp_rgb(base, paper, 0.25),
        outline=rib_dark,
        width=1,
    )
    if spec.protected:
        # Oxide-red protected roof border verification strip
        draw.rectangle([2, 2, w - 3, h - 3], outline=paper, width=2)

    return img


def render_procedural_drone(
    part: str,
    drone: QuadcopterSpec,
    size: tuple[int, int],
    palette: dict[str, str],
) -> Image.Image:
    """Render quadcopter fuselage or avionics deck texture strictly in DESIGN.md palette."""
    w, h = size
    paper = hex_to_rgb(palette["mineral-paper"])
    slate = hex_to_rgb(palette["muted-slate-olive"])
    charcoal = hex_to_rgb(palette["deep-charcoal-olive"])
    lime = hex_to_rgb(palette["lime-signal"])
    oxide = hex_to_rgb(palette["oxide-red"])

    if part == "body":
        img = Image.new("RGB", (w, h), paper)
        draw = ImageDraw.Draw(img)
        m = max(10, w // 14)
        draw.rectangle([m, m, w - m, h - m], outline=slate, width=2)
        draw.line([(w // 2, m), (w // 2, h - m)], fill=slate, width=1)
        draw.line([(m, h // 2), (w - m, h // 2)], fill=slate, width=1)
        # Strictly rationed lime-signal & oxide-red datum ticks (The Rare Signal Rule)
        tick = max(8, w // 20)
        draw.rectangle([m + 4, m + 4, m + 4 + tick, m + 9], fill=lime)
        draw.rectangle([w - m - 4 - tick, m + 4, w - m - 4, m + 9], fill=oxide)
        return img

    # Avionics upper deck ("deck")
    deck_base = lerp_rgb(slate, charcoal, 0.25)
    img = Image.new("RGB", (w, h), deck_base)
    draw = ImageDraw.Draw(img)
    m = max(12, w // 12)
    draw.rectangle(
        [m, m, w - m, h - m],
        fill=slate,
        outline=paper,
        width=2,
    )
    for hatch_y in range(m + 18, h - m - 12, max(18, h // 8)):
        draw.line([(m + 12, hatch_y), (w - m - 12, hatch_y)], fill=paper, width=1)
    # Single lime-signal interlock nose indicator bar
    bar_w = max(14, w // 10)
    draw.rectangle(
        [w // 2 - bar_w // 2, m + 6, w // 2 + bar_w // 2, m + 11],
        fill=lime,
    )
    return img


# ---------------------------------------------------------------------------
# Sub-Technique B: Zoom-In Detail Pass (Protected clinic, School, Humanitarian)
# ---------------------------------------------------------------------------


def render_zoom_detail_tile(
    target: str,
    size: tuple[int, int],
    palette: dict[str, str],
    *,
    dry_run: bool = True,
    gemini_cli: str = DEFAULT_GEMINI_CLI,
    model: str = DEFAULT_MODEL,
    work_dir: Path | None = None,
    reuse_existing: bool = False,
) -> Image.Image:
    """Synthesize high-DPI safety/civic signage detail tile (Sub-Technique B)."""
    w, h = size
    paper = hex_to_rgb(palette["mineral-paper"])
    slate = hex_to_rgb(palette["muted-slate-olive"])
    oxide = hex_to_rgb(palette["oxide-red"])
    forest = hex_to_rgb(palette["cleared-forest"])
    ochre = hex_to_rgb(palette["ochre-amber"])
    teal = hex_to_rgb(palette["seafoam-teal"])
    white = hex_to_rgb(palette["alabaster-white"])

    if not dry_run:
        if target == "protected_clinic":
            emblem = "centered crisp non-Red-Cross white medical cross on cleared-forest green (#356419) square emblem with oxide-red (#b83d26) top safety bar"
        elif target == "school":
            emblem = "centered crisp minimalist geometric civic schoolhouse gable and clock emblem in muted-slate-olive (#353930) with ochre-amber (#d69223) top bar"
        else:
            emblem = "centered crisp minimalist humanitarian corridor chevron emblem in seafoam-teal (#4eb5a0) with oxide-red (#b83d26) bottom datum rule"
        prompt = (
            f"Full-bleed edge-to-edge flat orthographic UV signage plaque texture filling 100% of the square frame: "
            f"mineral-paper ({palette['mineral-paper']}) matte enamel face, {emblem}. "
            f"Flat unlit diffuse albedo texture, ZERO drop shadow, ZERO wall background, ZERO 3D slab bevels, "
            f"ZERO white outer margins, ZERO dimension lines, ZERO drafting crosshairs, ZERO text letters or words."
        )
        out_file = (work_dir or Path(tempfile.gettempdir())) / f"detail_{target}.png"
        return invoke_nb3_image(
            prompt, None, out_file, size, gemini_cli=gemini_cli, model=model, reuse_existing=reuse_existing
        )

    img = Image.new("RGB", (w, h), paper)
    draw = ImageDraw.Draw(img)
    pad = max(10, min(w, h) // 16)
    draw.rectangle([pad, pad, w - pad - 1, h - pad - 1], outline=slate, width=2)

    if target == "protected_clinic":
        # Oxide-red top directional rule + white cross on green plate (scene.js L472-485)
        bar_h = max(10, h // 18)
        draw.rectangle([pad, pad, w - pad - 1, pad + bar_h], fill=oxide)
        cx, cy = w // 2, h // 2 + bar_h // 3
        plate_r = min(w, h) // 3
        draw.rectangle(
            [cx - plate_r, cy - plate_r, cx + plate_r, cy + plate_r],
            fill=forest,
            outline=slate,
            width=2,
        )
        arm_len = int(plate_r * 0.68)
        arm_half = max(6, int(plate_r * 0.22))
        draw.rectangle(
            [cx - arm_half, cy - arm_len, cx + arm_half, cy + arm_len], fill=white
        )
        draw.rectangle(
            [cx - arm_len, cy - arm_half, cx + arm_len, cy + arm_half], fill=white
        )
    elif target == "school":
        # Ochre-amber civilian-buffer header rule + civic pediment & clock medallion
        bar_h = max(10, h // 18)
        draw.rectangle([pad, pad, w - pad - 1, pad + bar_h], fill=ochre)
        cx, cy = w // 2, h // 2 + bar_h // 2
        ped_w = int(w * 0.34)
        ped_h = int(h * 0.22)
        draw.polygon(
            [(cx - ped_w, cy + ped_h // 2), (cx + ped_w, cy + ped_h // 2), (cx, cy - ped_h)],
            fill=lerp_rgb(paper, slate, 0.18),
            outline=slate,
        )
        r = max(12, min(w, h) // 9)
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=white, outline=slate, width=2)
        draw.line([(cx, cy), (cx, cy - r + 4)], fill=slate, width=2)
        draw.line([(cx, cy), (cx + r - 5, cy)], fill=oxide, width=2)
    else:  # humanitarian_signage
        # Seafoam-teal humanitarian corridor header + relief-convoy bay chevrons
        bar_h = max(12, h // 16)
        draw.rectangle([pad, pad, w - pad - 1, pad + bar_h], fill=teal)
        inner_top = pad + bar_h + 14
        inner_bot = h - pad - 14
        mid_y = (inner_top + inner_bot) // 2
        draw.rectangle(
            [pad + 14, inner_top, w - pad - 15, inner_bot],
            fill=lerp_rgb(paper, teal, 0.14),
            outline=slate,
            width=2,
        )
        for idx in range(3):
            x_off = pad + 34 + idx * max(28, (w - 2 * pad - 90) // 3)
            draw.rectangle(
                [x_off, mid_y - 18, x_off + 22, mid_y + 18],
                fill=teal,
                outline=slate,
                width=1,
            )
        # Oxide-red hold-clearance datum line at base
        draw.rectangle(
            [pad + 14, inner_bot - 6, w - pad - 15, inner_bot], fill=oxide
        )

    return img


def composite_signage_inlay(
    facade: Image.Image, detail_tile: Image.Image
) -> Image.Image:
    """Composite zoomed Sub-Technique B signage badge cleanly onto building upper frieze."""
    result = facade.copy()
    fw, fh = result.size
    badge_w = max(36, fw // 4)
    badge_h = max(36, fh // 4)
    badge = detail_tile.resize((badge_w, badge_h), Image.Resampling.LANCZOS)
    bx = (fw - badge_w) // 2
    by = max(10, fh // 10)
    result.paste(badge, (bx, by))
    return result


# ---------------------------------------------------------------------------
# Shelf UV Packer, Bleed Gutter Compositor & <1.0 MB WebP Gate
# ---------------------------------------------------------------------------


def build_region_requests(
    buildings: list[BuildingSpec], drone: QuadcopterSpec
) -> list[RegionRequest]:
    """Build deterministic region allocation list for all 14 buildings, drone & signage."""
    requests: list[RegionRequest] = []
    # 1. Priority civic facades (384px shelf)
    for b in buildings:
        if b.name in PRIORITY_FACADE_BUILDINGS:
            requests.append(
                RegionRequest(
                    region_id=f"building:{b.slug}:facade",
                    category="building_facade",
                    subject_name=b.name,
                    part="facade",
                    slot_w=400,
                    slot_h=384,
                )
            )
    # 2. Remaining civic facades + 3 zoom-in detail tiles (320px shelves)
    for b in buildings:
        if b.name not in PRIORITY_FACADE_BUILDINGS:
            requests.append(
                RegionRequest(
                    region_id=f"building:{b.slug}:facade",
                    category="building_facade",
                    subject_name=b.name,
                    part="facade",
                    slot_w=340,
                    slot_h=320,
                )
            )
    for target in DETAIL_PASS_TARGETS:
        requests.append(
            RegionRequest(
                region_id=f"detail:{target}",
                category="zoom_detail",
                subject_name=target,
                part="signage",
                slot_w=340,
                slot_h=320,
            )
        )
    # 3. All 14 building roofs + 2 quadcopter regions (256px shelves)
    for b in buildings:
        requests.append(
            RegionRequest(
                region_id=f"building:{b.slug}:roof",
                category="building_roof",
                subject_name=b.name,
                part="roof",
                slot_w=256,
                slot_h=256,
            )
        )
    for part in ("body", "deck"):
        requests.append(
            RegionRequest(
                region_id=f"drone:{drone.slug}:{part}",
                category="drone",
                subject_name=drone.name,
                part=part,
                slot_w=256,
                slot_h=256,
            )
        )
    return requests


def validate_no_uv_overlap(
    regions: list[PackedRegion], atlas_size: int = ATLAS_SIZE
) -> None:
    """Verify every region stays inside [0, atlas_size] with strictly zero pairwise overlap."""
    seen_ids: set[str] = set()
    for reg in regions:
        if reg.region_id in seen_ids:
            raise ValueError(f"Duplicate region_id: {reg.region_id}")
        seen_ids.add(reg.region_id)

        if (
            reg.slot_x < 0
            or reg.slot_y < 0
            or reg.slot_w <= 0
            or reg.slot_h <= 0
            or reg.slot_x + reg.slot_w > atlas_size
            or reg.slot_y + reg.slot_h > atlas_size
        ):
            raise ValueError(f"Outer slot out of atlas bounds: {reg}")
        if (
            reg.x < reg.slot_x
            or reg.y < reg.slot_y
            or reg.w <= 0
            or reg.h <= 0
            or reg.x + reg.w > reg.slot_x + reg.slot_w
            or reg.y + reg.h > reg.slot_y + reg.slot_h
        ):
            raise ValueError(f"Inner rect out of slot bounds: {reg}")
        if not (0.0 <= reg.u0 < reg.u1 <= 1.0 and 0.0 <= reg.v0 < reg.v1 <= 1.0):
            raise ValueError(f"Normalized UV out of [0, 1] bounds: {reg}")

    for i in range(len(regions)):
        a = regions[i]
        for j in range(i + 1, len(regions)):
            b = regions[j]
            slot_separated = (
                a.slot_x + a.slot_w <= b.slot_x
                or b.slot_x + b.slot_w <= a.slot_x
                or a.slot_y + a.slot_h <= b.slot_y
                or b.slot_y + b.slot_h <= a.slot_y
            )
            if not slot_separated:
                raise ValueError(
                    f"Slot overlap between {a.region_id} and {b.region_id}"
                )
            uv_separated = (
                a.u1 <= b.u0 or b.u1 <= a.u0 or a.v1 <= b.v0 or b.v1 <= a.v0
            )
            if not uv_separated:
                raise ValueError(
                    f"UV overlap between {a.region_id} and {b.region_id}"
                )


def pack_uv_regions(
    requests: list[RegionRequest],
    atlas_size: int = ATLAS_SIZE,
    gutter: int = DEFAULT_GUTTER,
) -> list[PackedRegion]:
    """Pack region requests into shelves inside a single square atlas with bleed gutters."""
    if gutter < 0:
        raise ValueError("gutter must be non-negative")

    packed: list[PackedRegion] = []
    cursor_x = 0
    cursor_y = 0
    shelf_h = 0

    for req in requests:
        if req.slot_w <= 2 * gutter or req.slot_h <= 2 * gutter:
            raise ValueError(f"Slot too small for gutter={gutter}: {req}")
        if req.slot_w > atlas_size:
            raise ValueError(f"Region wider than atlas ({atlas_size}): {req}")

        if cursor_x + req.slot_w > atlas_size:
            cursor_x = 0
            cursor_y += shelf_h
            shelf_h = 0

        if cursor_y + req.slot_h > atlas_size:
            raise ValueError(
                f"Atlas overflow packing {req.region_id} at y={cursor_y}+{req.slot_h} > {atlas_size}"
            )

        inner_x = cursor_x + gutter
        inner_y = cursor_y + gutter
        inner_w = req.slot_w - 2 * gutter
        inner_h = req.slot_h - 2 * gutter

        # Three.js default flipY=true maps image top (y=0) -> v=1.0, bottom (y=H) -> v=0.0
        u0 = inner_x / atlas_size
        u1 = (inner_x + inner_w) / atlas_size
        v0 = 1.0 - (inner_y + inner_h) / atlas_size
        v1 = 1.0 - inner_y / atlas_size

        packed.append(
            PackedRegion(
                region_id=req.region_id,
                category=req.category,
                subject_name=req.subject_name,
                part=req.part,
                slot_x=cursor_x,
                slot_y=cursor_y,
                slot_w=req.slot_w,
                slot_h=req.slot_h,
                x=inner_x,
                y=inner_y,
                w=inner_w,
                h=inner_h,
                u0=u0,
                v0=v0,
                u1=u1,
                v1=v1,
            )
        )
        cursor_x += req.slot_w
        shelf_h = max(shelf_h, req.slot_h)

    validate_no_uv_overlap(packed, atlas_size=atlas_size)
    return packed


def paste_with_edge_bleed(
    atlas: Image.Image, tile: Image.Image, region: PackedRegion
) -> None:
    """Paste tile into region.px and extrude 1px borders into the gutter to prevent UV seam bleed."""
    fitted = (
        tile
        if tile.size == (region.w, region.h)
        else tile.resize((region.w, region.h), Image.Resampling.LANCZOS)
    )
    atlas.paste(fitted, (region.x, region.y))

    gutter_left = region.x - region.slot_x
    gutter_right = (region.slot_x + region.slot_w) - (region.x + region.w)
    gutter_top = region.y - region.slot_y
    gutter_bot = (region.slot_y + region.slot_h) - (region.y + region.h)

    if gutter_top > 0:
        top_strip = fitted.crop((0, 0, region.w, 1)).resize(
            (region.w, gutter_top), Image.Resampling.NEAREST
        )
        atlas.paste(top_strip, (region.x, region.slot_y))
    if gutter_bot > 0:
        bot_strip = fitted.crop((0, region.h - 1, region.w, region.h)).resize(
            (region.w, gutter_bot), Image.Resampling.NEAREST
        )
        atlas.paste(bot_strip, (region.x, region.y + region.h))
    if gutter_left > 0:
        left_strip = atlas.crop(
            (region.x, region.slot_y, region.x + 1, region.slot_y + region.slot_h)
        ).resize((gutter_left, region.slot_h), Image.Resampling.NEAREST)
        atlas.paste(left_strip, (region.slot_x, region.slot_y))
    if gutter_right > 0:
        right_strip = atlas.crop(
            (
                region.x + region.w - 1,
                region.slot_y,
                region.x + region.w,
                region.slot_y + region.slot_h,
            )
        ).resize((gutter_right, region.slot_h), Image.Resampling.NEAREST)
        atlas.paste(right_strip, (region.x + region.w, region.slot_y))


def encode_webp_under_budget(
    atlas: Image.Image,
    output_webp: Path,
    *,
    max_bytes: int = MAX_WEBP_BYTES,
) -> tuple[int, int]:
    """Encode 2048x2048 WebP with adaptive quality steps guaranteeing < max_bytes (< 1.0 MB)."""
    if atlas.size != (ATLAS_SIZE, ATLAS_SIZE):
        raise ValueError(f"Atlas must be {ATLAS_SIZE}x{ATLAS_SIZE}, got {atlas.size}")

    output_webp.parent.mkdir(parents=True, exist_ok=True)
    for quality in (86, 80, 74, 68, 60, 52, 44, 36):
        buf = io.BytesIO()
        atlas.save(buf, format="WEBP", quality=quality, method=4)
        payload = buf.getvalue()
        if 0 < len(payload) < max_bytes:
            tmp_path = output_webp.with_suffix(".webp.tmp")
            tmp_path.write_bytes(payload)
            tmp_path.replace(output_webp)
            return len(payload), quality

    raise RuntimeError(
        f"Could not encode {ATLAS_SIZE}x{ATLAS_SIZE} WebP strictly below {max_bytes} bytes"
    )


def generate_town_atlas(
    *,
    world_js_path: Path = DEFAULT_WORLD_JS,
    design_md_path: Path = DEFAULT_DESIGN_MD,
    output_webp: Path = DEFAULT_OUTPUT_WEBP,
    output_json: Path = DEFAULT_OUTPUT_JSON,
    work_dir: Path | None = None,
    dry_run: bool = False,
    blender_bin: str | None = None,
    gemini_cli: str = DEFAULT_GEMINI_CLI,
    model: str = DEFAULT_MODEL,
    export_clay: bool = True,
    reuse_existing: bool = False,
) -> dict[str, Any]:
    """Run full Wave 1B Sub-Techniques D -> A -> B -> single 2048x2048 WebP atlas pipeline."""
    palette = parse_design_palette(design_md_path)
    metres_per_unit, buildings, drone = parse_simulator_world(world_js_path)
    requests = build_region_requests(buildings, drone)
    packed_regions = pack_uv_regions(
        requests, atlas_size=ATLAS_SIZE, gutter=DEFAULT_GUTTER
    )
    region_by_id = {r.region_id: r for r in packed_regions}

    managed_tmp: tempfile.TemporaryDirectory[str] | None = None
    if work_dir is None:
        managed_tmp = tempfile.TemporaryDirectory(prefix="bounder-nb3-clay-")
        scratch = Path(managed_tmp.name)
    else:
        scratch = work_dir
        scratch.mkdir(parents=True, exist_ok=True)

    try:
        clay_manifest: dict[str, list[str]] = {}
        if export_clay:
            for b in buildings:
                views = render_clay_views(
                    b,
                    scratch / "clay" / b.slug,
                    palette,
                    blender_bin=blender_bin,
                    resolution=256 if dry_run else 512,
                )
                clay_manifest[b.name] = sorted(views.keys())
            drone_views = render_clay_views(
                drone,
                scratch / "clay" / drone.slug,
                palette,
                blender_bin=blender_bin,
                resolution=256 if dry_run else 512,
            )
            clay_manifest[drone.name] = sorted(drone_views.keys())

        # Sub-Technique B: Synthesize zoom-in detail tiles first so clinic & school facades get crisp inlays
        detail_tiles: dict[str, Image.Image] = {}
        if dry_run:
            for target in DETAIL_PASS_TARGETS:
                reg = region_by_id[f"detail:{target}"]
                detail_tiles[target] = render_zoom_detail_tile(
                    target,
                    (reg.w, reg.h),
                    palette,
                    dry_run=True,
                    gemini_cli=gemini_cli,
                    model=model,
                    work_dir=scratch / "nb3",
                )
        else:
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                detail_futs = {
                    pool.submit(
                        render_zoom_detail_tile,
                        target,
                        (region_by_id[f"detail:{target}"].w, region_by_id[f"detail:{target}"].h),
                        palette,
                        dry_run=False,
                        gemini_cli=gemini_cli,
                        model=model,
                        work_dir=scratch / "nb3",
                        reuse_existing=reuse_existing,
                    ): target
                    for target in DETAIL_PASS_TARGETS
                }
                for fut in concurrent.futures.as_completed(detail_futs):
                    detail_tiles[detail_futs[fut]] = fut.result()

        atlas = Image.new(
            "RGB", (ATLAS_SIZE, ATLAS_SIZE), hex_to_rgb(palette["mineral-paper"])
        )

        # Sub-Technique A + B composite for all 14 buildings + quadcopter (parallelized in live mode)
        live_images: dict[str, Image.Image] = {}
        if not dry_run:
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                futs: dict[concurrent.futures.Future[Image.Image], str] = {}
                for b in buildings:
                    facade_reg = region_by_id[f"building:{b.slug}:facade"]
                    roof_reg = region_by_id[f"building:{b.slug}:roof"]
                    clay_front = scratch / "clay" / b.slug / "front.png"
                    clay_top = scratch / "clay" / b.slug / "top_roof.png"
                    futs[
                        pool.submit(
                            invoke_nb3_image,
                            build_nb3_prompt(b.name, "facade", palette, b.colour, b.roof),
                            clay_front if clay_front.is_file() else None,
                            scratch / "nb3" / f"{b.slug}_facade.png",
                            (facade_reg.w, facade_reg.h),
                            gemini_cli=gemini_cli,
                            model=model,
                            reuse_existing=reuse_existing,
                        )
                    ] = f"building:{b.slug}:facade"
                    futs[
                        pool.submit(
                            invoke_nb3_image,
                            build_nb3_prompt(
                                b.name, "roof", palette, b.roof, palette["muted-slate-olive"]
                            ),
                            clay_top if clay_top.is_file() else None,
                            scratch / "nb3" / f"{b.slug}_roof.png",
                            (roof_reg.w, roof_reg.h),
                            gemini_cli=gemini_cli,
                            model=model,
                            reuse_existing=reuse_existing,
                        )
                    ] = f"building:{b.slug}:roof"
                for part in ("body", "deck"):
                    d_reg = region_by_id[f"drone:{drone.slug}:{part}"]
                    clay_iso = scratch / "clay" / drone.slug / "iso_ne.png"
                    futs[
                        pool.submit(
                            invoke_nb3_image,
                            build_nb3_prompt(
                                drone.name,
                                part,
                                palette,
                                drone.body_colour if part == "body" else drone.deck_colour,
                                palette["lime-signal"],
                            ),
                            clay_iso if clay_iso.is_file() else None,
                            scratch / "nb3" / f"drone_{part}.png",
                            (d_reg.w, d_reg.h),
                            gemini_cli=gemini_cli,
                            model=model,
                            reuse_existing=reuse_existing,
                        )
                    ] = f"drone:{drone.slug}:{part}"
                for fut in concurrent.futures.as_completed(futs):
                    live_images[futs[fut]] = fut.result()

        for b in buildings:
            facade_reg = region_by_id[f"building:{b.slug}:facade"]
            roof_reg = region_by_id[f"building:{b.slug}:roof"]

            if dry_run:
                facade_img = render_procedural_facade(
                    b, (facade_reg.w, facade_reg.h), palette
                )
                roof_img = render_procedural_roof(
                    b, (roof_reg.w, roof_reg.h), palette
                )
            else:
                facade_img = live_images[f"building:{b.slug}:facade"]
                roof_img = live_images[f"building:{b.slug}:roof"]

            if b.name == "Protected clinic":
                facade_img = composite_signage_inlay(
                    facade_img, detail_tiles["protected_clinic"]
                )
            elif b.name == "School":
                facade_img = composite_signage_inlay(facade_img, detail_tiles["school"])
            elif b.name == "Community hall":
                facade_img = composite_signage_inlay(
                    facade_img, detail_tiles["humanitarian_signage"]
                )

            paste_with_edge_bleed(atlas, facade_img, facade_reg)
            paste_with_edge_bleed(atlas, roof_img, roof_reg)

        # Pack standalone zoom-in detail regions
        for target, tile_img in detail_tiles.items():
            paste_with_edge_bleed(atlas, tile_img, region_by_id[f"detail:{target}"])

        # Pack quadcopter fuselage & deck regions
        for part in ("body", "deck"):
            d_reg = region_by_id[f"drone:{drone.slug}:{part}"]
            if dry_run:
                d_img = render_procedural_drone(
                    part, drone, (d_reg.w, d_reg.h), palette
                )
            else:
                d_img = live_images[f"drone:{drone.slug}:{part}"]
            paste_with_edge_bleed(atlas, d_img, d_reg)

        webp_bytes, webp_quality = encode_webp_under_budget(
            atlas, output_webp, max_bytes=MAX_WEBP_BYTES
        )

        buildings_manifest: dict[str, Any] = {}
        for b in buildings:
            entry: dict[str, Any] = {
                "index": b.index,
                "name": b.name,
                "slug": b.slug,
                "colour": b.colour,
                "roof": b.roof,
                "protected": b.protected,
                "hasChimney": b.has_chimney,
                "facing": b.facing,
                "visibleBounds": b.visible_bounds,
                "facade": region_by_id[f"building:{b.slug}:facade"].to_manifest_entry(),
                "roofRegion": region_by_id[f"building:{b.slug}:roof"].to_manifest_entry(),
            }
            if b.name == "Protected clinic":
                entry["detailRegion"] = region_by_id[
                    "detail:protected_clinic"
                ].to_manifest_entry()
            elif b.name == "School":
                entry["detailRegion"] = region_by_id["detail:school"].to_manifest_entry()
            buildings_manifest[b.name] = entry

        manifest: dict[str, Any] = {
            "schema": "bounder-nb3-town-atlas/v1",
            "wave": "1B",
            "sub_techniques": ["D", "A", "B"],
            "model": model,
            "dry_run": dry_run,
            "atlas_webp": output_webp.name,
            "width": ATLAS_SIZE,
            "height": ATLAS_SIZE,
            "flipY": True,
            "gutter_px": DEFAULT_GUTTER,
            "webp_bytes": webp_bytes,
            "max_webp_bytes": MAX_WEBP_BYTES,
            "webp_quality": webp_quality,
            "metres_per_unit": metres_per_unit,
            "palette": {
                k: palette[k]
                for k in (
                    "mineral-paper",
                    "muted-slate-olive",
                    "lime-signal",
                    "oxide-red",
                    "deep-charcoal-olive",
                    "seafoam-teal",
                    "ochre-amber",
                )
            },
            "clay_views_rendered": clay_manifest,
            "buildings": buildings_manifest,
            "drone": {
                "spec": asdict(drone),
                "body": region_by_id[f"drone:{drone.slug}:body"].to_manifest_entry(),
                "deck": region_by_id[f"drone:{drone.slug}:deck"].to_manifest_entry(),
            },
            "details": {
                target: region_by_id[f"detail:{target}"].to_manifest_entry()
                for target in DETAIL_PASS_TARGETS
            },
            "regions": [r.to_manifest_entry() for r in packed_regions],
        }

        output_json.parent.mkdir(parents=True, exist_ok=True)
        output_json.write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        return manifest
    finally:
        if managed_tmp is not None:
            managed_tmp.cleanup()


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Generate Bounder Wave 1B single 2048x2048 WebP town + drone UV atlas."
    )
    parser.add_argument(
        "--world-js",
        type=Path,
        default=DEFAULT_WORLD_JS,
        help="Path to Bounder/simulator-world.js",
    )
    parser.add_argument(
        "--design-md",
        type=Path,
        default=DEFAULT_DESIGN_MD,
        help="Path to Bounder/DESIGN.md",
    )
    parser.add_argument(
        "--output-webp",
        type=Path,
        default=DEFAULT_OUTPUT_WEBP,
        help="Destination 2048x2048 WebP atlas (< 1.0 MB)",
    )
    parser.add_argument(
        "--output-json",
        type=Path,
        default=DEFAULT_OUTPUT_JSON,
        help="Destination JSON UV manifest (assets/nb3-town-atlas.json)",
    )
    parser.add_argument(
        "--work-dir",
        type=Path,
        default=None,
        help="Optional working directory for Sub-Technique D clay views and intermediate renders",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Use deterministic DESIGN.md mineral-paper/oxide-red procedural fallback instead of live gemini-api calls",
    )
    parser.add_argument(
        "--blender",
        type=str,
        default=None,
        help="Optional headless Blender binary path/name for Sub-Technique D clay renders",
    )
    parser.add_argument(
        "--gemini-cli",
        type=str,
        default=DEFAULT_GEMINI_CLI,
        help="Gemini CLI executable (default: gemini-api)",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=DEFAULT_MODEL,
        help="Image generation model (default: gemini-nano-banana-3)",
    )
    parser.add_argument(
        "--skip-clay",
        action="store_true",
        help="Skip intermediate clay render export when running procedural dry-run",
    )
    parser.add_argument(
        "--reuse-existing",
        action="store_true",
        help="Reuse already generated tile PNGs in work-dir/nb3 when resuming live runs",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    manifest = generate_town_atlas(
        world_js_path=args.world_js,
        design_md_path=args.design_md,
        output_webp=args.output_webp,
        output_json=args.output_json,
        work_dir=args.work_dir,
        dry_run=args.dry_run,
        blender_bin=args.blender,
        gemini_cli=args.gemini_cli,
        model=args.model,
        export_clay=not args.skip_clay,
        reuse_existing=bool(args.reuse_existing),
    )
    print(
        f"Packed {len(manifest['regions'])} UV regions ({len(manifest['buildings'])} buildings + drone + details) -> "
        f"{args.output_webp} ({manifest['webp_bytes']} bytes, quality={manifest['webp_quality']}) & {args.output_json}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
