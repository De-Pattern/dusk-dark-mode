// Judges a picture from a 32 x 32 thumbnail. Used by pages and the worker.
var DuskPixels = globalThis.DuskPixels || (() => {
  function judge(bitmap) {
    const ctx = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, 32, 32);
    const d = ctx.getImageData(0, 0, 32, 32).data;
    let solid = 0, sum = 0, light = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 60) continue;
      const L = DuskColor.toLab({ r: d[i] / 255, g: d[i + 1] / 255, b: d[i + 2] / 255 })[0];
      solid++; sum += L;
      if (L > 0.72) light++;
    }
    if (!solid) return {};
    const cover = solid / 1024, mean = sum / solid;
    return { logo: cover < 0.85 && mean < 0.45 && light / solid < 0.1, bright: cover > 0.85 && mean > 0.55 };
  }

  // Workers can't draw SVG, so read its colors instead.
  function judgeSvg(text) {
    const found = (text.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b(?:fill|stroke)\s*[:=]\s*["']?[a-z]+/gi) || [])
      .map((c) => DuskColor.parse(c.replace(/^(fill|stroke)\s*[:=]\s*["']?/i, ''))).filter((c) => c && c.a);
    if (!found.length) return { logo: /<(path|text|g|polygon|rect|circle)/i.test(text) && !/<image/i.test(text) };
    return { logo: found.every((c) => DuskColor.toLab(c)[0] < 0.5) };
  }
  return { judge, judgeSvg };
})();
