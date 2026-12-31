// Shared by the content script, the popup and the background worker.
var DuskSettings = globalThis.DuskSettings || (() => {
  const DEFAULTS = {
    on: true,          // master switch
    theme: 'graphite', // one of THEMES
    base: 21,          // lightness of a pure white page after conversion, 0-32
    text: 92,          // lightness of pure black text after conversion, 75-100
    images: 90,        // image brightness in percent
    sites: {}          // host -> { off, engine: 'smart' | 'invert', force }
  };

  // a / b are OKLab offsets added to every neutral surface.
  const THEMES = {
    graphite: { label: 'Graphite', a: 0, b: -0.002 },
    midnight: { label: 'Midnight', a: -0.003, b: -0.022 },
    ember: { label: 'Ember', a: 0.006, b: 0.011 },
    moss: { label: 'Moss', a: -0.012, b: 0.006 },
    oled: { label: 'OLED', a: 0, b: 0, base: 0 }
  };

  const merge = (s) => ({ ...DEFAULTS, ...(s || {}), sites: { ...((s && s.sites) || {}) } });
  const get = async () => merge((await chrome.storage.local.get('dusk')).dusk);
  const set = (s) => chrome.storage.local.set({ dusk: s });

  async function patch(change) {
    const next = { ...(await get()), ...change };
    await set(next);
    return next;
  }

  async function patchSite(host, change) {
    const s = await get();
    const site = { ...(s.sites[host] || {}), ...change };
    for (const k of Object.keys(site)) if (site[k] === undefined || site[k] === false) delete site[k];
    if (Object.keys(site).length) s.sites[host] = site;
    else delete s.sites[host];
    await set(s);
    return s;
  }

  return { DEFAULTS, THEMES, merge, get, set, patch, patchSite };
})();
