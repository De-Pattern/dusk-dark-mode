// Draws the toolbar icons.
import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage();
for (const s of [16, 32, 48, 128]) {
  await p.setViewportSize({ width: s, height: s });
  await p.setContent(`<body style="margin:0;background:none"><svg width="${s}" height="${s}" viewBox="0 0 32 32" style="display:block"><defs><clipPath id="r"><rect width="32" height="32" rx="7"/></clipPath><linearGradient id="g" x2="0" y2="1"><stop stop-color="#26243a"/><stop offset=".7" stop-color="#8a4a55"/></linearGradient></defs><g clip-path="url(#r)"><rect width="32" height="32" fill="url(#g)"/><circle cx="16" cy="20" r="9" fill="#f0a35e"/><rect y="20" width="32" height="12" fill="#17161c"/></g></svg>`);
  await p.screenshot({ path: `extension/icons/${s}.png`, omitBackground: true });
}
await b.close();
