"""Shared drawing helpers for the AWS-poster pictures (sync-import, sync-index, answer-generation).

Same style as build_sync_architecture.py: official AWS Architecture Icons from aws-icons/ (inlined, so each SVG
stands alone), an AWS Cloud frame, phase panels with a light tinted header, labelled arrows and an
Observability band. No grey fills. Every label must match the synthesized templates and the code.
Render a PNG from an SVG with Playwright's chrome-headless-shell:
  <chrome-headless-shell> --screenshot=<name>.png --window-size=<W>,<H> --force-device-scale-factor=2 \\
    --hide-scrollbars file://$PWD/docs/assets/diagrams/<name>.svg
"""
from __future__ import annotations

import base64
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
ICONS = HERE / "aws-icons"
FONT = "'Amazon Ember', Arial, Helvetica, sans-serif"
INK, MUTED = "#16191F", "#414D5C"
DATA, CONTROL, MONITOR = "#1A73E8", "#232F3E", "#D45B07"
EXEC = "#E7157B"  # execution boundary (Step Functions colour)
GREEN, RED = "#1D8102", "#D13212"
STYLES = {"data": (DATA, "", 2.6), "control": (CONTROL, ' stroke-dasharray="7 5"', 2),
          "monitor": (MONITOR, ' stroke-dasharray="2 5" stroke-linecap="round"', 2.4)}


class Poster:
    def __init__(self, width: int, height: int) -> None:
        self.w, self.h = width, height
        self.out: list[str] = [f'<rect width="{width}" height="{height}" fill="#FFFFFF"/>', "<defs>" + "".join(
            f'<marker id="head-{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
            f'orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="{c}"/></marker>'
            for k, (c, _, _) in STYLES.items()) + "</defs>"]

    def icon(self, name, x, y, size=56):
        data = base64.b64encode((ICONS / f"{name}.svg").read_bytes()).decode()
        self.out.append(f'<image x="{x}" y="{y}" width="{size}" height="{size}" href="data:image/svg+xml;base64,{data}"/>')

    def text(self, x, y, lines, size=15, weight="normal", anchor="start", color=INK, gap=None):
        gap = gap or size * 1.25
        for i, line in enumerate([lines] if isinstance(lines, str) else lines):
            w = "bold" if (weight == "first-bold" and i == 0) or weight == "bold" else "normal"
            self.out.append(f'<text x="{x}" y="{y + i * gap}" font-family="{FONT}" font-size="{size}" font-weight="{w}" '
                            f'text-anchor="{anchor}" fill="{color}">{escape(line)}</text>')

    def box(self, x, y, w, h, fill="#FFFFFF", stroke="#8C9BAD", r=10, width=1.5, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" '
                        f'stroke-width="{width}"{d}/>')

    def panel(self, x, y, w, h, title, purpose, tint="#DCEBFF", border="#7AA7E0"):
        self.box(x, y, w, h, stroke=border, width=2)
        self.out.append(f'<path d="M{x} {y + 10} a10 10 0 0 1 10 -10 h{w - 20} a10 10 0 0 1 10 10 v34 h-{w} z" fill="{tint}"/>')
        self.text(x + 18, y + 30, title, size=21, weight="bold")
        self.text(x + 18, y + 70, purpose, size=15, color=MUTED)

    def pill(self, x, y, w, label):
        h = 34
        self.box(x, y, w, h, fill="#EEF5FF", stroke="#9DBCE6", r=h / 2)
        cx, cy = x + 22, y + h / 2
        self.out.append(f'<circle cx="{cx}" cy="{cy}" r="9" fill="none" stroke="{CONTROL}" stroke-width="1.6"/>'
                        f'<path d="M{cx - 4} {cy} l3 3 l5 -6" fill="none" stroke="{CONTROL}" stroke-width="1.8"/>')
        self.text(x + 40, y + 22, label, size=14, weight="bold")

    def arrow(self, points, kind, label=None, at=None, anchor="middle"):
        color, dash, width = STYLES[kind]
        d = "M" + " L".join(f"{x} {y}" for x, y in points)
        self.out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}"{dash} marker-end="url(#head-{kind})"/>')
        if label:
            lx, ly = at
            lines = [label] if isinstance(label, str) else label
            width_px = max(len(s) for s in lines) * 7.1 + 14
            x0 = lx - width_px / 2 if anchor == "middle" else lx - 7
            self.box(x0, ly - 15, width_px, 19 * len(lines) + 6, fill="#FFFFFF", stroke=color, r=8, width=1)
            self.text(lx, ly, lines, size=13, anchor=anchor, color=color, gap=19)

    def service(self, name, x, y, lines, size=56, where="right"):
        self.icon(name, x, y, size)
        if where == "right":
            self.text(x + size + 12, y + size / 2 - (len(lines) - 1) * 9 + 5, lines, size=15, weight="first-bold", gap=18)
        else:
            self.text(x + size / 2, y + size + 20, lines, size=15, weight="first-bold", anchor="middle", gap=18)

    def chip(self, x, y, w, h, lines, size=12, fill="#FFFFFF", stroke=CONTROL):
        self.box(x, y, w, h, fill=fill, stroke=stroke, r=7, width=1.3)
        self.text(x + 9, y + 16, lines, size=size, weight="first-bold", gap=size + 3)

    def execution(self, x, y, w, h, title, sub):
        self.box(x, y, w, h, fill="#FFFFFF", stroke=EXEC, r=10, width=2, dash="8 5")
        self.icon("AWSStepFunctions", x + 8, y + 8, 30)
        self.text(x + 46, y + 22, title, size=14, weight="bold")
        self.text(x + 46, y + 39, sub, size=12, color=MUTED)

    def header(self, title, subtitle, note, execution_key=True):
        self.icon("AWSCloudlogo", 24, 18, 60)
        self.out.append(f'<line x1="98" y1="22" x2="98" y2="80" stroke="{INK}" stroke-width="2"/>')
        self.text(116, 50, title, size=31, weight="bold")
        self.text(116, 76, subtitle, size=16, color=MUTED)
        self.text(116, 97, note, size=13, color=MUTED, weight="bold")
        lx = self.w - 250
        for i, (kind, label) in enumerate((("data", "Data flow"), ("control", "Control flow"), ("monitor", "Monitoring"))):
            y = 22 + i * 22
            color, dash, width = STYLES[kind]
            self.out.append(f'<line x1="{lx}" y1="{y}" x2="{lx + 50}" y2="{y}" stroke="{color}" stroke-width="{width}"{dash} '
                            f'marker-end="url(#head-{kind})"/>')
            self.text(lx + 62, y + 5, label, size=14, color=color, weight="bold")
        if execution_key:
            self.box(lx, 80, 50, 16, fill="#FFFFFF", stroke=EXEC, r=4, width=2, dash="6 4")
            self.text(lx + 62, 93, "1 execution", size=14, color=EXEC, weight="bold")

    def cloud(self, x, y, w, h, label="AWS Cloud (account, eu-west-1)"):
        self.box(x, y, w, h, stroke=CONTROL, r=6, width=1.8)
        self.icon("AWSCloudlogo", x, y, 40)
        self.text(x + 50, y + 26, label, size=17, weight="bold")

    def save(self, name, aria):
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" height="{self.h}" '
               f'role="img" aria-label="{escape(aria)}">' + "".join(self.out) + "</svg>")
        (HERE / f"{name}.svg").write_text(svg, encoding="utf-8")
        print(f"wrote {HERE / f'{name}.svg'} ({len(svg) // 1024} KB)")
