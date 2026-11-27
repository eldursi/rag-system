# Sync diagram files

This folder holds 1 slide-ready picture of the sync design (design 69 Shape C): the 2 Step Functions
machines ExportAll and IngestAll. The talk (`presentation/`) uses it.

The picture is a drawing for slides, not the source of truth. The code in `infra/constructs/` is. The
diagrams drawn from the code are in [system diagrams](../system/diagrams.md): the AWS picture in
"The system on AWS", the sync as a sequence in section 4, and every machine state in section 7.

| File | What it is |
|---|---|
| `sync-design-69-v5-2026-11-19.svg` | The sync design as a vector file. |
| `sync-design-69-v5-2026-11-19.png` | The same picture as a PNG, 3840 x 2160 px. |

## Render the PNG again

1. Show the SVG in an HTML page with `<img style="width:3840px">`.
2. Take a full-page screenshot with a window of 3840 x 2540 px, for example with headless Chromium.

## Before you show it

Compare the picture with section 7 of [system diagrams](../system/diagrams.md). If a state, a rate or a
timeout differs, the code is right and the picture must change.
