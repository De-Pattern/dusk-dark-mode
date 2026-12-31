// Loads the extension in Chromium, opens each page, and measures the text from
// screenshots, so the result doesn't depend on the extension's own arithmetic.
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(here, '../extension');
const out = path.join(here, 'output');
fs.mkdirSync(out, { recursive: true });
const png = (w, h, f) => {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.data.set(f(x, y), (y * w + x) * 4);
  return PNG.sync.write(p);
};
const made = {
  '/logo.png': png(60, 30, (x, y) => (x % 12 < 7 && y > 6 && y < 24 ? [20, 20, 40, 255] : [0, 0, 0, 0])),
  '/photo.png': png(60, 30, (x, y) => [x * 4, 120, y * 8, 255]),
  '/texture.png': png(40, 40, (x, y) => ((x + y) % 8 ? [246, 246, 240, 255] : [232, 232, 226, 255]))
};
const server = http.createServer((q, r) => {
  const url = decodeURI(q.url.split('?')[0]);
  if (made[url]) return r.writeHead(200, { 'content-type': 'image/png' }).end(made[url]);
  if (url === '/cross.css') return r.writeHead(200, { 'content-type': 'text/css' }).end('.cross{background:#fff7ed;color:#7c2d12;padding:12px;margin:12px}');
  const f = url.startsWith('/npm/') ? path.join(here, '../node_modules', url.slice(5)) : path.join(here, 'pages', url);
  fs.readFile(f, (e, b) => (e ? r.writeHead(404).end() : r.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'text/html' }).end(b)));
});
await new Promise((r) => server.listen(8099, r));

let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log(`${pass ? 'pass' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (p) => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'dusk-')), {
  channel: 'chromium', headless: true, viewport: { width: 1000, height: 1100 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--proxy-bypass-list=<-loopback>', '--no-proxy-server']
});
const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
await new Promise((r) => setTimeout(r, 600));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

async function open(name) {
  await page.goto(`http://localhost:8099/${name}.html`);
  await page.waitForTimeout(2600);
}
const ask = (url) => worker.evaluate(async (u) => {
  const [t] = (await chrome.tabs.query({})).filter((x) => x.url?.startsWith(u));
  return chrome.tabs.sendMessage(t.id, { type: 'status' }, { frameId: 0 });
}, url);
const save = (v) => worker.evaluate((s) => chrome.storage.local.set({ dusk: s }), v);

// Reads each piece of text back off the screenshot.
async function measure(name) {
  const shot = await page.screenshot({ path: path.join(out, `${name}.png`) });
  const img = PNG.sync.read(shot);
  const boxes = await page.evaluate(() => {
    const list = [];
    const go = (r) => {
      for (const el of r.querySelectorAll('*')) {
        if (el.shadowRoot) go(el.shadowRoot);
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.data.trim() || /^(SCRIPT|STYLE|TITLE|OPTION)$/.test(el.tagName)) continue;
          const g = document.createRange(); g.selectNodeContents(n);
          const b = g.getClientRects()[0];
          if (b && b.width > 3 && b.bottom < innerHeight) list.push([n.data.trim().slice(0, 30), b.x, b.y, b.width, b.height]);
        }
      }
    };
    go(document);
    return list;
  });
  let worst = [99, ''], dim = [];
  for (const [text, x, y, w, h] of boxes) {
    const count = new Map(), seen = [];
    for (let j = Math.ceil(y); j < y + h - 1; j++) for (let i = Math.ceil(x); i < x + w - 1; i++) {
      const k = (j * img.width + i) * 4, p = [img.data[k], img.data[k + 1], img.data[k + 2]];
      count.set(p.join(), (count.get(p.join()) || 0) + 1); seen.push(lum(p));
    }
    if (!seen.length) continue;
    const bg = lum([...count].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number));
    const best = Math.max(...seen.map((l) => ratio(l, bg)));
    if (best < worst[0]) worst = [best, text];
    if (best < 4.2) dim.push(`${text} ${best.toFixed(2)}`); // antialiasing lowers thin strokes slightly
  }
  let bright = 0;
  for (let k = 0; k < img.data.length; k += 4) if (lum([img.data[k], img.data[k + 1], img.data[k + 2]]) > 0.5) bright++;
  return { n: boxes.length, worst, dim, bright: (400 * bright) / img.data.length };
}

for (const name of ['bootstrap', 'bulma', 'github', 'tricky', 'plain']) {
  await open(name);
  const s = await ask('http://localhost:8099');
  const m = await measure(name);
  ok(`${name}: readable text`, !m.dim.length, `${m.n} pieces, lowest ${m.worst[0].toFixed(1)}:1 (${m.worst[1]})${m.dim.length ? ' DIM: ' + m.dim.join(' | ') : ''}`);
  ok(`${name}: no bright areas left`, m.bright < 4, `${m.bright.toFixed(1)}% bright pixels, repaired ${s.stats.fixed} of ${s.stats.checked}`);
  if (s.lastError || s.mode !== 'smart') ok(`${name}: engine state`, false, JSON.stringify(s));
}

await open('repair'); await page.waitForTimeout(2500);
{
  const m = await measure('repair'), s = await ask('http://localhost:8099');
  ok('repair pass rescues text the recoloring missed', !m.dim.length && s.stats.fixed > 0, `repaired ${s.stats.fixed} of ${s.stats.checked}, lowest ${m.worst[0].toFixed(1)}:1${m.dim.length ? ' DIM: ' + m.dim.join(' | ') : ''}`);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find((x) => x.name === 'TaskDuration').value;
  const t = await busy(); await page.waitForTimeout(4000);
  const used = ((await busy()) - t) / 4;
  ok('quiet when a 6,000-row page is idle', used < 0.05, `${(used * 100).toFixed(1)}% of one core`);
}
await open('tricky');
const css = (sel, prop) => page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s))[p], [sel, prop]);
ok('cascade order kept (plain button has no fill)', (await css('.plain', 'backgroundColor')) === 'rgba(0, 0, 0, 0)');
ok('dark logo flipped', (await css('#logo', 'filter')).includes('invert'));
ok('photo not flipped', !(await css('#photo', 'filter')).includes('invert'));
ok('style attributes untouched', (await page.getAttribute('div[style*=fffbe6]', 'style')) === 'background:#fffbe6;color:#5c4400;padding:8px');
await page.hover('.nest'); await page.waitForTimeout(100);
ok('hover keeps its own color', (await css('.nest', 'backgroundColor')) !== (await css('.tw', 'backgroundColor')));
await page.emulateMedia({ media: 'print' });
ok('printing stays light', (await css('.tw', 'backgroundColor')) === 'rgb(255, 255, 255)');
await page.emulateMedia({ media: 'screen' });
await page.waitForTimeout(200);
ok('dark again after printing', (await css('.tw', 'backgroundColor')) !== 'rgb(255, 255, 255)', String(await page.evaluate(() => matchMedia('print').matches)));

const before = 'rgb(255, 255, 255)';
await save({ on: true, sites: { localhost: { off: true } } }); await page.waitForTimeout(500);
ok('turning a site off restores it', (await css('.tw', 'backgroundColor')) === before && !(await page.$('[data-dusk-s],[data-dusk-a],[data-dusk-f],[data-dusk-i]')));
await page.reload(); await page.waitForTimeout(500);
ok('site stays off after reload', (await css('.tw', 'backgroundColor')) === before && (await css('html', 'colorScheme')) === 'normal');
await save({ on: true, sites: { localhost: { engine: 'invert' } } }); await page.waitForTimeout(500);
ok('invert method applies', (await css('html', 'filter')).includes('invert'));
await page.screenshot({ path: path.join(out, 'invert.png') });
await save({ on: true, theme: 'oled' }); await page.waitForTimeout(700);
ok('OLED tone gives pure black', (await css('.tw', 'backgroundColor')) === 'rgb(0, 0, 0)', await css('.tw', 'backgroundColor'));
await save({}); await page.waitForTimeout(300);

await open('dark');
ok('already-dark site left alone', (await ask('http://localhost:8099')).mode === 'native' && (await css('body', 'backgroundColor')) === 'rgb(16, 20, 24)');
await page.evaluate(() => document.documentElement.classList.add('light')); await page.waitForTimeout(3000);
ok('kicks in when that site switches to light', (await ask('http://localhost:8099')).mode === 'smart' && (await css('body', 'backgroundColor')) !== before);

// No white flash: film the load and look for a bright frame.
const cdp = await ctx.newCDPSession(page);
await page.goto('about:blank');
let frames = 0, flash = 0; const seq = [];
cdp.on('Page.screencastFrame', (f) => {
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  const i = PNG.sync.read(Buffer.from(f.data, 'base64')); frames++;
  let sum = 0, n = 0;
  for (let k = 0; k < i.data.length; k += 4 * 97) { sum += lum([i.data[k], i.data[k + 1], i.data[k + 2]]); n++; }
  seq.push((sum / n).toFixed(2));
  if (page.url().includes('tricky') && sum / n > 0.2) flash++;
});
await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
await page.waitForTimeout(200);
await page.goto('http://localhost:8099/tricky.html'); await page.waitForTimeout(3000);
await cdp.send('Page.stopScreencast');
ok('no white flash while loading', flash === 0, `${flash} bright of ${frames} frames: ${seq}`);

// Popup
const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url?.includes('8099')).id);
const pop = await ctx.newPage();
pop.on('pageerror', (e) => ok('popup script', false, e.message));
await pop.setViewportSize({ width: 300, height: 560 });
await pop.goto(`chrome-extension://${id}/popup/popup.html?tab=${tabId}`); await pop.waitForTimeout(700);
await pop.screenshot({ path: path.join(out, 'popup-on.png') });
await pop.click('#sky'); await pop.waitForTimeout(900);
ok('popup switches the site off', (await pop.getAttribute('#sky', 'aria-checked')) === 'false');
await pop.screenshot({ path: path.join(out, 'popup-off.png') });
await pop.click('#sky'); await pop.waitForTimeout(700);
ok('popup switches it back on', (await pop.getAttribute('#sky', 'aria-checked')) === 'true');
await pop.close();

ok('no page errors', !errors.length, errors.join(' | '));
await ctx.close(); server.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
