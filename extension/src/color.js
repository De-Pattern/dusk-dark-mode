// Color parsing and the light-to-dark mapping. Everything is done in OKLab so
// that equal steps look equal and hues survive the trip.
var DuskColor = globalThis.DuskColor || (() => {
  const NAMED = {};
  ('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 ' +
   'blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 ' +
   'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b ' +
   'darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f ' +
   'darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f ' +
   'darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 ' +
   'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff ' +
   'gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c ' +
   'indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 ' +
   'lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 ' +
   'lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de ' +
   'lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd ' +
   'mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc ' +
   'mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 ' +
   'oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 ' +
   'paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 ' +
   'purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 ' +
   'seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 ' +
   'snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee ' +
   'wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32').split(' ')
    .forEach((x, i, all) => { if (i % 2 === 0) NAMED[x] = all[i + 1]; });

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

  // Colors are { r, g, b, a } with every channel 0-1.
  function toLab({ r, g, b }) {
    r = toLinear(r); g = toLinear(g); b = toLinear(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    ];
  }

  function fromLab(L, A, B, a = 1) {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    const ch = (x) => clamp(toGamma(Math.max(0, x)), 0, 1);
    return {
      r: ch(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      g: ch(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      b: ch(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
      a
    };
  }

  const num = (t, scale = 1) => {
    if (t === 'none') return 0;
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i.test(t)) return NaN;
    return t.endsWith('%') ? (parseFloat(t) / 100) * scale : parseFloat(t);
  };
  const angle = (t) => {
    if (t === 'none') return 0;
    const m = /^([-+]?[\d.]+(?:e[-+]?\d+)?)(deg|rad|turn|grad)?$/i.exec(t);
    if (!m) return NaN;
    return parseFloat(m[1]) * ({ rad: 180 / Math.PI, turn: 360, grad: 0.9 }[m[2]] || 1);
  };

  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)];
  }

  const cache = new Map();
  let ctx;

  // Returns a color, or null when the text is not a plain literal color.
  function parse(text) {
    const key = text.trim().toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const c = parseRaw(key);
    if (cache.size > 20000) cache.clear();
    cache.set(key, c);
    return c;
  }

  function parseRaw(t) {
    if (t === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    if (Object.hasOwn(NAMED, t)) t = '#' + NAMED[t];
    if (t[0] === '#') {
      let h = t.slice(1);
      if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(h)) return null;
      if (h.length < 5) h = h.replace(/./g, '$&$&');
      const v = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
      return { r: v(0), g: v(2), b: v(4), a: h.length === 8 ? v(6) : 1 };
    }
    const m = /^([a-z]+)\(([^()]*)\)$/.exec(t);
    if (!m) return null;
    const p = m[2].replace(/[,/]/g, ' ').trim().split(/\s+/);
    const fn = m[1];
    const alpha = (x) => (x === undefined ? 1 : clamp(num(x), 0, 1));
    let c = null;
    if (fn === 'rgb' || fn === 'rgba') {
      const v = p.slice(0, 3).map((x) => clamp(num(x, 255) / 255, 0, 1));
      c = { r: v[0], g: v[1], b: v[2], a: alpha(p[3]) };
    } else if (fn === 'hsl' || fn === 'hsla') {
      const pc = (x) => clamp(x === 'none' ? 0 : parseFloat(x) / 100, 0, 1);
      if (p.slice(1, 3).some((x) => isNaN(num(x)))) return null;
      const v = hsl(angle(p[0]), pc(p[1]), pc(p[2]));
      c = { r: v[0], g: v[1], b: v[2], a: alpha(p[3]) };
    } else if (fn === 'oklab') {
      c = fromLab(num(p[0]), num(p[1], 0.4), num(p[2], 0.4), alpha(p[3]));
    } else if (fn === 'oklch') {
      const C = num(p[1], 0.4), H = (angle(p[2]) * Math.PI) / 180;
      c = fromLab(num(p[0]), C * Math.cos(H), C * Math.sin(H), alpha(p[3]));
    } else if (fn === 'color' && p[0] === 'srgb') {
      const v = p.slice(1, 4).map((x) => clamp(num(x), 0, 1));
      c = { r: v[0], g: v[1], b: v[2], a: alpha(p[4]) };
    } else if (/^(hwb|lab|lch|color)$/.test(fn) && typeof document !== 'undefined' && CSS.supports('color', t)) {
      // Rare syntaxes: let the browser do the conversion.
      ctx ||= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = t;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      c = { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255, a: d[3] / 255 };
    }
    return c && [c.r, c.g, c.b, c.a].every(Number.isFinite) ? c : null;
  }

  function format({ r, g, b, a }) {
    const n = (x) => Math.round(x * 255);
    return a >= 1 ? `rgb(${n(r)} ${n(g)} ${n(b)})` : `rgb(${n(r)} ${n(g)} ${n(b)} / ${+a.toFixed(3)})`;
  }

  const luminance = ({ r, g, b }) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  const contrast = (x, y) => {
    const a = luminance(x), b = luminance(y);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const over = (top, under) => {
    const a = top.a + under.a * (1 - top.a);
    if (!a) return { r: 0, g: 0, b: 0, a: 0 };
    const mix = (k) => (top[k] * top.a + under[k] * under.a * (1 - top.a)) / a;
    return { r: mix('r'), g: mix('g'), b: mix('b'), a };
  };

  /* The mapping. Each role is a formula over lightness L:
       bg  bright surfaces flip dark, surfaces that are already dark stay put
       fg  dark text flips light, light text stays put
       bd  borders land between the two
     Chroma is capped to what the new lightness can hold, so a yellow becomes
     olive instead of clipping into mud. */
  let P = { base: 0.21, text: 0.92, a: 0, b: 0 };
  const configure = (p) => { P = { ...P, ...p }; memo.clear(); };

  const mapL = {
    bg: (L) => Math.min(L, P.base + Math.min((1 - L) * 1.2, 0.04 + (1 - L) * 0.55)),
    fg: (L) => Math.max(L * 0.97, P.text - 0.28 * L),
    bd: (L) => P.base + 0.11 + (1 - L) * 0.35
  };
  const capC = {
    bg: (L) => Math.max(0.012, L * 0.55 - 0.055),
    fg: (L) => 0.55 * (1 - L) + 0.02,
    bd: (L) => L * 0.4
  };

  const memo = new Map();
  function convert(c, role) {
    const key = `${role}${c.r},${c.g},${c.b},${c.a}`;
    let out = memo.get(key);
    if (out) return out;
    out = convertRaw(c, role);
    if (memo.size > 20000) memo.clear();
    memo.set(key, out);
    return out;
  }

  function convertRaw(c, role) {
    if (c.a === 0) return c;
    const [L, A, B] = toLab(c);
    if (role === 'bg' && c.a < 0.3) {
      // Faint overlays: a black tint used for hover must become a white one,
      // and a white tint is already right for a dark surface.
      if (L < 0.4) return { r: 1, g: 1, b: 1, a: Math.min(1, c.a * 1.15) };
      if (L > 0.85) return c;
    }
    if (role === 'bd' && c.a < 0.5 && Math.hypot(A, B) < 0.03) {
      return { r: 1, g: 1, b: 1, a: clamp(c.a, 0.08, 0.35) };
    }
    const L2 = mapL[role](L);
    const k = Math.min(1, capC[role](L2) / Math.max(1e-4, Math.hypot(A, B)));
    const tint = role === 'fg' || (role === 'bg' && L < 0.4) ? 0 : 1;
    return fromLab(L2, A * k + P.a * tint, B * k + P.b * tint, c.a);
  }

  // Same formulas as a CSS expression, for colors only the browser can resolve
  // (variables, color-mix, light-dark). Reads the live value on every element.
  function expression(color, role) {
    const f = (n) => +n.toFixed(4);
    const L = {
      bg: `min(l, ${f(P.base)} + min((1 - l) * 1.2, 0.04 + (1 - l) * 0.55))`,
      fg: `max(l * 0.97, ${f(P.text)} - 0.28 * l)`,
      bd: `${f(P.base + 0.11)} + (1 - l) * 0.35`
    }[role];
    const cap = {
      bg: `max(0.012, (${L}) * 0.55 - 0.055)`,
      fg: `(1 - (${L})) * 0.55 + 0.02`,
      bd: `(${L}) * 0.4`
    }[role];
    const k = `min(1, (${cap}) / max(0.0001, hypot(a, b)))`;
    const tint = (n) => (role === 'fg' || !n ? '' : ` + ${f(n)}`);
    // Same faint-overlay rule as convertRaw: a black tint turns into a white one.
    const faint = 'clamp(0, (0.3 - alpha) * 999, 1) * clamp(0, (0.4 - l) * 999, 1)';
    const outL = role === 'bg' ? `max(${L}, ${faint})` : L;
    return `oklab(from ${color} calc(${outL}) calc(a * ${k}${tint(P.a)}) calc(b * ${k}${tint(P.b)}) / alpha)`;
  }

  // Smallest lightness change that makes `fg` readable on `bg`.
  function readable(fg, bg, ratio) {
    const [L, A, B] = toLab(fg);
    const lighter = luminance(bg) < 0.18;
    for (let i = 1; i <= 40; i++) {
      const L2 = lighter ? L + ((1 - L) * i) / 40 : L * (1 - i / 40);
      const k = Math.min(1, capC.fg(L2) / Math.max(1e-4, Math.hypot(A, B)));
      const c = fromLab(L2, A * k, B * k, 1);
      if (contrast(c, bg) >= ratio) return c;
    }
    return lighter ? { r: 1, g: 1, b: 1, a: 1 } : { r: 0, g: 0, b: 0, a: 1 };
  }

  return { parse, format, convert, expression, toLab, fromLab, luminance, contrast, over, readable, configure, NAMED };
})();
