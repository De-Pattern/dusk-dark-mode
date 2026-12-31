# Build log

## 2026-12-31: version 1.0.0

### Decisions

- **Recolor the CSS instead of inverting the page.** Inverting wrecks photos and brand colors. It stays available per site for canvas apps.
- **Companion stylesheets, adopted after the page's own.** Every color rule gets a twin in the same order, so the site's cascade picks the same winner. The page's style tags and style attributes are never edited.
- **Convert variables where they are used.** Relative color syntax (`oklab(from var(--x) ...)`) reads the live value, so theme changes and inline overrides work. This sets the Chrome 122 minimum.
- **Check the result.** Conversion can't foresee every combination, so a second pass reads the painted colors and repairs contrast.

### Bugs found and fixed while testing

| Problem | Cause | Fix |
| --- | --- | --- |
| Gradient text vanished | Chrome folds `background-clip: text` into the shorthand | Read the longhand value |
| A dark site with little content was treated as light | The area below a short page reported no color | Use the body color there, as the browser does |
| Dark mode dropped out for up to 2 seconds after some changes | `adoptedStyleSheets` is a live list, so the saved copy changed too | Copy the list before touching it |
| Dark mode was lost when a page replaced its sheet list | The assignment made no announcement | Watch the setter |
| One white frame on very fast page loads | The page painted before settings were read, and an early check released the guard too soon | Cover the whole page until settings arrive, for 3 seconds at most |
| Cards and tags blended into the page | Near-white shades were mapped too close together | Steeper curve near white |

### Tested

Bootstrap 5, Bulma, GitHub Primer with GitHub Markdown, a page of awkward cases, a page with no CSS, an already-dark page, and a 6,000-row page. Full output: [docs/test-results.txt](docs/test-results.txt).

Not tested: live websites. The build environment has no open web access, so these are local pages that use real framework CSS.
