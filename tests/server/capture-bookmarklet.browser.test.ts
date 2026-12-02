import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { extractManualBlocks, validateManualExtract } from '@/lib/server/manual-import';

// Runs the real bookmarklet (the decoded javascript: URL that
// `npm run bookmarklet` prints) in headless Chromium against a local mock of
// the Notams page built from the selection-copy fixture: collapsed "▼" entries
// that reveal their ICAO block on click, asynchronously, like a detail fetch.
// jsdom has no innerText, so this needs a real browser. CI installs none, so
// the suite skips there; run it locally before changing the bookmarklet.

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(__dirname, '../fixtures/iaa/aeroinfo-copy.txt'), 'utf8');
const MOCK_URL = 'https://aeroinfo.test/Notams';

const hasChromium = existsSync(chromium.executablePath());

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Splits the fixture into preamble, entries (3-line header + ICAO block) and
// the total line, and renders each entry collapsed.
function mockPage({ stuckEntry }: { stuckEntry?: number } = {}): string {
  const lines = fixture.split('\n');
  const isHeader = (l: string) => /^[A-Z]\d{4}\/\d{2}\s+Created:/.test(l.trim());
  const firstEntry = lines.findIndex(isHeader);
  const preamble = lines.slice(0, firstEntry).join('\n');
  const totalLine = lines.find((l) => l.startsWith('Total number of Notams:')) ?? '';

  const entries: { head: string; body: string }[] = [];
  let cur: string[] = [];
  for (const line of lines.slice(firstEntry)) {
    if (isHeader(line) && cur.length) {
      entries.push({ head: cur.slice(0, 3).join('\n'), body: cur.slice(3).join('\n').trim() });
      cur = [];
    }
    if (line.trim() === '▲' || line.startsWith('Total number of Notams:')) continue;
    cur.push(line);
  }
  if (cur.length) entries.push({ head: cur.slice(0, 3).join('\n'), body: cur.slice(3).join('\n').trim() });

  const items = entries
    .map(
      (e, i) => `<div class="entry">
  <pre>${escapeHtml(e.head)}</pre>
  <pre class="body" hidden>${escapeHtml(e.body)}</pre>
  <div><span class="toggle" data-stuck="${i === stuckEntry}">▼</span></div>
</div>`,
    )
    .join('\n');

  return `<!DOCTYPE html><html><body>
<pre>${escapeHtml(preamble)}</pre>
${items}
<p>${escapeHtml(totalLine)}</p>
<script>
document.querySelectorAll('.toggle').forEach((t) => t.addEventListener('click', () => {
  if (t.dataset.stuck === 'true') return;
  setTimeout(() => {
    const body = t.closest('.entry').querySelector('.body');
    body.hidden = !body.hidden;
    t.textContent = body.hidden ? '▼' : '▲';
  }, 150);
}));
</script>
</body></html>`;
}

function bookmarkletCode(): string {
  const url = execFileSync('node', [join(__dirname, '../../scripts/print-bookmarklet.mjs')], {
    encoding: 'utf8',
  }).trim();
  return decodeURIComponent(url.slice('javascript:'.length));
}

describe.skipIf(!hasChromium)('capture bookmarklet in a browser', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  async function open(html: string): Promise<{ page: Page; alerts: string[] }> {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const alerts: string[] = [];
    page.on('dialog', (d) => {
      alerts.push(d.message());
      void d.dismiss();
    });
    await page.route(MOCK_URL, (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }),
    );
    await page.goto(MOCK_URL);
    return { page, alerts };
  }

  it('expands every entry and downloads text that imports cleanly', async () => {
    const { page, alerts } = await open(mockPage());
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 20000 }),
      page.evaluate(bookmarkletCode()),
    ]);

    expect(alerts).toEqual([]);
    expect(download.suggestedFilename()).toMatch(/^iaa-notams-\d{8}-\d{4}\.txt$/);
    const text = readFileSync((await download.path())!, 'utf8');

    const captured = extractManualBlocks(text);
    const expected = extractManualBlocks(fixture);
    expect(validateManualExtract(captured)).toEqual([]);
    expect(captured.blockIds).toEqual(expected.blockIds);
    expect(captured.declaredTotal).toBe(6);
    expect(captured.blocks).toEqual(expected.blocks);
    await page.context().close();
  }, 30000);

  it('refuses to save when an entry will not expand', async () => {
    const { page, alerts } = await open(mockPage({ stuckEntry: 2 }));
    let downloaded = false;
    page.on('download', () => {
      downloaded = true;
    });
    // Same code with a 2s give-up instead of 30s, to keep the suite fast.
    const code = bookmarkletCode();
    const fast = code.replace('const TIMEOUT_MS = 30000;', 'const TIMEOUT_MS = 2000;');
    expect(fast).not.toBe(code);
    await page.evaluate(fast);

    expect(downloaded).toBe(false);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain('1 entries would not expand');
    await page.context().close();
  }, 15000);

  it('refuses to run on a page that is not the loaded list', async () => {
    const { page, alerts } = await open('<!DOCTYPE html><title>Radware Page</title><p>Verifying your browser before proceeding...</p>');
    await page.evaluate(bookmarkletCode());
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain('does not look like the loaded Notams page');
    await page.context().close();
  });
});
