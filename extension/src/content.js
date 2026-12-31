// The conductor: decides whether a page needs Dusk, keeps the companion sheets
// in step with the page, and runs the readability check.
(() => {
  if (globalThis.__duskLoaded) return;
  globalThis.__duskLoaded = true;
  const root = document.documentElement;
  if (!(root instanceof HTMLElement)) return;

  const C = DuskColor, S = DuskCSS;
  const isTop = window === window.top;
  const host = (() => {
    const a = location.ancestorOrigins;
    const origin = a && a.length ? a[a.length - 1] : location.href;
    try { return new URL(origin).hostname || 'local files'; } catch { return 'local files'; }
  })();

  let settings = DuskSettings.merge();
  let mode = 'off';          // off | smart | invert | native (the site is already dark)
  let baseColor = { r: 0.08, g: 0.08, b: 0.08, a: 1 };
  let started = false;       // true once the settings have been read
  let lastError = '';

  const newSheet = (text = '') => {
    const s = new CSSStyleSheet({ media: 'screen' }); // printing stays light
    if (text) s.replaceSync(text);
    return s;
  };
  const sheets = { base: newSheet(), hints: newSheet(), inline: newSheet(), fixes: newSheet(), invert: newSheet() };
  const calm = newSheet('*,*::before,*::after{transition:none!important}');
  const ours = new WeakSet([...Object.values(sheets), calm]);

  // ================= stylesheets =================
  const scopes = new Set([document]);   // the document and every open shadow root
  const companions = new WeakMap();     // page sheet -> { sig, epoch, css }
  const byText = new Map();             // shadow <style> text -> companion, shared between components
  const fetched = new Map();            // cross-origin href -> { rules, base } | 'pending' | null
  let pending = 0;

  function fetchSheet(href) {
    if (!/^https?:/.test(href)) return null;
    const hit = fetched.get(href);
    if (hit !== undefined) return hit === 'pending' ? null : hit;
    fetched.set(href, 'pending');
    pending++;
    ask({ type: 'css', url: href }).then((r) => {
      let entry = null;
      if (r && r.text) {
        const sheet = new CSSStyleSheet();
        // Constructed sheets drop @import, so pull those in separately.
        const imports = [];
        const text = r.text.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?([^;]*);/gi, (all, u, cond) => {
          try { imports.push([new URL(u, r.url).href, cond.trim()]); } catch { /* unusable address */ }
          return '';
        });
        try { sheet.replaceSync(text); } catch (e) { note(e); }
        entry = { rules: sheet.cssRules, base: r.url, imports: imports.filter(([, c]) => !/\bprint\b/.test(c)).map(([u]) => u), lookup };
      }
      fetched.set(href, entry);
    }).finally(() => { pending--; schedule(); });
    return null;
  }

  function rulesOf(sheet, href) {
    try { return sheet && { rules: sheet.cssRules, base: sheet.href || document.baseURI, lookup }; } catch { /* cross-origin */ }
    return fetchSheet((sheet && sheet.href) || href);
  }
  function lookup(sheet, href) {
    return sheet ? rulesOf(sheet, href) : null;
  }
  // A fetched sheet comes with its own list of imports, which go first.
  function flatten(entry, depth = 0) {
    if (!entry) return [];
    const before = depth < 4 ? (entry.imports || []).flatMap((u) => flatten(fetchSheet(u), depth + 1)) : [];
    return [...before, entry];
  }

  function signature(sheet, parts) {
    let s = `${sheet.disabled}|${sheet.media.mediaText}`;
    for (const p of parts) {
      const n = p.rules.length;
      s += `|${n}`;
      if (n) s += `:${edge(p.rules[0])}:${edge(p.rules[n - 1])}`;
    }
    return s;
  }
  const edge = (r) => r.selectorText || r.name || r.type;

  function pageSheets(scope) {
    return [...scope.styleSheets, ...scope.adoptedStyleSheets].filter((s) => !ours.has(s) && !s.disabled);
  }

  let dirtyAll = false;
  function processSheets() {
    if (mode !== 'smart') return;
    const work = [];
    for (const scope of scopes) {
      if (scope !== document && !scope.host.isConnected) { scopes.delete(scope); continue; }
      const list = pageSheets(scope).map((sheet) => {
        const parts = flatten(rulesOf(sheet, sheet.href));
        const sig = signature(sheet, parts);
        const old = companions.get(sheet);
        const fresh = dirtyAll || !old || old.sig !== sig;
        if (fresh) for (const p of parts) S.registerRules(p.rules, p.lookup);
        return { sheet, parts, sig, fresh, shared: scope !== document && sheet.ownerNode && sheet.ownerNode.localName === 'style' };
      });
      work.push([scope, list]);
    }
    S.settle();
    dirtyAll = false;

    // Converting one sheet can reveal that another must publish a converted
    // variable, so repeat until nothing new turns up.
    for (let pass = 0; pass < 5; pass++) {
      const start = S.epoch;
      for (const [, list] of work) for (const item of list) refresh(item);
      if (S.epoch === start) break;
      for (const [, list] of work) for (const item of list) item.fresh = false;
    }
    for (const [scope, list] of work) adopt(scope, list.map((i) => companions.get(i.sheet).css));
  }

  function refresh({ sheet, parts, sig, fresh, shared }) {
    const old = companions.get(sheet);
    if (old && !fresh && old.epoch === S.epoch && old.sig === sig) return;
    const key = shared && sheet.ownerNode.textContent;
    const twin = key && byText.get(key);
    if (twin && twin.epoch === S.epoch && twin.sig === sig) { companions.set(sheet, twin); return; }
    const epoch = S.epoch;
    let text = '';
    for (const p of parts) text += S.generate(p.rules, p.base, p.lookup);
    const media = sheet.media.mediaText;
    if (media) text = `@media ${media}{${text}}`;
    let css = old && !old.shared ? old.css : null;
    if (!css) { css = newSheet(); ours.add(css); }
    if (!old || old.text !== text || css !== old.css) {
      try { css.replaceSync(text); } catch (e) { note(e); }
    }
    const entry = { sig, epoch, css, text, shared: !!key };
    companions.set(sheet, entry);
    if (key) { if (byText.size > 500) byText.clear(); byText.set(key, entry); }
  }

  function adopt(scope, companionSheets = []) {
    const own = scope.adoptedStyleSheets.filter((s) => !ours.has(s));
    let next = own;
    if (mode === 'smart') next = [...own, sheets.base, sheets.hints, ...companionSheets, sheets.inline, sheets.fixes];
    if (mode === 'invert' && scope === document) next = [...own, sheets.invert];
    if (calming) next = [...next, calm];
    const now = scope.adoptedStyleSheets;
    if (now.length !== next.length || next.some((s, i) => s !== now[i])) scope.adoptedStyleSheets = next;
  }

  // ================= base rules =================
  function configure() {
    const theme = DuskSettings.THEMES[settings.theme] || DuskSettings.THEMES.graphite;
    const base = (theme.base ?? settings.base) / 100;
    C.configure({ base, text: settings.text / 100, a: theme.a, b: theme.b });
    baseColor = C.convert({ r: 1, g: 1, b: 1, a: 1 }, 'bg');
    const text = C.format(C.convert({ r: 0, g: 0, b: 0, a: 1 }, 'fg'));
    const dim = settings.images < 100 ? `:where(img:not([data-dusk-i])){filter:brightness(${settings.images / 100})}` : '';
    // :where() keeps these weaker than anything the page says.
    sheets.base.replaceSync(`
      :root{color-scheme:dark!important}
      :where(html){color:${text};fill:${text}}
      :where(html[data-dusk-c]){background-color:${C.format(baseColor)}}
      :where(mask:not([fill]),clipPath:not([fill])){fill:#000}
      ${dim}
      [data-dusk-i="inv"]{filter:invert(1) hue-rotate(180deg)!important}
      html[data-dusk-wait] :not(img,video,canvas,iframe,svg,svg *,picture){background-color:${C.format(baseColor)}!important;color:${text}!important;border-color:${C.format(C.convert({ r: 0.85, g: 0.85, b: 0.85, a: 1 }, 'bd'))}!important}
    `);
    sheets.invert.replaceSync(`
      html{filter:invert(.92) hue-rotate(180deg)!important;background:#fff!important;color-scheme:light!important}
      img,video,picture>*,iframe[src*="youtube"],[style*="background-image: url"]{filter:invert(1) hue-rotate(180deg)!important}
    `);
    S.invalidate();
    for (const m of [inlineTokens, attrTokens, fixTokens]) m.clear();
    for (const k of ['hints', 'inline', 'fixes']) sheets[k].replaceSync('');
  }

  // ================= inline styles and old-school attributes =================
  // Identical inline styles share one rule, keyed by a small id attribute, so the
  // page's own style attribute is never edited.
  const inlineTokens = new Map(), attrTokens = new Map(), fixTokens = new Map();
  let nextId = 1;
  function token(map, sheet, css, selector) {
    let id = map.get(css);
    if (!id) {
      id = String(nextId++);
      map.set(css, id);
      sheet.insertRule(`${selector(id)}{${css}}`, sheet.cssRules.length);
    }
    return id;
  }
  const setAttr = (el, name, value) => {
    if (value == null) { if (el.hasAttribute(name)) el.removeAttribute(name); }
    else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };

  const STYLE_HINT = /color|background|border|shadow|fill|stroke|outline|--/;
  function inlineStyle(el) {
    const text = el.getAttribute('style');
    if (!text || !STYLE_HINT.test(text)) return setAttr(el, 'data-dusk-s', null);
    if (text.includes('--')) {
      for (const p of el.style) if (p.startsWith('--')) S.register(p, el.style.getPropertyValue(p).trim());
    }
    const css = S.convertBlock(el.style, document.baseURI, true);
    setAttr(el, 'data-dusk-s', css ? token(inlineTokens, sheets.inline, css, (id) => `[data-dusk-s="${id}"]`) : null);
  }

  const legacy = (v) => (v && (C.parse(v) || C.parse('#' + v))) || null;
  const hint = (css) => token(attrTokens, sheets.hints, css, (id) => `:where([data-dusk-a="${id}"])`);
  const as = (c, role) => C.format(C.convert(c, role));

  function attributes(el) {
    let css = '';
    const bg = legacy(el.getAttribute('bgcolor'));
    if (bg) css += `background-color:${as(bg, 'bg')};`;
    const fg = legacy(el.localName === 'font' ? el.getAttribute('color') : el.localName === 'body' ? el.getAttribute('text') : null);
    if (fg) css += `color:${as(fg, 'fg')};`;
    const bd = legacy(el.getAttribute('bordercolor'));
    if (bd) css += `border-color:${as(bd, 'bd')};`;
    if (css || el.hasAttribute('data-dusk-a')) setAttr(el, 'data-dusk-a', css ? hint(css) : null);
  }

  // Icons get recolored. Illustrations and charts keep their colors, apart from
  // text, near-black or near-white lines, and white backing panels.
  function svg(el) {
    const parts = [el, ...el.querySelectorAll('[fill],[stroke],text')].slice(0, 1500);
    const distinct = new Set();
    for (const p of parts) for (const a of ['fill', 'stroke']) {
      const c = C.parse(p.getAttribute(a) || 'none');
      if (c && c.a) distinct.add(C.format(c));
    }
    const icon = distinct.size <= 2;
    for (const p of parts) {
      if (p.closest('mask,clipPath,defs')) continue;
      let css = '';
      const isText = /^(text|tspan)$/.test(p.localName);
      const fill = C.parse(p.getAttribute('fill') || 'none');
      const stroke = C.parse(p.getAttribute('stroke') || 'none');
      if (fill && fill.a) {
        const [L, a, b] = C.toLab(fill);
        const panel = p.localName === 'rect' && L > 0.9 && Math.hypot(a, b) < 0.03;
        if (panel) css += `fill:${as(fill, 'bg')};`;
        else if (icon || isText) css += `fill:${as(fill, 'fg')};`;
      } else if (p === el && !icon && !p.hasAttribute('fill')) css += 'fill:#000;';
      else if (isText && !p.hasAttribute('fill') && !icon) css += `fill:${as({ r: 0, g: 0, b: 0, a: 1 }, 'fg')};`;
      if (stroke && stroke.a) {
        const [L, a, b] = C.toLab(stroke);
        if (icon || (L < 0.5 && Math.hypot(a, b) < 0.03)) css += `stroke:${as(stroke, 'fg')};`;
        else if (Math.hypot(a, b) < 0.03) css += `stroke:${as(stroke, 'bd')};`;
      }
      if (css || p.hasAttribute('data-dusk-a')) setAttr(p, 'data-dusk-a', css ? hint(css) : null);
    }
  }

  // ================= images =================
  // A dark logo on a transparent background vanishes on a dark page: flip it.
  const verdicts = new Map(); // url -> Promise<{ logo, bright }>
  function verdict(url, img) {
    if (!verdicts.has(url)) {
      verdicts.set(url, (async () => {
        if (img) {
          try { return DuskPixels.judge(await createImageBitmap(img, { resizeWidth: 32, resizeHeight: 32 })); } catch { /* cross-origin or svg */ }
        }
        if (url.startsWith('data:image/svg')) {
          const body = url.slice(url.indexOf(',') + 1);
          return DuskPixels.judgeSvg(/;base64,/.test(url) ? atob(body) : decodeURIComponent(body));
        }
        if (/^https?:/.test(url)) return (await ask({ type: 'image', url })) || {};
        if (url.startsWith('data:')) return DuskPixels.judge(await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: 32, resizeHeight: 32 }));
        return {};
      })().catch(() => ({})));
    }
    return verdicts.get(url);
  }
  async function image(el) {
    if (!el.complete || !el.naturalWidth) return;
    const url = el.currentSrc || el.src;
    const box = el.getBoundingClientRect();
    if (box.width > 500 || box.height > 260 || box.width < 4) return;
    const v = await verdict(url, el);
    if (mode === 'smart' && (el.currentSrc || el.src) === url) setAttr(el, 'data-dusk-i', v.logo ? 'inv' : null);
  }

  // ================= walking the DOM =================
  const waitingHosts = new Set(); // custom elements that may still attach a shadow root
  function shadowOf(el) {
    if (el.shadowRoot) return el.shadowRoot;
    if (!el.localName.includes('-')) return null;
    try { return chrome.dom.openOrClosedShadowRoot(el); } catch { return null; }
  }
  function enterShadow(el) {
    const s = shadowOf(el);
    if (!s) { if (el.localName.includes('-')) waitingHosts.add(el); return; }
    waitingHosts.delete(el);
    if (scopes.has(s)) return;
    scopes.add(s);
    observer.observe(s, OBSERVE);
    s.addEventListener('load', onLoad, true);
    scan(s);
    schedule();
  }

  function visit(el) {
    if (el.hasAttribute('style')) inlineStyle(el);
    if (el instanceof HTMLElement) {
      if (el.hasAttribute('bgcolor') || el.hasAttribute('color') || el.hasAttribute('text') || el.hasAttribute('bordercolor')) attributes(el);
      if (el.localName === 'img') image(el);
      if (el.shadowRoot || el.localName.includes('-')) enterShadow(el);
    } else if (el.localName === 'svg' && !(el.parentElement && el.parentElement.closest('svg'))) svg(el);
  }
  function scan(node) {
    if (node.nodeType === 1) visit(node);
    if (node.firstElementChild) for (const el of node.querySelectorAll('*')) visit(el);
  }

  // ================= readability check =================
  // Looks at what the browser actually painted, and repairs text that still
  // falls short of WCAG AA and any surface that is still bright.
  const queue = new Set();
  let auditTimer = 0, auditing = false;
  let stats = { checked: 0, fixed: 0 };
  const fix = (css) => token(fixTokens, sheets.fixes, css, (id) => `[data-dusk-f="${id}"]:not(#_#_#_)`);
  const SKIP = /^(script|style|link|meta|head|title|noscript|template|iframe|video|canvas|img|picture|source|br|object|embed)$/;

  function audit(node, delay = 350) {
    if (!node || mode !== 'smart') return;
    queue.add(node);
    if (!auditTimer && !auditing) auditTimer = setTimeout(runAudit, delay);
  }

  const parentOf = (el) => el.assignedSlot || el.parentElement || (el.getRootNode().host ?? null);
  const paint = (el, cs, under) => {
    const bg = C.parse(cs.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 };
    let out = { color: bg.a ? C.over(bg, under.color) : under.color, known: bg.a > 0.9 || under.known };
    const image = cs.backgroundImage;
    if (image !== 'none' && cs.backgroundClip !== 'text') {
      if (image.includes('url(')) out = { color: out.color, known: false, image };
      else {
        // Judge a gradient by its brightest stop, the worst case for light text.
        let worst = null;
        for (const m of image.match(/(rgba?|color|oklab|oklch|lab|lch)\([^()]*\)/g) || []) {
          const c = C.parse(m);
          if (!c) continue;
          const o = C.over(c, out.color);
          if (!worst || C.luminance(o) > C.luminance(worst)) worst = o;
        }
        if (worst) out.color = worst;
      }
    }
    return out;
  };
  function under(el) {
    const chain = [];
    for (let p = parentOf(el); p; p = parentOf(p)) chain.push(p);
    return chain.reduceRight((acc, p) => paint(p, getComputedStyle(p), acc), { color: baseColor, known: true });
  }

  function hasText(el) {
    if (/^(input|textarea|select)$/.test(el.localName)) return true;
    for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && /\S/.test(n.data)) return true;
    return false;
  }

  function* walk(el, below) {
    if (SKIP.test(el.localName) || !el.isConnected) return;
    const washed = el.hasAttribute('data-dusk-b');
    if (!washed && el.hasAttribute('data-dusk-f')) el.removeAttribute('data-dusk-f');
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    stats.checked++;
    let css = '';
    let here = paint(el, cs, below);
    const own = C.parse(cs.backgroundColor);

    if (own && own.a > 0.5 && cs.backgroundClip !== 'text') {
      const L = C.toLab(own)[0];
      const masked = (cs.maskImage || 'none') !== 'none';
      if (masked && L < 0.45) css += `background-color:${as(own, 'fg')}!important;`;
      else if (!masked && L > 0.62) {
        const c = C.convert(own, 'bg');
        css += `background-color:${C.format(c)}!important;`;
        here = { ...here, color: C.over(c, below.color) };
      }
    }
    if (here.image) backdrop(el, cs, here.image);

    if (hasText(el) && here.known && !here.image && cs.backgroundClip !== 'text') {
      const raw = C.parse(cs.webkitTextFillColor);
      if (raw && raw.a > 0.1) {
        const size = parseFloat(cs.fontSize);
        const big = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
        const wanted = big || el.disabled ? 3 : 4.5;
        const seen = C.over(raw, here.color);
        if (C.contrast(seen, here.color) < wanted) {
          const c = C.format(C.readable(seen, here.color, wanted + 0.1));
          css += `color:${c}!important;-webkit-text-fill-color:${c}!important;`;
        }
      }
    }
    if (css && !washed) { stats.fixed++; yield [el, css]; } else yield null;
    if (el.localName === 'svg') return;
    const kids = shadowOf(el) ? [...shadowOf(el).children, ...el.children] : el.children;
    for (const k of [...kids]) yield* walk(k, here);
  }

  // Text over a background picture: a bright texture needs a dark wash, and a
  // small dark icon needs flipping.
  async function backdrop(el, cs, image) {
    const urls = image.match(/url\("([^"]+)"\)/g);
    if (!urls || urls.length !== 1 || image.includes('gradient(') || el.hasAttribute('data-dusk-b')) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    const text = /\S/.test(el.textContent);
    if (!text && (w > 64 || h > 64 || el.childElementCount)) return;
    const v = await verdict(urls[0].slice(5, -2));
    if (mode !== 'smart') return;
    if (!text && v.logo) setAttr(el, 'data-dusk-i', 'inv');
    if (text && v.bright) {
      const wash = C.format({ ...baseColor, a: 0.84 });
      el.setAttribute('data-dusk-b', '');
      setAttr(el, 'data-dusk-f', fix(`background-image:linear-gradient(${wash},${wash}),${image}!important;`));
    }
  }

  function runAudit() {
    auditTimer = 0;
    if (mode !== 'smart' || auditing || !document.body) return;
    // Drop anything already covered by a queued ancestor.
    let roots = [...queue].filter((n) => n.isConnected);
    queue.clear();
    if (roots.length > 200) roots = [document.body];
    const set = new Set(roots);
    roots = roots.filter((n) => { for (let p = parentOf(n); p; p = parentOf(p)) if (set.has(p)) return false; return true; });
    auditing = true;
    const steps = (function* () { for (const r of roots) yield* walk(r, under(r)); })();
    const slice = (deadline) => {
      const found = [];
      let done = false;
      const end = performance.now() + Math.max(8, Math.min(24, deadline.timeRemaining()));
      try {
        while (performance.now() < end) {
          const n = steps.next();
          if (n.done) { done = true; break; }
          if (n.value) found.push(n.value);
        }
      } catch (e) { note(e); done = true; }
      if (mode !== 'smart') done = true;
      else for (const [el, css] of found) setAttr(el, 'data-dusk-f', fix(css));
      if (!done) return void requestIdleCallback(slice, { timeout: 400 });
      auditing = false;
      if (queue.size) auditTimer = setTimeout(runAudit, 350);
    };
    requestIdleCallback(slice, { timeout: 400 });
  }

  // ================= is the site already dark? =================
  function pageIsDark() {
    if (!document.body) return false;
    const opaque = (el) => {
      for (let p = el; p; p = parentOf(p)) {
        const c = C.parse(getComputedStyle(p).backgroundColor);
        if (c && c.a > 0.5) return c;
      }
      // Below a short page the browser keeps painting the body's color.
      const body = C.parse(getComputedStyle(document.body).backgroundColor);
      if (body && body.a > 0.5) return body;
      const scheme = getComputedStyle(root).colorScheme;
      const dark = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches);
      return dark ? { r: 0.07, g: 0.07, b: 0.07, a: 1 } : { r: 1, g: 1, b: 1, a: 1 };
    };
    let dark = 0, total = 0;
    for (const x of [0.1, 0.35, 0.65, 0.9]) for (const y of [0.15, 0.4, 0.65, 0.9]) {
      const el = document.elementFromPoint(innerWidth * x, innerHeight * y) || document.body;
      total++;
      if (C.toLab(opaque(el))[0] < 0.42) dark++;
    }
    return dark / total > 0.6;
  }

  // Take our styles off, look at the page as the site made it, put them back.
  function original(fn) {
    const saved = [...scopes].map((s) => [s, [...s.adoptedStyleSheets]]); // copied: the property is a live list
    for (const [s, list] of saved) s.adoptedStyleSheets = [...list.filter((x) => !ours.has(x)), calm];
    try { return fn(); } finally {
      for (const [s, list] of saved) s.adoptedStyleSheets = [...list.filter((x) => x !== calm), calm];
      getComputedStyle(root).color;
      for (const [s, list] of saved) s.adoptedStyleSheets = list;
    }
  }

  function check() {
    if (!isTop && innerWidth * innerHeight === 0) return;
    if (mode === 'smart') {
      const bare = (el) => { const c = getComputedStyle(el); return !(C.parse(c.backgroundColor) || {}).a && c.backgroundImage === 'none'; };
      const seen = original(() => ({ dark: !site().force && pageIsDark(), bare: document.body && bare(root) && bare(document.body) }));
      if (seen.dark) return setMode('native');
      setAttr(root, 'data-dusk-c', isTop && seen.bare ? '' : null);
    } else if (mode === 'native' && !pageIsDark()) setMode('smart');
  }

  // ================= switching =================
  const site = () => settings.sites[host] || {};
  let calming = false;
  function calmly(fn) {
    calming = true;
    try { fn(); } catch (e) { note(e); }
    for (const s of scopes) adoptNow(s);
    getComputedStyle(root).color;
    setTimeout(() => { calming = false; for (const s of scopes) adoptNow(s); }, 60);
  }
  const adoptNow = (scope) => adopt(scope, mode === 'smart' ? pageSheets(scope).map((s) => companions.get(s)?.css).filter(Boolean) : []);

  function setMode(next, force = false) {
    if (next === mode && !force) return;
    calmly(() => {
      mode = next;
      setAttr(root, 'data-dusk', mode);
      if (mode === 'smart') {
        configure();
        dirtyAll = true;
        processSheets();
        for (const s of scopes) scan(s);
        if (document.body) audit(document.body);
      } else {
        clearTimeout(auditTimer); auditTimer = 0; queue.clear();
        if (mode === 'invert') configure();
        for (const s of scopes) {
          for (const a of ['s', 'a', 'f', 'i', 'b', 'c']) {
            for (const el of s.querySelectorAll(`[data-dusk-${a}]`)) el.removeAttribute(`data-dusk-${a}`);
          }
        }
        endWait();
      }
    });
    report();
  }

  function apply() {
    if (!settings.on || site().off) return setMode('off', true);
    if (site().engine === 'invert') return setMode(isTop ? 'invert' : 'off', true);
    if (mode === 'native' && !site().force) return;
    setMode('smart', true);
    if (document.readyState !== 'loading') check();
  }

  // Until the first conversion is finished, hold a plain dark page instead of
  // letting the bright one flash through.
  let waiting = false;
  function beginWait() {
    waiting = true;
    setAttr(root, 'data-dusk-wait', '');
    setTimeout(endWait, 2500);
  }
  function endWait() {
    if (!waiting) return;
    waiting = false;
    setAttr(root, 'data-dusk-wait', null);
    if (document.body) audit(document.body);
  }

  // ================= keeping up with the page =================
  let scheduled = false, cost = 0;
  function process() {
    scheduled = false;
    if (mode !== 'smart') return;
    const t = performance.now();
    const before = S.epoch;
    try { processSheets(); } catch (e) { note(e); }
    cost = performance.now() - t;
    if (!pending && document.body) endWait();
    if (S.epoch !== before && document.body) audit(document.body, 700);
  }
  function schedule() {
    if (mode === 'invert') adoptNow(document); // the page may have replaced the sheet list
    if (scheduled || mode !== 'smart') return;
    scheduled = true;
    if (cost < 6) queueMicrotask(process);
    else if (document.hidden) setTimeout(process, 100);
    else requestAnimationFrame(process);
  }
  function onLoad(e) {
    const el = e.target;
    if (el.localName === 'link') { schedule(); audit(document.body, 500); }
    if (el.localName === 'img' && mode === 'smart') image(el);
  }

  const OBSERVE = {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['style', 'class', 'bgcolor', 'fill', 'stroke', 'media', 'disabled', 'href', 'rel', 'open', 'hidden', 'data-theme', 'data-color-mode', 'data-dusk', 'src']
  };
  let themeTimer = 0;
  const observer = new MutationObserver((list) => {
    if (started && !root.hasAttribute('data-dusk')) setAttr(root, 'data-dusk', mode);
    const svgs = new Set();
    for (const m of list) {
      const el = m.target;
      if (m.type === 'attributes' && (el === root || el === document.body) && m.attributeName !== 'style' && !m.attributeName.startsWith('data-dusk')) {
        clearTimeout(themeTimer);
        themeTimer = setTimeout(check, 400); // the site may have switched its own theme
      }
      if (mode !== 'smart') continue;
      if (m.type === 'childList') {
        if (el.localName === 'style' || el.localName === 'head') schedule();
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) { if (n.nodeType === 3 && el.nodeType === 1 && el.localName !== 'style') audit(el); continue; }
          if (/^(style|link)$/.test(n.localName) || (n.firstElementChild && n.querySelector('style,link'))) schedule();
          scan(n);
          audit(n);
          const owner = n instanceof SVGElement && n.closest('svg');
          if (owner && owner !== n) svgs.add(owner);
        }
        if ([...m.removedNodes].some((n) => n.localName === 'style' || n.localName === 'link')) schedule();
      } else {
        const a = m.attributeName;
        if (/^(style|link)$/.test(el.localName)) { schedule(); continue; }
        if (a === 'style') {
          const had = el.getAttribute('data-dusk-s');
          inlineStyle(el);
          if (had !== el.getAttribute('data-dusk-s') || el.hasAttribute('data-dusk-f') || /display|visib/.test(el.getAttribute('style') || '')) audit(el);
        } else if (a === 'fill' || a === 'stroke') {
          const owner = el.closest('svg');
          if (owner) svgs.add(owner);
        } else if (a === 'bgcolor') { attributes(el); audit(el); }
        else if (a !== 'src' && a !== 'href' && a !== 'data-dusk') audit(el);
      }
    }
    for (const s of svgs) svg(s);
  });

  // ================= talking to the rest of the extension =================
  function ask(message) {
    return new Promise((resolve) => {
      try { chrome.runtime.sendMessage(message, (r) => resolve(chrome.runtime.lastError ? null : r)); } catch { resolve(null); }
    });
  }
  function note(e) { lastError = String((e && e.stack) || e); }
  const status = () => ({ host, mode, on: settings.on, site: site(), stats, pending, lastError });
  function report() { if (isTop) ask({ type: 'state', mode }); }

  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    if (m.type === 'status' && isTop) reply(status());
  });
  let applyTimer = 0;
  chrome.storage.onChanged.addListener((changes) => {
    if (!changes.dusk) return;
    const before = settings;
    settings = DuskSettings.merge(changes.dusk.newValue);
    const key = (s) => JSON.stringify([s.on, s.theme, s.base, s.text, s.images, s.sites[host] || {}]);
    if (key(before) === key(settings)) return;
    
    clearTimeout(applyTimer);
    applyTimer = setTimeout(apply, 40);
  });

  // ================= start =================
  observer.observe(document, OBSERVE);
  document.addEventListener('load', onLoad, true);
  document.addEventListener('dusk:css', () => {
    for (const h of [...waitingHosts]) h.isConnected ? enterShadow(h) : waitingHosts.delete(h);
    schedule();
  });
  document.addEventListener('DOMContentLoaded', () => { process(); check(); });
  addEventListener('load', () => {
    check();
    if (document.body) audit(document.body);
    for (const t of [1500, 4000]) setTimeout(check, t);
  });
  // Safety net for changes that announce themselves to nobody.
  setInterval(() => {
    if (document.hidden) return;
    if (mode === 'smart' && cost < 40) process();
    else if (mode === 'invert') adoptNow(document);
    else if (mode === 'native') check();
  }, 2000);

  DuskSettings.get().then((s) => {
    settings = s;
    started = true;
    if (settings.on && !site().off && site().engine !== 'invert' && document.readyState === 'loading') beginWait();
    apply();
    if (document.readyState !== 'loading') process();
  });
})();
