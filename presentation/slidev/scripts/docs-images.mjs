import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const deckDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = process.env.DOCS_IMAGES_OUTPUT_DIR ? resolve(process.env.DOCS_IMAGES_OUTPUT_DIR) : resolve(deckDir, '../../docs/assets/slides');
const python = process.env.DOCS_IMAGES_PYTHON || 'python3';
const port = process.env.DOCS_IMAGES_PORT || '3030';
const baseUrl = `http://localhost:${port}`;
const slides = [
  // Each docs image keeps its file name; it is captured from the current slide that shows the same part.
  { name: 'phases', title: 'Logical System Architecture', crop: 'svg.arch', lastClick: 3 },
  { name: 'access-routes', title: 'Application Components and Responsibilities', crop: 'svg.app', lastClick: 2 },
  { name: 'architecture-full', title: 'AWS Solution Architecture', crop: 'svg.aws', lastClick: 2 },
  { name: 'sync-path', title: 'Document Changes and Index Updates', crop: '.slidev-layout', lastClick: 4 },
  { name: 'sync-path-2', title: 'Indexing Outcomes and Completion State', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'question-path', title: 'Question Answering Sequence', crop: 'svg.seq', lastClick: 3 },
  { name: 'question-path-2', title: 'Answer Validation', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'no-agent-loop', title: 'Why Single-Pass Retrieval?', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'guardrails', title: 'Safeguards Across the Answering Pipeline', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'refusal', title: 'When the Application Answers or Refuses', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'worked-example', title: 'Recorded Demonstration: Cited Answer', crop: '.slidev-layout', lastClick: 0, embedded: true },
  // Appendix slides.
  { name: 'export-source', title: 'ExportSource: Document Ingestion Workflow', crop: 'svg.sv', lastClick: 4 },
  { name: 'ingest-source', title: 'IngestSource: Document Indexing Workflow', crop: 'svg.sv', lastClick: 4 },
  { name: 'cost-timeline', title: 'Question Limit, Budget and Alerts', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'mcp-route', title: 'MCP Test Gateway', crop: '.slidev-layout', lastClick: 0, embedded: true },
  { name: 'feedback-flow', title: 'Feedback Flow', crop: 'svg.fb', lastClick: 5 },
];

const pillow = spawnSync(python, ['-c', 'import PIL'], { encoding: 'utf8' });
if (pillow.status !== 0) throw new Error('Pillow is required. Set DOCS_IMAGES_PYTHON to a Python with Pillow installed.');
// Follow the imports in slides.md, the same order used by Slidev and speaker-notes.py.
const entry = await readFile(join(deckDir, 'slides.md'), 'utf8');
const deckFiles = [...entry.matchAll(/^src: \.\/([^\n]+)$/gm)].map((match) => match[1]);
const cover = entry.split('\nsrc:')[0];
const parts = await Promise.all(deckFiles.map((file) => readFile(join(deckDir, file), 'utf8')));
// A <pre> block can hold a Markdown heading (a quoted document); it is not a slide title.
const source = [cover, ...parts].join('\n').replace(/<pre[\s\S]*?<\/pre>/g, '');
const titles = [...source.matchAll(/^# (.+)$/gm)].map((match) =>
  match[1].replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim(),
);
for (const slide of slides) {
  const matches = titles.flatMap((title, index) => title === slide.title ? [index + 1] : []);
  if (matches.length !== 1) throw new Error(`Expected one slide titled "${slide.title}", found ${matches.length}.`);
  slide.number = matches[0];
}

const tempDir = await mkdtemp(join(tmpdir(), 'rag-slide-images-'));
const server = spawn('pnpm', ['exec', 'slidev', '--port', port], { cwd: deckDir, stdio: 'pipe' });
let serverOutput = '';
server.stdout.on('data', (chunk) => { serverOutput += chunk; });
server.stderr.on('data', (chunk) => { serverOutput += chunk; });
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Slidev exited early: ${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok && serverOutput.includes(`${baseUrl}/`)) { ready = true; break; }
    } catch { /* The server has not started yet. */ }
    await new Promise((done) => setTimeout(done, 100));
  }
  if (!ready) throw new Error(`Slidev did not start: ${serverOutput}`);
  await mkdir(outputDir, { recursive: true });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, colorScheme: 'light' });
  for (const slide of slides) {
    const frames = [];
    for (let click = 0; click <= slide.lastClick; click++) {
      await page.goto(`${baseUrl}/#/${slide.number}?clicks=${click}`);
      await page.reload({ waitUntil: 'load' });
      const heading = page.getByRole('heading', { name: slide.title, exact: true });
      await heading.first().waitFor();
      await page.waitForFunction(({ number, click }) =>
        window.__slidev__?.nav.currentSlideNo === number && window.__slidev__?.nav.clicks === click,
      { number: slide.number, click });
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; } .dim { opacity: 1 !important; } .slide-animation { display: none !important; }' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(350);
      const frame = join(tempDir, `${slide.name}-${click}.png`);
      const layout = page.locator('.slidev-layout').filter({ has: heading }).first();
      const target = slide.crop === '.slidev-layout' ? layout : layout.locator(slide.crop).first();
      await target.screenshot({ path: frame, animations: 'disabled' });
      frames.push(frame);
    }
    await copyFile(frames.at(-1), join(outputDir, `${slide.name}.png`));
    // An embedded GIF is a captured snapshot, shared with the live slide. Update it when its slide changes.
    if (slide.embedded) {
      await copyFile(join(deckDir, 'public/animations', `${slide.name}.gif`), join(outputDir, `${slide.name}.gif`));
      console.log(`${slide.name}: embedded GIF`);
      continue;
    }
    // A slide with no click steps gets a PNG only; the docs link a GIF only where there are steps.
    if (frames.length === 1) {
      await rm(join(outputDir, `${slide.name}.gif`), { force: true });
      console.log(`${slide.name}: 1 frame, no GIF`);
      continue;
    }
    const makeGif = [
      'from PIL import Image',
      'import sys',
      'frames = [Image.open(p).convert("RGB") for p in sys.argv[2:]]',
      'frames[0].save(sys.argv[1], save_all=True, append_images=frames[1:], duration=1800, loop=0, optimize=False, disposal=2)',
    ].join('\n');
    const result = spawnSync(python, ['-c', makeGif, join(outputDir, `${slide.name}.gif`), ...frames], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`Could not build ${slide.name}.gif: ${result.stderr}`);
    console.log(`${slide.name}: ${frames.length} frames`);
  }
  await copyFile(join(deckDir, 'public/ui-answer.png'), join(outputDir, 'ui-answer.png'));
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  await rm(tempDir, { recursive: true, force: true });
}
