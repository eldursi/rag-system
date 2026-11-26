# AWS architecture diagram

This folder holds 1 slide-ready picture of the rag-system on AWS, in several file formats, and 1 picture of the sync design.
It shows the system as of 2026-11-26 (dev deployed; the sync ran only its failure path, because the GitLab token gets HTTP 401; the feedback email is built, not deployed). The file names keep the 2026-11-19 date. The code in `infra/` is the source of truth.
The other sources are `docs/system/diagrams.md`, `docs/system/services.md`, `docs/system/architecture.md`,
`docs/system/data-flow-inventory.md` and decisions D-98 to D-106, D-133 and D-167 in `docs/decision-log.md`.

The picture has 3 lanes:

1. **Ask a question.** Backstage, API Gateway, the query Lambda, Bedrock (Knowledge Base, 2 guardrails,
   Claude Haiku 4.5), S3 Vectors, DynamoDB and the CloudWatch audit log.
2. **Keep the corpus fresh.** 1 EventBridge Scheduler schedule (03:00 and 12:00 UTC) starts the Step
   Functions machine ExportAll. If the start fails, the schedule tries 2 more times, then sends the event
   to the queue `ScheduleDlq`. ExportAll runs the 2 exporter Lambdas in parallel. They read the company GitLab and
   Confluence Cloud and write to the S3 corpus bucket. Then ExportAll starts the second machine, IngestAll.
   IngestAll starts 1 Knowledge Base ingestion job per source, which writes the vectors. After a complete
   job, IngestAll calls the exporter to commit the watermark, and publishes the freshness heartbeat
   (design 69 Shape C, D-133). The detail of both machines is in `sync-design-69-v5-2026-11-19.svg`.
3. **Operate and pay.** CloudWatch alarms, the SNS topic `OpsAlerts`, AWS Budgets and the circuit
   breaker, Cost Anomaly Detection, and the GitLab CI deploy with AWS CDK. The feedback email (D-167):
   the `FeedbackTable` stream starts the feedback notifier Lambda on a thumbs-down only. The Lambda sends
   1 email per batch to `OpsAlerts`, at most 25 a day (counter `notify-cap#<date>` in `CostTable`). A failed
   batch goes to an SQS queue (14 days).

## Files

| File | What it is |
|---|---|
| `aws-architecture-2026-11-19.drawio` | The editable diagram. Open it in draw.io (desktop app or app.diagrams.net). It uses the built-in AWS shapes (`shape=mxgraph.aws4.*`). Each lane is a swimlane container. |
| `aws-architecture-2026-11-19.html` | The page that the SVG and PNG files come from. It holds the official AWS icon SVGs inline and loads nothing from the network. Add `?theme=dark` to the URL for the dark variant. |
| `aws-architecture-2026-11-19.svg` | The light picture as a vector file, cut from the HTML page. Use it where the picture must scale. |
| `aws-architecture-2026-11-19.png` | The light picture, 2400 x 1780 px, white background. Use it on a light slide. |
| `aws-architecture-2026-11-19-dark.png` | The dark picture, 2400 x 1780 px. Use it on a dark slide. |
| `sync-design-69-v5-2026-11-19.svg` | The sync design (design 69 v5) as a vector file. `presentation/slidev/components/SyncV5.vue` uses it. |
| `sync-design-69-v5-2026-11-19.png` | The same sync design picture as a PNG. |

## Icons

- The HTML, SVG and PNG files use the official **AWS Architecture Icons, Asset Package `07312026`**
  (the release of 31 July 2026). The package came from <https://aws.amazon.com/architecture/icons/>.
  Only the needed SVG icons are copied into the HTML.
- The `.drawio` file uses the AWS shape library that is built into draw.io (the `mxgraph.aws4` shapes).
- Bedrock Guardrails has no icon of its own in the package. The generic **Shield** icon stands in for it.
- The company GitLab, Confluence Cloud, GitLab CI, Backstage and the on-call email are outside AWS. They use the
  generic gray icons from the package (Git repository, documents, source code, application, users, email).
  The package has no third-party logos.

## Export a PNG from draw.io

1. Open `aws-architecture-2026-11-19.drawio` in draw.io.
2. Select **File → Export as → PNG**.
3. Set **Zoom** to 100 %, **DPI** to 300 and turn **Transparent background** off.
4. Click **Export** and save the file next to the `.drawio` file.

The draw.io export and the PNG files in this folder come from 2 different renderers. Fonts and label
positions can differ by a few pixels.

## Render the PNG and SVG files from the HTML page again

1. Open `aws-architecture-2026-11-19.html` in Chromium (for example through Playwright).
   Set the window to 2400 px wide.
2. Take a full-page screenshot. Save it as `aws-architecture-2026-11-19.png`.
3. Open the same page with `?theme=dark` and save the screenshot as `aws-architecture-2026-11-19-dark.png`.
4. For the SVG file, copy the `<svg id="diagram">` element from the HTML page into
   `aws-architecture-2026-11-19.svg`, after an XML declaration line.

## Update the diagram

1. Check what changed in the sources listed at the top of this page.
2. Change the `.drawio` file in draw.io. Keep at most about 25 nodes, so the picture stays readable on a slide.
3. Make the same change in the HTML page. Each node is a nested `<svg>` icon plus `<text>` labels at
   fixed coordinates. Each arrow is a `<polyline>`; its label is a separate `<text>` element.
   Keep labels at 16 px or larger.
4. Render the PNG and SVG files again (see above). Look at each PNG for overlaps before you commit.
5. Save the files under a new date in the name, and change the date and commit in the title.

## Export status (2026-11-26)

The 3 exports of the AWS picture were rendered again on 2026-11-26 with headless Chrome: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --window-size=2400,1780 --screenshot=out.png "file://$PWD/aws-architecture-2026-11-19.html"` (add `?theme=dark` for the dark PNG). `sync-design-69-v5-2026-11-19.png` comes from the SVG shown in an HTML page with `<img style="width:3840px">`, window size 3840,2540.
