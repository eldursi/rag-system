// Fails when any slide's content extends past its own page in the PDF print view.
// Why: Chrome cannot split an SVG across PDF pages. A diagram even 2 px too tall moves whole
// onto the next page, and that slide's background hides it. The live deck still looks fine.
// Run: node scripts/check-print-overflow.mjs   (before `pnpm run export`)
import { chromium } from 'playwright'
import { o as resolveOptions, t as createServer } from '../node_modules/@slidev/cli/dist/serve-CjzN30uY.mjs'

const port = 3399
const options = await resolveOptions({ entry: 'slides.md' }, 'export')
const server = await createServer(options, { server: { port }, clearScreen: false, logLevel: 'error' })
await server.listen(port)
const browser = await chromium.launch()
try {
  const total = options.data.slides.length
  const page = await (await browser.newContext({ viewport: { width: 980, height: 552 * total } })).newPage()
  await page.goto(`http://localhost:${port}/?print=true#print`, { waitUntil: 'networkidle', timeout: 120000 })
  await page.waitForTimeout(2000)
  const problems = await page.evaluate(() => {
    const out = []
    document.querySelectorAll('.print-slide-container').forEach((c) => {
      const box = c.getBoundingClientRect()
      const seen = new Set()
      c.querySelectorAll('.slidev-layout *').forEach((e) => {
        if (e.closest('svg') && e.tagName !== 'svg') return
        const r = e.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) return
        const over = Math.max(r.bottom - box.bottom, r.right - box.right)
        if (over > 0.5 && !seen.has(c.id)) {
          seen.add(c.id)
          out.push(`slide ${c.id}: <${e.tagName.toLowerCase()} class="${String(e.className?.baseVal ?? e.className).slice(0, 40)}"> overflows by ${over.toFixed(1)} px`)
        }
      })
    })
    return out
  })
  if (problems.length) {
    console.error(`Content past the slide edge (it moves or disappears in the PDF):\n${problems.join('\n')}`)
    process.exitCode = 1
  }
  else {
    console.log(`OK: ${total} slides, no content past a slide edge.`)
  }
}
finally {
  await browser.close()
  await server.close()
}
process.exit(process.exitCode ?? 0)
