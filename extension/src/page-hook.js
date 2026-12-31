// Runs in the page's own JS world. CSS-in-JS libraries add rules through the
// CSSOM, which no MutationObserver can see, so this announces those calls.
// It only fires an empty event; it never changes what the page asked for.
(() => {
  if (window.__duskHook) return;
  Object.defineProperty(window, '__duskHook', { value: true });
  let queued = false;
  const ping = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      document.dispatchEvent(new Event('dusk:css'));
    });
  };
  const wrap = (proto, name) => {
    const original = proto && proto[name];
    if (typeof original !== 'function') return;
    proto[name] = new Proxy(original, {
      apply(target, self, args) {
        const result = Reflect.apply(target, self, args);
        if (name === 'replace') Promise.resolve(result).then(ping, () => {});
        ping();
        return result;
      }
    });
  };
  ['insertRule', 'deleteRule', 'replace', 'replaceSync'].forEach((n) => wrap(CSSStyleSheet.prototype, n));
  wrap(CSSGroupingRule.prototype, 'insertRule');
  wrap(Element.prototype, 'attachShadow');
  // `document.adoptedStyleSheets = [...]` replaces the whole list, ours included.
  for (const proto of [Document.prototype, ShadowRoot.prototype]) {
    const d = Object.getOwnPropertyDescriptor(proto, 'adoptedStyleSheets');
    if (!d || !d.set || !d.configurable) continue;
    Object.defineProperty(proto, 'adoptedStyleSheets', { ...d, set(v) { d.set.call(this, v); ping(); } });
  }
})();
