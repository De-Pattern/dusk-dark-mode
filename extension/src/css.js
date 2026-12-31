// Turns a stylesheet into a companion sheet: same selectors, same conditions,
// same order, but only the color declarations, converted. Adopted after the
// page's own sheets, the companion wins exactly where the original would have.
var DuskCSS = globalThis.DuskCSS || (() => {
  const C = DuskColor;
  const COLOR_FN = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk)$/;
  const INTERESTING = /color|background|border|shadow|fill|stroke|outline|column-rule|text-decoration|blend|--/;
  const WIDE = /^(inherit|initial|unset|revert|revert-layer)$/i;

  // ---------- small parsers ----------
  // Index just past the bracket that closes the one at `i`.
  function closeParen(s, i) {
    let depth = 0;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\') i++;
      else if (ch === '"' || ch === "'") i = skipString(s, i) - 1;
      else if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) return i + 1;
    }
    return s.length;
  }
  function skipString(s, i) {
    const q = s[i++];
    while (i < s.length && s[i] !== q) i += s[i] === '\\' ? 2 : 1;
    return i + 1;
  }
  function split(s, isSeparator) {
    const out = [];
    let start = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\') i++;
      else if (ch === '"' || ch === "'") i = skipString(s, i) - 1;
      else if (ch === '(') i = closeParen(s, i) - 1;
      else if (isSeparator(ch)) { out.push(s.slice(start, i).trim()); start = i + 1; }
    }
    out.push(s.slice(start).trim());
    return out.filter(Boolean);
  }
  const byComma = (s) => split(s, (c) => c === ',');
  const bySpace = (s) => split(s, (c) => c === ' ' || c === '\n' || c === '\t');

  function declarations(cssText) {
    const out = [];
    for (const d of split(cssText, (c) => c === ';')) {
      const i = d.indexOf(':');
      if (i < 1) continue;
      let value = d.slice(i + 1).trim(), important = false;
      if (/!\s*important$/i.test(value)) { important = true; value = value.replace(/\s*!\s*important$/i, ''); }
      out.push([d.slice(0, i).trim(), value, important]);
    }
    return out;
  }

  // `var(--name, fallback)` as [name, fallback], when that is the entire value.
  function soleVar(s) {
    if (!/^var\(/i.test(s) || closeParen(s, 3) !== s.length) return null;
    const inner = s.slice(4, -1);
    const comma = inner.indexOf(',');
    return comma < 0 ? [inner.trim(), ''] : [inner.slice(0, comma).trim(), inner.slice(comma + 1).trim()];
  }

  function absolute(value, base) {
    if (!value.includes('url(')) return value;
    return value.replace(/url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"']*))\s*\)/gi, (all, a, b, c) => {
      const u = a ?? b ?? c ?? '';
      if (!u || /^(data:|blob:|#)/i.test(u)) return all;
      try { return `url("${new URL(u.replace(/\\(.)/g, '$1'), base).href.replace(/"/g, '%22')}")`; } catch { return all; }
    });
  }

  // ---------- what each custom property holds ----------
  // Every `--x` seen anywhere, so `background: var(--x)` can be told apart from
  // a color, a gradient or a shorthand fragment.
  const values = new Map();   // name -> Set of raw values
  const demand = new Map();   // name -> Set of roles that need a converted copy
  let kindMemo = new Map();
  const asked = new Map();    // name -> kind handed out during generation
  let epoch = 0;

  function register(name, value) {
    let set = values.get(name);
    if (!set) values.set(name, (set = new Set()));
    if (set.has(value) || set.size > 40) return;
    set.add(value);
    kindMemo = new Map();
  }

  function classify(value, seen) {
    const v = value.trim();
    if (!v || WIDE.test(v)) return undefined;
    const ref = soleVar(v);
    if (ref) return kind(ref[0], seen) || (ref[1] ? classify(ref[1], seen) : undefined);
    if (/^currentcolor$/i.test(v) || C.parse(v)) return 'color';
    const fn = /^([a-z-]+)\(/i.exec(v);
    if (fn && COLOR_FN.test(fn[1].toLowerCase()) && closeParen(v, fn[0].length - 1) === v.length) return 'color';
    if (/^[a-z]+$/i.test(v)) return CSS.supports('color', v) ? 'color' : 'other';
    if (/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i.test(v)) return 'complex';
    for (const m of v.matchAll(/var\(\s*(--[^\s,)]+)/g)) {
      const k = kind(m[1], seen);
      if (k === 'complex' || (k === 'color' && !/^[\d.%\s]+$/.test(v))) return 'complex';
    }
    for (const w of v.match(/[a-z]+/gi) || []) if (Object.hasOwn(C.NAMED, w.toLowerCase()) && !v.includes('url(')) return 'complex';
    return 'other';
  }

  function kind(name, seen = new Set()) {
    if (kindMemo.has(name)) return kindMemo.get(name);
    if (seen.has(name) || !values.has(name)) return undefined;
    seen.add(name);
    let out;
    for (const v of values.get(name)) {
      const k = classify(v, seen);
      if (k === 'complex') { out = k; break; }
      if (k === 'color' || !out) out = k || out;
    }
    seen.delete(name);
    if (!seen.size) kindMemo.set(name, out);
    return out;
  }

  function ask(name) {
    const k = kind(name);
    asked.set(name, k);
    return k;
  }
  function need(name, role) {
    let set = demand.get(name);
    if (!set) demand.set(name, (set = new Set()));
    if (!set.has(role)) { set.add(role); epoch++; }
  }
  // Call after registering new values: moves the epoch if an earlier answer is now wrong.
  function settle() {
    for (const [name, k] of asked) if (kind(name) !== k) { asked.clear(); epoch++; return; }
  }

  // ---------- values ----------
  const copyName = (name, role) => `--dusk-${role}${name}`;

  function convertVar(text, role, strict) {
    const [name, fallback] = soleVar(text);
    const k = ask(name);
    if (k === 'complex' && !strict) {
      need(name, role);
      return `var(${copyName(name, role)}, ${text})`;
    }
    if (k === 'other' || (role === 'sh' && k === 'color')) return text;
    if (k === 'color' || strict) return C.expression(text, role);
    if (fallback) {
      const fk = classify(fallback, new Set());
      if (fk === 'color' && role !== 'sh') return C.expression(text, role);
      if (fk === 'complex') return `var(${name}, ${convertAs(fallback, role)})`;
    }
    return text;
  }

  function convertFunction(text, role) {
    const c = C.parse(text);
    if (c) return C.format(C.convert(c, role));
    // rgb(1 2 3 / var(--alpha)): convert the literal part, keep the variable alpha.
    const m = /^(rgb|hsl)a?\(\s*([\d.]+(?:deg)?%?[\s,]+[\d.]+%?[\s,]+[\d.]+%?)\s*[,/]\s*(var\(.*\))\s*\)$/i.exec(text);
    if (m && closeParen(m[3], 3) === m[3].length) {
      const lit = C.parse(`${m[1]}(${m[2]})`);
      if (lit) return C.format(C.convert(lit, role)).replace(')', ` / ${m[3]})`);
    }
    return C.expression(text, role);
  }

  // Converts every color inside `value`. `strict` means the property accepts
  // nothing but a color, so any variable in it must be one.
  function convertValue(value, role, strict = false) {
    let out = '', i = 0;
    while (i < value.length) {
      const ch = value[i];
      if (ch === '"' || ch === "'") {
        const e = skipString(value, i);
        out += value.slice(i, e); i = e;
      } else if (ch === '#') {
        const m = /^#[0-9a-f]+/i.exec(value.slice(i));
        const c = m && C.parse(m[0]);
        const t = m ? m[0] : ch;
        out += c ? C.format(C.convert(c, role)) : t; i += t.length;
      } else if (/[a-z-]/i.test(ch)) {
        const word = /^[a-z0-9_-]+/i.exec(value.slice(i))[0];
        const next = i + word.length;
        if (value[next] === '(') {
          const e = closeParen(value, next);
          const text = value.slice(i, e), fn = word.toLowerCase();
          if (fn === 'var') out += convertVar(text, role, strict);
          else if (COLOR_FN.test(fn)) out += convertFunction(text, role);
          else if (fn === 'url' || fn === 'calc' || fn === 'env' || fn === 'attr') out += text;
          else out += `${word}(${convertValue(text.slice(word.length + 1, -1), role)})`;
          i = e;
        } else {
          const c = Object.hasOwn(C.NAMED, word.toLowerCase()) && C.parse(word);
          out += c ? C.format(C.convert(c, role)) : word; i = next;
        }
      } else if (/[\d.]/.test(ch)) {
        const t = /^[\d.]+[a-z%]*/i.exec(value.slice(i))[0];
        out += t; i += t.length;
      } else { out += ch; i++; }
    }
    return out;
  }

  function convertShadow(value) {
    return byComma(value).map((shadow) => {
      const parts = bySpace(shadow);
      if (parts.length === 1) return convertValue(shadow, 'sh');
      const lengths = parts.filter((p) => /^-?[\d.]+[a-z]*$/i.test(p)).map(parseFloat);
      const inset = parts.includes('inset');
      // A hard-edged shadow is really a border; a huge inset one is a fill.
      const role = inset && lengths[3] > 50 ? 'bg' : lengths.length > 2 && !lengths[2] ? 'bd' : null;
      if (role) return convertValue(shadow, role);
      return parts.map((p) => {
        const c = C.parse(p);
        return c && C.toLab(c)[0] > 0.5 ? C.format(C.convert(c, 'bg')) : p;
      }).join(' ');
    }).join(', ');
  }

  const convertAs = (value, role, strict) => (role === 'sh' ? convertShadow(value) : convertValue(value, role, strict));

  // ---------- properties ----------
  const STRICT = {
    color: 'fg', '-webkit-text-fill-color': 'fg', '-webkit-text-stroke-color': 'fg', 'caret-color': 'fg',
    'text-decoration-color': 'fg', 'text-emphasis-color': 'fg', 'outline-color': 'fg',
    fill: 'fg', stroke: 'fg', 'background-color': 'bg', 'column-rule-color': 'bd'
  };
  for (const s of ['top', 'right', 'bottom', 'left', 'inline-start', 'inline-end', 'block-start', 'block-end']) STRICT[`border-${s}-color`] = 'bd';

  const sides = (...s) => s.map((x) => `border-${x}-color`);
  const SHORTHAND = {
    border: sides('top', 'right', 'bottom', 'left'), 'border-color': sides('top', 'right', 'bottom', 'left'),
    'border-top': sides('top'), 'border-right': sides('right'), 'border-bottom': sides('bottom'), 'border-left': sides('left'),
    'border-inline': sides('inline-start', 'inline-end'), 'border-inline-color': sides('inline-start', 'inline-end'),
    'border-block': sides('block-start', 'block-end'), 'border-block-color': sides('block-start', 'block-end'),
    'border-inline-start': sides('inline-start'), 'border-inline-end': sides('inline-end'),
    'border-block-start': sides('block-start'), 'border-block-end': sides('block-end'),
    outline: ['outline-color'], 'column-rule': ['column-rule-color'], 'text-decoration': ['text-decoration-color'],
    '-webkit-text-stroke': ['-webkit-text-stroke-color'], 'text-emphasis': ['text-emphasis-color']
  };

  function tokenType(t) {
    if (/^(url|image-set|-webkit-image-set|cross-fade|element|paint|(-webkit-|-moz-)?(repeating-)?(linear|radial|conic)-gradient|-webkit-gradient)\(/i.test(t)) return 'image';
    if (/^var\(/i.test(t)) {
      const [name, fallback] = soleVar(t) || [];
      return ask(name) || (fallback && classify(fallback, new Set())) || 'unknown';
    }
    if (/^currentcolor$/i.test(t) || C.parse(t)) return 'color';
    const fn = /^([a-z-]+)\(/i.exec(t);
    return fn && COLOR_FN.test(fn[1].toLowerCase()) ? 'color' : 'other';
  }

  // `background` with a variable in it: the browser can't split it into
  // longhands yet, so work out which parts are the color and the images.
  function varBackground(value, imageRole, bgRole) {
    const images = [];
    let color = 'transparent';
    for (const layer of byComma(value)) {
      let image = 'none';
      for (const t of bySpace(layer.replace(/\s*\/\s*/g, ' / '))) {
        const type = tokenType(t);
        if (type === 'unknown') return [];
        if (type === 'complex') return [['background', convertValue(value, bgRole)]];
        if (type === 'image') image = convertValue(t, imageRole);
        if (type === 'color') color = convertValue(t, bgRole, true);
      }
      images.push(image);
    }
    return [['background-color', color], ['background-image', images.join(', ')]];
  }

  // One declaration in, converted declarations out. `style` supplies longhands.
  function convertDeclaration([prop, value], style, ctx) {
    if (prop.startsWith('--')) {
      const roles = demand.get(prop);
      if (!roles || kind(prop) === 'other') return [];
      return [...roles].map((role) => [copyName(prop, role), convertAs(value, role)]);
    }
    const bgRole = ctx.masked ? 'fg' : 'bg';
    const imageRole = ctx.clipText ? 'fg' : 'bg';
    if (prop in STRICT) {
      const role = prop === 'background-color' ? bgRole : STRICT[prop];
      return [[prop, convertValue(value, role, true)]];
    }
    if (prop === 'background') {
      if (WIDE.test(value)) return [['background-color', value], ['background-image', value]];
      if (value.includes('var(')) return varBackground(value, imageRole, bgRole);
      return [
        ['background-color', convertValue(style.getPropertyValue('background-color') || 'transparent', bgRole, true)],
        ['background-image', convertValue(style.getPropertyValue('background-image') || 'none', imageRole)]
      ];
    }
    if (prop === 'background-image') return [[prop, convertValue(value, imageRole)]];
    if (prop in SHORTHAND) {
      const longs = SHORTHAND[prop], role = STRICT[longs[0]];
      if (!value.includes('var(')) {
        return longs.map((l) => [l, convertValue(style.getPropertyValue(l) || 'currentcolor', role, true)]);
      }
      const tokens = bySpace(value).map((t) => [t, tokenType(t)]);
      if (/-color$/.test(prop)) return [[prop, convertValue(value, role, true)]];
      if (tokens.some(([, k]) => k === 'complex')) return [[prop, convertValue(value, role)]];
      const color = tokens.find(([, k]) => k === 'color');
      if (!color && tokens.some(([, k]) => k === 'unknown')) return [];
      const v = color ? convertValue(color[0], role, true) : 'currentcolor';
      return longs.map((l) => [l, v]);
    }
    if (prop === 'box-shadow') return [[prop, convertShadow(value)]];
    if (prop === 'text-shadow') return [[prop, convertValue(value, 'bg')]];
    if (prop === 'scrollbar-color') return [[prop, convertValue(value, 'bg')]];
    if (prop === 'color-scheme') return [[prop, 'dark']];
    // Multiply and darken assume a white page; on a dark one they erase the element.
    if (prop === 'mix-blend-mode') return [[prop, /multiply|darken|color-burn/.test(value) ? 'normal' : value]];
    return [];
  }

  function convertBlock(style, base, inline = false) {
    const text = style.cssText;
    if (!text || !INTERESTING.test(text)) return '';
    const ctx = {
      clipText: /\btext\b/.test(style.getPropertyValue('background-clip')) || /background-clip:\s*text/.test(text),
      masked: /mask(-image)?:[^;]*(url\(|var\(|gradient\()/.test(text)
    };
    let out = '';
    for (const d of declarations(text)) {
      for (const [p, v] of convertDeclaration(d, style, ctx)) {
        if (inline && p === 'background-image' && !v.includes('gradient(')) continue;
        out += `${p}:${absolute(v, base)}${d[2] || inline ? '!important' : ''};`;
      }
    }
    return out;
  }

  // ---------- rules ----------
  function registerRules(rules, lookup) {
    for (const rule of rules) {
      if (rule.style && rule.style.length && !(rule instanceof CSSFontFaceRule)) {
        for (const prop of rule.style) if (prop.startsWith('--')) register(prop, rule.style.getPropertyValue(prop).trim());
      }
      if (rule instanceof CSSPropertyRule && rule.initialValue) register(rule.name, rule.initialValue);
      if (rule instanceof CSSImportRule) {
        const sub = lookup(rule.styleSheet, rule.href);
        if (sub) registerRules(sub.rules, sub.lookup);
      } else if (rule.cssRules && rule.cssRules.length) registerRules(rule.cssRules, lookup);
    }
  }

  function prelude(rule) {
    if (rule instanceof CSSMediaRule) return `@media ${rule.media.mediaText}`;
    if (rule instanceof CSSSupportsRule) return `@supports ${rule.conditionText}`;
    if (rule instanceof CSSLayerBlockRule) return `@layer ${rule.name}`;
    const t = rule.cssText;
    return t.slice(0, t.indexOf('{'));
  }

  const memo = new WeakMap(); // style rule -> { epoch, css }

  function generate(rules, base, lookup) {
    let out = '';
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        const hit = memo.get(rule);
        let css = hit && hit.epoch === epoch ? hit.css : null;
        if (css === null) {
          css = convertBlock(rule.style, base);
          memo.set(rule, { epoch, css });
        }
        if (rule.cssRules.length) css += generate(rule.cssRules, base, lookup);
        if (css) out += `${rule.selectorText}{${css}}\n`;
      } else if (rule instanceof CSSImportRule) {
        const sub = lookup(rule.styleSheet, rule.href);
        let css = sub ? generate(sub.rules, sub.base, sub.lookup) : '';
        if (!css) continue;
        if (rule.layerName != null) css = `@layer ${rule.layerName}{${css}}`;
        if (rule.supportsText) css = `@supports ${/^\(|^not|^selector/.test(rule.supportsText) ? rule.supportsText : `(${rule.supportsText})`}{${css}}`;
        if (rule.media && rule.media.mediaText) css = `@media ${rule.media.mediaText}{${css}}`;
        out += css;
      } else if (rule instanceof CSSKeyframesRule) {
        let frames = '', changed = false;
        for (const f of rule.cssRules) {
          const css = convertBlock(f.style, base);
          if (css) changed = true;
          frames += `${f.keyText}{${absolute(f.style.cssText, base)}${css}}`;
        }
        if (changed) out += `@keyframes ${CSS.escape(rule.name)}{${frames}}\n`;
      } else if (rule.cssRules) {
        if (rule instanceof CSSMediaRule && /^print$/i.test(rule.media.mediaText)) continue;
        const css = generate(rule.cssRules, base, lookup);
        if (css) out += `${prelude(rule)}{${css}}\n`;
      } else if (rule.style && globalThis.CSSNestedDeclarations && rule instanceof CSSNestedDeclarations) {
        out += convertBlock(rule.style, base);
      }
    }
    return out;
  }

  return {
    generate, registerRules, register, settle, convertBlock, convertValue,
    get epoch() { return epoch; },
    invalidate() { epoch++; }
  };
})();
