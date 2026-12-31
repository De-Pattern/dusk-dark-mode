importScripts('settings.js', 'color.js', 'pixels.js');

// ---------- fetches the page itself is not allowed to make ----------
// Reads stylesheets and small images from other origins, without cookies.
const MAX = { css: 4e6, image: 3e6 };
async function load(url, max) {
  if (!/^https?:/.test(url)) return null;
  const r = await fetch(url, { credentials: 'omit', cache: 'force-cache', signal: AbortSignal.timeout(8000) });
  if (!r.ok || +r.headers.get('content-length') > max) return null;
  return r;
}
async function css(url) {
  const r = await load(url, MAX.css);
  if (!r || !/text\/css/i.test(r.headers.get('content-type') || '')) return null;
  return { text: await r.text(), url: r.url };
}
async function image(url) {
  const r = await load(url, MAX.image);
  const type = (r && r.headers.get('content-type')) || '';
  if (!/^image\//i.test(type)) return null;
  if (/svg/i.test(type)) return DuskPixels.judgeSvg(await r.text());
  const bitmap = await createImageBitmap(await r.blob(), { resizeWidth: 32, resizeHeight: 32 });
  return DuskPixels.judge(bitmap);
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (m.type === 'css') { css(m.url).then(reply, () => reply(null)); return true; }
  if (m.type === 'image') { image(m.url).then(reply, () => reply(null)); return true; }
  if (m.type === 'state' && sender.tab) {
    chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#4a4a52' }).catch(() => {});
    chrome.action.setBadgeText({ tabId: sender.tab.id, text: m.mode === 'off' ? 'off' : '' }).catch(() => {});
  }
});

// ---------- no white flash ----------
// Reading settings takes a moment, so a tiny stylesheet paints the page dark
// before that. It is registered only for sites where Dusk is on.
async function registerFlash() {
  const s = await DuskSettings.get();
  await chrome.scripting.unregisterContentScripts({ ids: ['flash'] }).catch(() => {});
  if (!s.on) return;
  const skip = Object.entries(s.sites)
    .filter(([h, v]) => (v.off || v.engine === 'invert') && /^[a-z0-9.-]+$/i.test(h))
    .map(([h]) => `*://${h}/*`);
  await chrome.scripting.registerContentScripts([{
    id: 'flash', matches: ['<all_urls>'], excludeMatches: skip.length ? skip : undefined,
    css: ['src/flash.css'], runAt: 'document_start', persistAcrossSessions: true
  }]);
}
let chain = Promise.resolve();
const refreshFlash = () => (chain = chain.then(registerFlash).catch((e) => console.warn('Dusk flash guard:', e)));
chrome.storage.onChanged.addListener((c) => { if (c.dusk) refreshFlash(); });
chrome.runtime.onStartup.addListener(refreshFlash);

// ---------- install: cover the tabs that are already open ----------
chrome.runtime.onInstalled.addListener(async () => {
  await refreshFlash();
  const scripts = chrome.runtime.getManifest().content_scripts;
  for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] })) {
    for (const s of scripts) {
      chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true }, files: s.js, world: s.world || 'ISOLATED', injectImmediately: true
      }).catch(() => {});
    }
  }
});

// ---------- keyboard ----------
chrome.commands.onCommand.addListener(async (command, tab) => {
  const s = await DuskSettings.get();
  if (command === 'toggle-all') return DuskSettings.patch({ on: !s.on });
  if (command === 'toggle-site' && tab && tab.url) {
    const host = new URL(tab.url).hostname || 'local files';
    await DuskSettings.patchSite(host, { off: !(s.sites[host] || {}).off });
  }
});
