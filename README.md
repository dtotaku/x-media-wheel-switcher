<div align="center">

# X Media Wheel Switcher

![Version](https://img.shields.io/badge/version-1.0.3-1d9bf0)
![License](https://img.shields.io/badge/license-MIT-green)
[![Latest Release](https://img.shields.io/github/v/release/dtotaku/x-media-wheel-switcher?label=release&color=1d9bf0)](https://github.com/dtotaku/x-media-wheel-switcher/releases/latest)

**English** | [简体中文](README.zh-CN.md)

Switch multi-image posts and photo lightboxes on **X (Twitter)** with the mouse wheel, without interfering with normal timeline scrolling.

<p>
  <img src="https://github.com/dtotaku/x-media-wheel-switcher/releases/download/v1.0.1/demo.gif" alt="X Media Wheel Switcher Demo" width="760" />
</p>

</div>

## Features

- **Pure Mouse Wheel**: Scroll directly on multi-image posts and photo lightboxes (no shortcut required).
- **No Feed Conflict**: Momentum lock keeps timeline scrolling smooth; scroll twice at the first/last photo to release back to the feed.
- **Amplitude Stepping**: Gently roll to switch 1 image, or scroll faster to glide across multiple images.

## Repository Structure

```text
x-media-wheel-switcher/
├── package.json                     # Single source of truth for version & npm scripts
├── src/
│   ├── core.js                      # Pure, testable stepping / latch / edge-gate algorithms
│   └── switcher.js                  # DOM integration, X adapters, and visual indicators
├── tests/
│   └── core.test.mjs                # Node built-in unit tests (node --test)
├── scripts/
│   └── build.mjs                    # Generates userscript + extension & syncs versions
├── x-media-wheel-switcher.user.js   # Generated Tampermonkey / Violentmonkey userscript
├── extension/                       # Chrome / Edge Extension (Manifest V3)
│   ├── manifest.json
│   ├── content.js                   # Generated from src/core.js + src/switcher.js
│   ├── popup.html
│   ├── popup.js
│   └── icons/
├── CONTRIBUTING.md
├── README.md
├── README.zh-CN.md
└── LICENSE
```

> Edit `src/core.js`, `src/switcher.js`, or `package.json`, then run `npm run build` to regenerate outputs (`npm test`, `npm run lint`, `npm run format:check`, and `npm run check` run in CI).

## Installation

### Option 1: Userscript (Tampermonkey / Violentmonkey)

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. On Chrome / Edge, enable **Developer mode** at `chrome://extensions/` (`edge://extensions/`), then open Tampermonkey **Details** and enable **Allow User Scripts**.
3. Click [Install Userscript](https://raw.githubusercontent.com/dtotaku/x-media-wheel-switcher/main/x-media-wheel-switcher.user.js) for 1-click install, then refresh `x.com` (`Ctrl + F5`).

### Option 2: Chrome / Edge Extension (Manifest V3)

1. Download the extension zip from [Releases](https://github.com/dtotaku/x-media-wheel-switcher/releases/latest) and extract it (or clone this repo and use the `extension/` folder).
2. Open `chrome://extensions/` or `edge://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.
4. Refresh `x.com` (`Ctrl + F5`). Click the extension icon anytime to adjust settings live.

## Configuration

Edit `CONFIG` in `x-media-wheel-switcher.user.js` or use the extension popup:

| Option             | Default | Description                                                  |
| ------------------ | ------- | ------------------------------------------------------------ |
| `hintStyle`        | `'rim'` | `'rim'` (blue border), `'arrows'` (arrow rings), or `'none'` |
| `edgeReleaseRolls` | `2`     | Boundary scrolls at first/last photo to scroll the feed      |
| `edgeZoneOnly`     | `false` | Trigger only on left/right 25% edges of a photo              |
| `smoothExtraDelta` | `240`   | Extra delta per image for smooth wheels / trackpads          |
| `invertDirection`  | `false` | Invert scroll direction                                      |

## License

[MIT](./LICENSE)
