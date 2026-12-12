#!/usr/bin/env python3
"""Pure-Python pytest / unittest suite for Bounder Wave 1B single-atlas pipeline."""

from __future__ import annotations

from dataclasses import replace
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from PIL import Image

SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import nb3_town_atlas as nb3  # noqa: E402

EXPECTED_14_BUILDINGS = [
    "Bakery",
    "Townhouse",
    "Library",
    "Workshop",
    "Civic offices",
    "Cafe",
    "Apartments",
    "Protected clinic",
    "Residences",
    "Corner shop",
    "Terrace",
    "Hotel",
    "School",
    "Community hall",
]


class TestNb3TownAtlasPipeline(unittest.TestCase):
    """Validate Wave 1B Sub-Techniques D, A, B, UV packing, palette & <1.0 MB gate."""

    def test_parse_all_14_raw_building_specs_and_quadcopter(self) -> None:
        metres_per_unit, buildings, drone = nb3.parse_simulator_world(
            nb3.DEFAULT_WORLD_JS
        )
        self.assertAlmostEqual(metres_per_unit, 2.7, places=6)
        self.assertEqual(len(buildings), 14)
        self.assertEqual([b.name for b in buildings], EXPECTED_14_BUILDINGS)

        clinic = next(b for b in buildings if b.name == "Protected clinic")
        self.assertTrue(clinic.protected)
        self.assertEqual(clinic.roof, "#b83d26")
        self.assertEqual(clinic.colour, "#e4e8e0")
        self.assertEqual(clinic.facing, 1)

        school = next(b for b in buildings if b.name == "School")
        self.assertFalse(school.protected)
        self.assertEqual(school.facing, -1)  # z=7.2 > 5 -> fronts northern road

        # Verify AABB visibleBounds match simulator-world.js invariants and never overlap
        for idx, b in enumerate(buildings):
            self.assertEqual(b.has_chimney, (idx % 3) == 0)
            vb = b.visible_bounds
            self.assertLess(vb["minX"], vb["maxX"])
            self.assertEqual(vb["minY"], 0.0)
            self.assertGreater(vb["maxY"], b.height)
            self.assertLess(vb["minZ"], vb["maxZ"])

        for i in range(len(buildings)):
            for j in range(i + 1, len(buildings)):
                left = buildings[i].visible_bounds
                right = buildings[j].visible_bounds
                separated = (
                    left["maxX"] <= right["minX"]
                    or right["maxX"] <= left["minX"]
                    or left["maxZ"] <= right["minZ"]
                    or right["maxZ"] <= left["minZ"]
                )
                self.assertTrue(
                    separated,
                    f"{buildings[i].name} and {buildings[j].name} visibleBounds overlap",
                )

        self.assertEqual(drone.name, "Quadcopter")
        self.assertEqual(len(drone.rotor_offsets), 4)
        self.assertEqual(drone.body_colour, "#e9ece6")
        self.assertEqual(drone.deck_colour, "#353930")

    def test_design_md_hex_palette_adherence(self) -> None:
        palette = nb3.parse_design_palette(nb3.DEFAULT_DESIGN_MD)
        self.assertEqual(palette["mineral-paper"], "#e9ece6")
        self.assertEqual(palette["muted-slate-olive"], "#353930")
        self.assertEqual(palette["lime-signal"], "#a8cb67")
        self.assertEqual(palette["oxide-red"], "#b83d26")
        self.assertEqual(palette["deep-charcoal-olive"], "#11130f")
        self.assertEqual(palette["seafoam-teal"], "#4eb5a0")
        self.assertEqual(palette["ochre-amber"], "#d69223")

        # Sub-Technique B Protected clinic signage must use DESIGN.md mineral-paper & oxide-red
        clinic_tile = nb3.render_zoom_detail_tile(
            "protected_clinic", (160, 160), palette, dry_run=True
        )
        clinic_pixels = set(clinic_tile.getdata())
        self.assertIn(nb3.hex_to_rgb("#e9ece6"), clinic_pixels)
        self.assertIn(nb3.hex_to_rgb("#b83d26"), clinic_pixels)
        self.assertIn(nb3.hex_to_rgb("#356419"), clinic_pixels)
        self.assertIn(nb3.hex_to_rgb("#ffffff"), clinic_pixels)

        # Quadcopter procedural body must obey DESIGN.md 'The Rare Signal Rule' (<5% lime-signal)
        _, _, drone = nb3.parse_simulator_world(nb3.DEFAULT_WORLD_JS)
        drone_tile = nb3.render_procedural_drone("body", drone, (128, 128), palette)
        raw_pixels = list(drone_tile.getdata())
        lime_rgb = nb3.hex_to_rgb("#a8cb67")
        paper_rgb = nb3.hex_to_rgb("#e9ece6")
        slate_rgb = nb3.hex_to_rgb("#353930")
        self.assertIn(paper_rgb, raw_pixels)
        self.assertIn(slate_rgb, raw_pixels)
        self.assertIn(lime_rgb, raw_pixels)
        lime_ratio = sum(1 for px in raw_pixels if px == lime_rgb) / len(raw_pixels)
        self.assertLess(lime_ratio, 0.05)

    def test_uv_packing_has_zero_overlap_across_all_33_regions(self) -> None:
        _, buildings, drone = nb3.parse_simulator_world(nb3.DEFAULT_WORLD_JS)
        requests = nb3.build_region_requests(buildings, drone)
        # 14 facades + 14 roofs + 3 zoom-in signage tiles + 2 drone tiles = 33 regions
        self.assertEqual(len(requests), 33)

        packed = nb3.pack_uv_regions(requests, atlas_size=2048, gutter=4)
        self.assertEqual(len(packed), 33)
        nb3.validate_no_uv_overlap(packed, atlas_size=2048)

        for idx, reg in enumerate(packed):
            self.assertGreaterEqual(reg.slot_x, 0)
            self.assertGreaterEqual(reg.slot_y, 0)
            self.assertLessEqual(reg.slot_x + reg.slot_w, 2048)
            self.assertLessEqual(reg.slot_y + reg.slot_h, 2048)
            self.assertEqual(reg.x, reg.slot_x + 4)
            self.assertEqual(reg.y, reg.slot_y + 4)
            self.assertEqual(reg.w, reg.slot_w - 8)
            self.assertEqual(reg.h, reg.slot_h - 8)
            self.assertGreaterEqual(reg.u0, 0.0)
            self.assertLess(reg.u0, reg.u1)
            self.assertLessEqual(reg.u1, 1.0)
            self.assertGreaterEqual(reg.v0, 0.0)
            self.assertLess(reg.v0, reg.v1)
            self.assertLessEqual(reg.v1, 1.0)

            for other in packed[idx + 1 :]:
                px_disjoint = (
                    reg.x + reg.w <= other.x
                    or other.x + other.w <= reg.x
                    or reg.y + reg.h <= other.y
                    or other.y + other.h <= reg.y
                )
                uv_disjoint = (
                    reg.u1 <= other.u0
                    or other.u1 <= reg.u0
                    or reg.v1 <= other.v0
                    or other.v1 <= reg.v0
                )
                self.assertTrue(px_disjoint, f"Pixel overlap: {reg} vs {other}")
                self.assertTrue(uv_disjoint, f"UV overlap: {reg} vs {other}")

        # Overlap detector must reject colliding UV slots
        colliding = list(packed)
        colliding[1] = replace(
            colliding[1],
            region_id="collision:test",
            slot_x=colliding[0].slot_x + 10,
            slot_y=colliding[0].slot_y + 10,
        )
        with self.assertRaises(ValueError):
            nb3.validate_no_uv_overlap(colliding, atlas_size=2048)

    def test_clay_exporter_and_gemini_nb3_cli_invocation(self) -> None:
        palette = nb3.parse_design_palette(nb3.DEFAULT_DESIGN_MD)
        _, buildings, _ = nb3.parse_simulator_world(nb3.DEFAULT_WORLD_JS)
        clinic = next(b for b in buildings if b.name == "Protected clinic")

        with tempfile.TemporaryDirectory(prefix="bounder-nb3-unit-") as tmp:
            tmp_dir = Path(tmp)
            clay_views = nb3.render_clay_views(
                clinic, tmp_dir / "clay", palette, blender_bin=None, resolution=128
            )
            self.assertEqual(sorted(clay_views.keys()), ["front", "iso_ne", "top_roof"])
            for view_path in clay_views.values():
                self.assertTrue(view_path.is_file())
                with Image.open(view_path) as im:
                    self.assertEqual(im.size, (128, 128))

            # Verify Sub-Technique A invokes `gemini-api image -m gemini-nano-banana-3`
            nb3_out = tmp_dir / "nb3_out.png"

            def fake_run(cmd: list[str], **kwargs: object) -> mock.Mock:
                self.assertEqual(cmd[:2], ["gemini-api", "image"])
                self.assertEqual(cmd[3:5], ["-m", "gemini-nano-banana-3"])
                self.assertIn("--out", cmd)
                self.assertIn("-i", cmd)
                Image.new("RGB", (256, 256), (233, 236, 230)).save(nb3_out, format="PNG")
                return mock.Mock(returncode=0)

            with mock.patch("nb3_town_atlas.subprocess.run", side_effect=fake_run) as run_mock:
                prompt = nb3.build_nb3_prompt(
                    clinic.name, "facade", palette, clinic.colour, clinic.roof
                )
                synthesized = nb3.invoke_nb3_image(
                    prompt, clay_views["front"], nb3_out, (392, 376)
                )
                self.assertEqual(run_mock.call_count, 1)
                self.assertEqual(synthesized.size, (392, 376))

    def test_dry_run_cli_end_to_end_and_webp_strictly_under_1mb(self) -> None:
        with tempfile.TemporaryDirectory(prefix="bounder-nb3-e2e-") as tmp:
            tmp_dir = Path(tmp)
            out_webp = tmp_dir / "nb3-town-atlas.webp"
            out_json = tmp_dir / "nb3-town-atlas.json"
            work_dir = tmp_dir / "work"

            rc = nb3.main(
                [
                    "--dry-run",
                    "--output-webp",
                    str(out_webp),
                    "--output-json",
                    str(out_json),
                    "--work-dir",
                    str(work_dir),
                ]
            )
            self.assertEqual(rc, 0)
            self.assertTrue(out_webp.is_file())
            self.assertTrue(out_json.is_file())

            webp_size = out_webp.stat().st_size
            self.assertGreater(webp_size, 0)
            self.assertLess(
                webp_size,
                1_000_000,
                f"WebP atlas {webp_size} bytes exceeded 1.0 MB budget",
            )

            with Image.open(out_webp) as atlas_img:
                self.assertEqual(atlas_img.format, "WEBP")
                self.assertEqual(atlas_img.size, (2048, 2048))

            manifest = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual(manifest["schema"], "bounder-nb3-town-atlas/v1")
            self.assertEqual(manifest["wave"], "1B")
            self.assertEqual(manifest["sub_techniques"], ["D", "A", "B"])
            self.assertEqual(manifest["width"], 2048)
            self.assertEqual(manifest["height"], 2048)
            self.assertTrue(manifest["flipY"])
            self.assertEqual(manifest["webp_bytes"], webp_size)
            self.assertLess(manifest["webp_bytes"], 1_000_000)
            self.assertEqual(sorted(manifest["buildings"].keys()), sorted(EXPECTED_14_BUILDINGS))
            self.assertIn("detailRegion", manifest["buildings"]["Protected clinic"])
            self.assertIn("detailRegion", manifest["buildings"]["School"])
            self.assertIn("humanitarian_signage", manifest["details"])
            self.assertIn("body", manifest["drone"])
            self.assertIn("deck", manifest["drone"])

    def test_threejs_loader_and_world_collision_invariants(self) -> None:
        loader_path = REPO_ROOT / "simulator" / "nb3-atlas-loader.js"
        world_path = REPO_ROOT / "simulator-world.js"
        self.assertTrue(loader_path.is_file())

        loader_src = loader_path.read_text(encoding="utf-8")
        world_src = world_path.read_text(encoding="utf-8")

        # Verify quality gate & byte budget in Three.js loader
        self.assertIn('startingQualityReason === ""', loader_src)
        self.assertIn("MAX_NB3_ATLAS_WEBP_BYTES = 1_000_000", loader_src)
        self.assertIn("sourceMaterial.clone()", loader_src)
        self.assertNotIn("Gaussian", loader_src)
        self.assertNotIn(".splat", loader_src)

        # Verify simulator-world.js AABB collision check remains completely intact
        self.assertIn("const segmentIntersectsExpandedBuilding = (start, end, building, clearance) => {", world_src)


if __name__ == "__main__":
    unittest.main()
