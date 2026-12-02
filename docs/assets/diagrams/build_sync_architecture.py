"""Builds sync-architecture.svg: the AWS architecture of the document sync (ADR-0022).

Official AWS Architecture Icons (aws-icons@3.2.0, in aws-icons/) are inlined, so the SVG stands alone.
Run: python3 docs/assets/diagrams/build_sync_architecture.py
"""
from __future__ import annotations

import base64
from datetime import datetime, timezone
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
STAMP = datetime.now(timezone.utc)
DEPLOYED = "02 December 2026, 01:35 UTC"  # update after each deploy the picture describes
ICONS = HERE / "aws-icons"
W, H = 1700, 1060
FONT = "'Amazon Ember', Arial, Helvetica, sans-serif"
INK, MUTED = "#16191F", "#414D5C"
DATA, CONTROL, MONITOR = "#1A73E8", "#232F3E", "#D45B07"
out: list[str] = []


def icon(name: str, x: float, y: float, size: float = 56) -> None:
    data = base64.b64encode((ICONS / f"{name}.svg").read_bytes()).decode()
    out.append(f'<image x="{x}" y="{y}" width="{size}" height="{size}" href="data:image/svg+xml;base64,{data}"/>')


def text(x, y, lines, size=15, weight="normal", anchor="start", color=INK, gap=None):
    gap = gap or size * 1.25
    for i, line in enumerate([lines] if isinstance(lines, str) else lines):
        w = "bold" if (weight == "first-bold" and i == 0) or weight == "bold" else "normal"
        out.append(f'<text x="{x}" y="{y + i * gap}" font-family="{FONT}" font-size="{size}" font-weight="{w}" '
                   f'text-anchor="{anchor}" fill="{color}">{escape(line)}</text>')


def box(x, y, w, h, fill="#FFFFFF", stroke="#8C9BAD", r=10, width=1.5, dash=None):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"{d}/>')


def panel(x, y, w, h, title, purpose, tint="#DCEBFF", border="#7AA7E0"):
    box(x, y, w, h, stroke=border, width=2)
    out.append(f'<path d="M{x} {y + 10} a10 10 0 0 1 10 -10 h{w - 20} a10 10 0 0 1 10 10 v34 h-{w} z" fill="{tint}"/>')
    text(x + 18, y + 30, title, size=21, weight="bold")
    text(x + 18, y + 70, purpose, size=15, color=MUTED)


def pill(x, y, w, lines, h=None):
    lines = [lines] if isinstance(lines, str) else lines
    h = h or 14 + 19 * len(lines)
    box(x, y, w, h, fill="#EEF5FF", stroke="#9DBCE6", r=h / 2 if len(lines) == 1 else 12)
    cx, cy = x + 22, y + h / 2
    out.append(f'<circle cx="{cx}" cy="{cy}" r="9" fill="none" stroke="{CONTROL}" stroke-width="1.6"/>'
               f'<path d="M{cx - 4} {cy} l3 3 l5 -6" fill="none" stroke="{CONTROL}" stroke-width="1.8"/>')
    text(x + 40, y + 21 + (h - 14 - 19 * len(lines)) / 2, lines, size=14, weight="bold" if len(lines) == 1 else "normal", gap=19)


STYLES = {"data": (DATA, "", 2.6), "control": (CONTROL, ' stroke-dasharray="7 5"', 2), "monitor": (MONITOR, ' stroke-dasharray="2 5" stroke-linecap="round"', 2.4)}


def arrow(points, kind, label=None, at=None, anchor="middle"):
    color, dash, width = STYLES[kind]
    d = "M" + " L".join(f"{x} {y}" for x, y in points)
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}"{dash} marker-end="url(#head-{kind})"/>')
    if label:
        lx, ly = at
        lines = [label] if isinstance(label, str) else label
        width_px = max(len(s) for s in lines) * 7.1 + 14
        x0 = lx - width_px / 2 if anchor == "middle" else lx - 7
        box(x0, ly - 15, width_px, 19 * len(lines) + 6, fill="#FFFFFF", stroke=color, r=8, width=1)
        text(lx, ly, lines, size=13, anchor=anchor, color=color, gap=19)


def service(name, x, y, lines, size=56, where="right"):
    icon(name, x, y, size)
    if where == "right":
        text(x + size + 12, y + size / 2 - (len(lines) - 1) * 9 + 5, lines, size=15, weight="first-bold", gap=18)
    else:
        text(x + size / 2, y + size + 20, lines, size=15, weight="first-bold", anchor="middle", gap=18)


# Canvas, markers, title and legend.
out.append(f'<rect width="{W}" height="{H}" fill="#FFFFFF"/>')
out.append("<defs>" + "".join(
    f'<marker id="head-{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
    f'<path d="M0 0 L10 5 L0 10 z" fill="{c}"/></marker>' for k, (c, _, _) in STYLES.items()) + "</defs>")
icon("AWSCloudlogo", 24, 18, 60)
out.append(f'<line x1="98" y1="22" x2="98" y2="80" stroke="{INK}" stroke-width="2"/>')
text(116, 50, "Queue-Driven Document Sync for Amazon Bedrock Knowledge Base", size=31, weight="bold")
text(116, 80, "Each source exports independently; 1 ingestion request per finished export; 1 Knowledge Base, 2 S3 data sources", size=17, color=MUTED)
text(1680, 98, f"Drawn {STAMP:%d %B %Y, %H:%M} UTC; matches the dev deployment of {DEPLOYED} (ADR-0022)", size=13, anchor="end", color=MUTED, weight="bold")
for i, (kind, label) in enumerate((("data", "Data flow"), ("control", "Control flow"), ("monitor", "Monitoring"))):
    y = 30 + i * 22
    color, dash, width = STYLES[kind]
    out.append(f'<line x1="1500" y1="{y}" x2="1550" y2="{y}" stroke="{color}" stroke-width="{width}"{dash} marker-end="url(#head-{kind})"/>')
    text(1562, y + 5, label, size=14, color=color, weight="bold")

# Source systems outside AWS.
text(85, 470, ["Source", "systems"], size=14, weight="bold", anchor="middle", color=MUTED)
for y, name in ((495, "GitLab"), (610, "Confluence")):
    box(20, y, 130, 56, stroke="#8C9BAD")
    text(85, y + 26, name, size=16, weight="bold", anchor="middle")
    text(85, y + 44, "approved scopes", size=12, anchor="middle", color=MUTED)

# AWS Cloud frame.
box(170, 104, 1510, 942, stroke=CONTROL, r=6, width=1.8)
icon("AWSCloudlogo", 170, 104, 40)
text(220, 130, "AWS Cloud (account, eu-west-1)", size=17, weight="bold")

# Phase 1: export.
panel(190, 150, 510, 640, "Phase 1 - Export approved content", "Copy changed content from each source to 1 S3 bucket.")
service("AmazonEventBridgeScheduler", 215, 232, ["Amazon EventBridge Scheduler", "03:00 and 12:00 UTC"])
icon("AWSStepFunctions", 215, 330)
text(283, 348, ["AWS Step Functions: ExportAll", "1 Map item per source, in parallel"], size=15, weight="first-bold", gap=18)
icon("AWSLambda", 215, 495)
text(282, 547, ["GitLab exporter", "AWS Lambda"], size=14, weight="first-bold", gap=17)
icon("AWSLambda", 215, 610)
text(282, 662, ["Confluence exporter", "AWS Lambda"], size=14, weight="first-bold", gap=17)
box(470, 440, 215, 280, fill="#FFFFFF", stroke="#7AA116", width=2)
icon("AmazonSimpleStorageServiceBucketWithObjects", 480, 450, 44)
text(532, 467, ["Amazon S3", "corpus bucket"], size=15, weight="bold", gap=18)
for i, (prefix, note) in enumerate((("gitlab/", "documents + metadata"), ("confluence/", "documents + metadata"), ("ingestion-state/", "sync state, not indexed"))):
    y = 508 + i * 50
    box(482, y, 191, 42, fill="#FFFFFF", stroke="#B7C98A", r=6)
    text(494, y + 18, prefix, size=14, weight="bold")
    text(494, y + 35, note, size=12, color=MUTED)
text(484, 686, ["Versioned; only gitlab/ and", "confluence/ are indexed"], size=12, color=MUTED, gap=16)
pill(330, 738, 360, "Sources export in parallel; neither waits")

# Phase 2: ingestion orchestration.
panel(720, 150, 480, 640, "Phase 2 - Ingestion orchestration", "Index each finished export, per source.")
pill(738, 236, 222, ["1 request per finished", "export, never per file"])
pill(970, 236, 215, ["Run <source>-<export id>:", "duplicates start nothing"])
service("AmazonSimpleQueueService", 745, 410, ["Amazon SQS", "ingestion requests", "Standard, 14 days"], where="below")
service("AmazonSimpleQueueServiceQueue", 749, 610, ["DLQ after 5 receives", "(alarm)"], size=48)
service("AWSLambda", 900, 410, ["Consumer", "Lambda, batch 1"], where="below")
service("AWSStepFunctions", 1060, 410, ["AWS Step Functions", "IngestSource", "waits and polls"], where="below")
service("AWSLambda", 1060, 565, ["sync_ingest", "Prepare, StartOrResume,", "Finalise"], where="below")
pill(738, 700, 290, ["Busy KB (ConflictException):", "wait 300 s, then ask again"])

# Phase 3: Bedrock.
panel(1220, 150, 440, 640, "Indexing into Bedrock", "1 Knowledge Base reads 2 prefixes of the same bucket.", tint="#E3F4D7", border="#7AA116")
box(1235, 235, 410, 345, stroke="#7AA116", width=2, r=10)
service("AmazonBedrock", 1250, 250, ["Amazon Bedrock Knowledge Base", "rag-s3v-kb"])
text(1255, 345, "2 S3 data sources, DELETE policy; 1 job at a time", size=14, weight="bold", color=MUTED)
for i, prefix in enumerate(("gitlab/", "confluence/")):
    y = 385 + i * 78
    box(1255, y, 370, 62, stroke="#7AA116", r=8)
    icon("AmazonSimpleStorageServiceBucketWithObjects", 1268, y + 9, 44)
    text(1322, y + 37, f"S3 data source: {prefix}", size=16, weight="bold")
service("AmazonSimpleStorageServiceS3Vectors", 1250, 640, ["Amazon S3 Vectors", "vector index (embeddings)"])

# Shared state.
box(560, 810, 370, 84, stroke="#C925D1", width=2)
icon("AmazonDynamoDB", 572, 824)
text(640, 838, ["Amazon DynamoDB control table", "lock#<source>: export to commit", "source#<source>: last complete sync"], size=14, weight="first-bold", gap=18)

# Observability band.
box(190, 905, 1470, 125, fill="#FFF4EC", stroke="#F0A05A", width=2)
text(210, 950, "Observability", size=21, weight="bold")
text(210, 976, ["Failed runs, DLQ, held locks and", "a silent freshness heartbeat alarm"], size=14, color=MUTED, gap=18)
service("AmazonCloudWatch", 560, 935, ["Amazon CloudWatch", "logs; timeout, abort, queue and DLQ", "alarms; freshness per source"])
service("AmazonSimpleNotificationService", 1180, 935, ["Amazon SNS", "ops alerts to email"])

# Data flow.
arrow([(150, 523), (213, 523)], "data")
arrow([(150, 638), (213, 638)], "data")
arrow([(271, 523), (480, 523)], "data", ["documents + metadata,", "then sync state"], at=(385, 478))
arrow([(271, 638), (440, 638), (440, 579), (480, 579)], "data")
arrow([(685, 470), (705, 470), (705, 345), (1213, 345), (1213, 416), (1253, 416)], "data", "each data source reads its prefix", at=(960, 350))
arrow([(1213, 416), (1213, 494), (1253, 494)], "data")
arrow([(1278, 580), (1278, 638)], "data", "embeddings", at=(1340, 615))

# Control flow.
arrow([(243, 288), (243, 328)], "control")
arrow([(243, 386), (243, 493)], "control", "exportBatch", at=(243, 440))
arrow([(215, 372), (200, 372), (200, 626), (213, 626)], "control")
arrow([(271, 384), (773, 384), (773, 408)], "control", "SendMessage after the whole export", at=(585, 389))
arrow([(801, 438), (898, 438)], "control", "poll", at=(850, 433))
arrow([(956, 438), (1058, 438)], "control", "Start", at=(1007, 433))
arrow([(773, 540), (773, 608)], "control")
arrow([(1116, 425), (1180, 425), (1180, 268), (1248, 268)], "control", "GetIngestionJob", at=(1095, 395))
arrow([(1088, 534), (1088, 563)], "control")
arrow([(1116, 585), (1200, 585), (1200, 292), (1248, 292)], "control", ["List / Start", "IngestionJob"], at=(1150, 548))
arrow([(1100, 680), (1100, 852), (932, 852)], "control", ["takeover, commit,", "release"], at=(1100, 770))
arrow([(243, 668), (243, 852), (558, 852)], "control", "acquire, release", at=(330, 857))

# Monitoring.
arrow([(420, 792), (420, 963), (558, 963)], "monitor", "logs, alarms", at=(470, 930))
arrow([(1170, 792), (1170, 915), (588, 915), (588, 933)], "monitor", "heartbeat (sync_ingest), alarms", at=(900, 920))
arrow([(905, 963), (1178, 963)], "monitor", "alarm actions", at=(1040, 968))

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
       f'aria-label="AWS architecture of the queue-driven document sync">' + "".join(out) + "</svg>")
(HERE / "sync-architecture.svg").write_text(svg, encoding="utf-8")
(HERE / f"sync-architecture-{STAMP:%Y-%m-%dT%H%MZ}.svg").write_text(svg, encoding="utf-8")  # dated copy
print(f"wrote {HERE / 'sync-architecture.svg'} ({len(svg) // 1024} KB)")
