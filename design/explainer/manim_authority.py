"""Bounder authority scene. Deterministic, silent, 420 frames at 30 fps.

Render from the repository root:
  tmp/explainer-tools/python/bin/python -m manim -qh --fps 30 \
    --resolution 1920,1080 --media_dir design/explainer/output/manim \
    design/explainer/manim_authority.py NarrowingAuthority
"""
from manim import (
    Scene, RoundedRectangle, Text, Dot, Line, VGroup, Create, FadeIn,
    Transform, AnimationGroup, linear, smooth, config,
)
import numpy as np

INK = "#11130f"
PAPER = "#e9ece6"
LIME = "#c9ff57"
config.background_color = INK
config.pixel_width = 1920
config.pixel_height = 1080
config.frame_rate = 30


class NarrowingAuthority(Scene):
    """Three nested regions retain their boundaries as delegated scope contracts."""

    def construct(self):
        # Geometry stays well inside the 16:9 safe area. Each later region is
        # wholly contained by the earlier one, including during interpolation.
        self.camera.background_color = INK
        specs = [
            (10.6, 5.7, (0.0, 0.0, 0.0), "Organisation", (-4.82, 2.24, 0)),
            (7.0, 3.72, (0.0, -0.69, 0.0), "Mission", (-3.02, 0.58, 0)),
            (3.8, 1.74, (0.0, -1.38, 0.0), "Device", (-1.42, -1.03, 0)),
        ]
        frames = []
        labels = []
        for index, (width, height, centre, label, label_position) in enumerate(specs):
            frame = RoundedRectangle(
                width=width, height=height, corner_radius=0.13,
                stroke_color=LIME, stroke_width=2.1 + index * 0.25,
                fill_color=LIME, fill_opacity=0.018 + index * 0.014,
            ).move_to(centre)
            frames.append(frame)
            text = Text(label, font="Arial", font_size=36, color=PAPER)
            text.move_to(label_position, aligned_edge=np.array([-1.0, 0.0, 0.0]))
            labels.append(text)

        # The path sits on the right of the labels, inside even the smallest
        # region. Its three stations follow the exact envelope hierarchy.
        stations = [np.array([1.1, y, 0.0]) for y in (1.76, 0.1, -1.64)]
        nodes = [Dot(point, radius=0.045, color=LIME) for point in stations]
        links = [Line(stations[i], stations[i + 1], color=LIME, stroke_width=1.3)
                 for i in range(2)]

        self.wait(0.8)
        self.play(Create(frames[0]), FadeIn(labels[0]), FadeIn(nodes[0]), run_time=1.2)
        self.wait(1.0)

        mission = frames[0].copy()
        self.add(mission)
        self.play(
            Transform(mission, frames[1]), FadeIn(labels[1]),
            Create(links[0]), FadeIn(nodes[1]), run_time=2.0, rate_func=smooth,
        )
        self.wait(1.4)

        device = mission.copy()
        self.add(device)
        self.play(
            Transform(device, frames[2]), FadeIn(labels[2]),
            Create(links[1]), FadeIn(nodes[2]), run_time=2.0, rate_func=smooth,
        )
        self.wait(1.4)

        # One pulse traverses the settled hierarchy. Boundaries remain fixed:
        # travel conveys delegation, never widening or actuator authority.
        pulse = Dot(stations[0], radius=0.082, color=PAPER)
        self.add(pulse)
        self.play(pulse.animate.move_to(stations[1]), run_time=1.1, rate_func=linear)
        self.play(pulse.animate.move_to(stations[2]), run_time=1.1, rate_func=linear)
        self.wait(2.0)
