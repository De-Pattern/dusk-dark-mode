const $ = (id) => document.getElementById(id);
let tab, host = '', settings, live = null, reachable = false;

const MESSAGES = {
  smart: 'Dark',
  invert: 'Dark, by inverting',
  native: 'Already dark, left alone',
  off: 'Off for this site'
};

async function status() {
  try { return await chrome.tabs.sendMessage(tab.id, { type: 'status' }, { frameId: 0 }); } catch { return null; }
}

function swatches() {
  const box = document.querySelector('.swatches');
  for (const [id, t] of Object.entries(DuskSettings.THEMES)) {
    const label = document.createElement('label');
    label.title = t.label;
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'theme', value: id });
    input.setAttribute('aria-label', t.label);
    const chip = document.createElement('span');
    chip.textContent = 'Aa';
    label.append(input, chip);
    box.append(label);
    input.addEventListener('change', () => save({ theme: id }));
  }
}

function render() {
  const site = settings.sites[host] || {};
  const mode = !settings.on ? 'off' : live ? live.mode : 'off';
  const dark = reachable && mode !== 'off';
  $('host').textContent = host || 'This page';
  $('sky').setAttribute('aria-checked', String(dark));
  $('sky').disabled = !reachable;
  $('state').textContent = !reachable ? "Chrome doesn't allow changes here" : !settings.on ? 'Dusk is off everywhere' : MESSAGES[mode];
  $('force').hidden = !(mode === 'native' || (site.force && dark));
  $('force').textContent = site.force ? "Go back to the site's own colors" : 'Recolor it anyway';
  $('engine').disabled = !reachable;
  const engine = site.engine || 'smart';
  for (const r of document.querySelectorAll('[name=engine]')) r.checked = r.value === engine;
  $('engine-note').textContent = engine === 'invert'
    ? 'Flips the whole page. Good for apps that draw on a canvas, like Google Docs.'
    : 'Rebuilds the site\'s colors. Try Invert if part of a page stays white.';
  $('controls').classList.toggle('idle', !dark);
  for (const r of document.querySelectorAll('[name=theme]')) r.checked = r.value === settings.theme;
  for (const k of ['base', 'text', 'images']) {
    $(k).value = settings[k];
    document.querySelector(`output[for=${k}]`).textContent = `${settings[k]}%`;
  }
  $('base').disabled = settings.theme === 'oled';
  if (settings.theme === 'oled') document.querySelector('output[for=base]').textContent = 'Pure black';
  $('on').checked = settings.on;
  document.querySelectorAll('.swatches label').forEach((l) => {
    const t = DuskSettings.THEMES[l.firstChild.value];
    DuskColor.configure({ base: (t.base ?? settings.base) / 100, text: settings.text / 100, a: t.a, b: t.b });
    const chip = l.lastChild;
    chip.style.background = DuskColor.format(DuskColor.convert(DuskColor.parse('#fff'), 'bg'));
    chip.style.color = DuskColor.format(DuskColor.convert(DuskColor.parse('#000'), 'fg'));
  });
}

async function refresh() {
  live = await status();
  if (live) { reachable = true; host = live.host; }
  render();
}
let timer;
const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 180); };

async function save(change) { settings = await DuskSettings.patch(change); render(); later(); }
async function saveSite(change) { settings = await DuskSettings.patchSite(host, change); render(); later(); }

(async () => {
  swatches();
  settings = await DuskSettings.get();
  // ?tab=ID lets the test suite open this page in a normal tab.
  const id = Number(new URLSearchParams(location.search).get('tab'));
  tab = id ? await chrome.tabs.get(id) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  try { host = new URL(tab.url).hostname; } catch { /* no address */ }
  await refresh();

  $('sky').addEventListener('click', async () => {
    const off = !!(settings.sites[host] || {}).off;
    if (!settings.on) await DuskSettings.patch({ on: true });
    if (!settings.on) return saveSite({ off: false });
    saveSite({ off: !off });
  });
  $('force').addEventListener('click', () => saveSite({ force: !(settings.sites[host] || {}).force }));
  document.querySelectorAll('[name=engine]').forEach((r) => r.addEventListener('change', () => saveSite({ engine: r.value === 'invert' ? 'invert' : undefined })));
  let pendingSave;
  for (const k of ['base', 'text', 'images']) {
    $(k).addEventListener('input', () => {
      settings[k] = +$(k).value;
      render();
      clearTimeout(pendingSave);
      pendingSave = setTimeout(() => save({ [k]: settings[k] }), 90);
    });
  }
  $('on').addEventListener('change', () => save({ on: $('on').checked }));
  $('reset').addEventListener('click', () => {
    const { theme, base, text, images } = DuskSettings.DEFAULTS;
    save({ theme, base, text, images });
  });
})();
