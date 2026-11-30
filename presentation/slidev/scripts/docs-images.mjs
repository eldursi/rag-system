import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const deckDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(deckDir, '../../docs/assets/slides');
const python = process.env.DOCS_IMAGES_PYTHON || 'python3';
const slides = [
  // Frozen since 2026-11-30, when their slides left the deck: phases, question-path, question-path-2,
  // refusal, access-routes, sync-path, sync-path-2. The committed images stay as they are; this
  // script no longer regenerates them.
  // Main-talk images: the 2 paths of the 2026-11-30 revision.
  { name: 'talk-question-path', title: 'How that passage reached the answer', crop: 'svg.pd', lastClick: 4 },
  { name: 'talk-sync-path', title: 'How a changed runbook is meant to reach the index', crop: 'svg.pd', lastClick: 3 },
  // Backup slides, titled by the question they answer.
  { name: 'worked-example', title: 'What happens to 1 question, step by step? (18 Nov record)', crop: 'svg.we', lastClick: 8 },
  { name: 'architecture-full', title: 'What does the whole AWS system look like?', crop: 'svg.arch', lastClick: 1 },
  { name: 'guardrails', title: 'Which guardrail settings?', crop: '.slidev-layout', lastClick: 4 },
  { name: 'mcp-route', title: 'Can I ask from my coding tool?', crop: 'svg.mini-vis', lastClick: 0 },
  { name: 'cost-timeline', title: 'How do the cap, budget and alerts fit together?', crop: '.slidev-layout', lastClick: 4 },
  { name: 'export-all', title: 'What happens when a sync is incomplete? 1: export', crop: 'svg.sv', lastClick: 4 },
  { name: 'ingest-all', title: 'What happens when a sync is incomplete? 2: indexing', crop: 'svg.sv', lastClick: 4 },
  { name: 'feedback-flow', title: 'What feedback reaches us?', crop: 'svg.fb', lastClick: 4 },
  { name: 'no-agent-loop', title: 'Why 1 retrieval pass, not an agent loop?', crop: 'svg.mini-vis', lastClick: 0 },
];

const pillow = spawnSync(python, ['-c', 'import PIL'], { encoding: 'utf8' });
if (pillow.status !== 0) throw new Error('Pillow is required. Set DOCS_IMAGES_PYTHON to a Python with Pillow installed.');
const source = await readFile(join(deckDir, 'slides.md'), 'utf8');
const titles = [...source.matchAll(/^# (.+)$/gm)].map((match) =>
  match[1].replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim(),
);
for (const slide of slides) {
  const matches = titles.flatMap((title, index) => title === slide.title ? [index + 1] : []);
  if (matches.length !== 1) throw new Error(`Expected one slide titled "${slide.title}", found ${matches.length}.`);
  slide.number = matches[0];
}

const tempDir = await mkdtemp(join(tmpdir(), 'rag-slide-images-'));
const server = spawn('pnpm', ['exec', 'slidev', '--port', '3030'], { cwd: deckDir, stdio: 'pipe' });
let serverOutput = '';
server.stdout.on('data', (chunk) => { serverOutput += chunk; });
server.stderr.on('data', (chunk) => { serverOutput += chunk; });
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Slidev exited early: ${serverOutput}`);
    try {
      const response = await fetch('http://localhost:3030/');
      if (response.ok && serverOutput.includes('http://localhost:3030/')) { ready = true; break; }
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
      await page.goto(`http://localhost:3030/#/${slide.number}?clicks=${click}`);
      await page.reload({ waitUntil: 'load' });
      const heading = page.getByRole('heading', { name: slide.title, exact: true });
      await heading.first().waitFor();
      await page.waitForFunction(({ number, click }) =>
        window.__slidev__?.nav.currentSlideNo === number && window.__slidev__?.nav.clicks === click,
      { number: slide.number, click });
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; } .dim { opacity: 1 !important; }' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(350);
      const frame = join(tempDir, `${slide.name}-${click}.png`);
      const layout = page.locator('.slidev-layout').filter({ has: heading }).first();
      const target = slide.crop === '.slidev-layout' ? layout : layout.locator(slide.crop).first();
      await target.screenshot({ path: frame, animations: 'disabled' });
      frames.push(frame);
    }
    await copyFile(frames.at(-1), join(outputDir, `${slide.name}.png`));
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
