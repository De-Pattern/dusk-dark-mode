# Dusk

A Chrome extension that gives every website a real dark mode. It rewrites the colors in each site's own CSS, then checks the finished page and repairs any text that is still hard to read.

![A Bootstrap page recolored by Dusk](docs/example.png)

## Install

1. Download `dusk-1.0.0.zip` from the `backups` folder and unzip it, or clone this repo and use the `extension` folder.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.

Needs Chrome 122 or newer.

## Use

Click the toolbar icon. The sky at the top is the switch for the current site.

| Control | What it does |
| --- | --- |
| Sky | Dark mode on or off for this site (`Alt+Shift+D`) |
| Method | **Recolor** rebuilds the site's colors. **Invert** flips the whole page, for apps that draw on a canvas |
| Tone | Graphite, Midnight, Ember, Moss or OLED black |
| Sliders | Background, text and image brightness |
| On for all sites | Master switch (`Alt+Shift+A`) |

Sites that are already dark are left alone. Printing stays light.

## How it works

1. **Recolor.** For each stylesheet, Dusk builds a companion with the same selectors, layers and media queries but only the color declarations, converted in OKLab: bright surfaces go dark, dark text goes light, hues stay. Variables are converted where they are used, so a site's theme and hover states keep working.
2. **Cover the rest.** Inline styles, `bgcolor`-era attributes, SVG icons, shadow DOM and CSS-in-JS get the same treatment. Dark logos on transparent backgrounds are flipped, and photos are not.
3. **Check.** Dusk reads the painted colors and fixes text below 4.5:1 contrast (3:1 for large text), plus any surface that is still bright.

| File | Job |
| --- | --- |
| `extension/src/color.js` | Color parsing and the light-to-dark formulas |
| `extension/src/css.js` | Builds companion stylesheets |
| `extension/src/content.js` | Page control, already-dark detection, readability check |
| `extension/src/pixels.js` | Decides whether an image is a dark logo or a bright texture |
| `extension/src/background.js` | Cross-origin CSS and images, shortcuts, flash guard |
| `extension/src/page-hook.js` | Notices CSS added by scripts |

## Limits

- Chrome blocks extensions on `chrome://` pages, the Chrome Web Store and its PDF viewer.
- Canvas-drawn apps such as Google Docs need the Invert method.
- Text inside images can't be recolored.

## Privacy

Dusk has no analytics and sends nothing about you anywhere. Settings stay in Chrome's local storage. It needs access to all sites because it restyles all sites. When a page uses a stylesheet or small image from another domain, Dusk re-requests that same file, without cookies, to read its colors.

## Test

```
npm install
npx playwright install chromium
npm test
```

The suite loads the extension in Chromium and measures text contrast from screenshots. The latest run is in [docs/test-results.txt](docs/test-results.txt), and the build history is in [DEVLOG.md](DEVLOG.md).
