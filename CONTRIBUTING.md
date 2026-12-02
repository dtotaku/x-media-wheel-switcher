# Contributing to X Media Wheel Switcher

Thanks for considering contributing! This repository uses a **single-source build**: both the Tampermonkey userscript (`x-media-wheel-switcher.user.js`) and the Chrome/Edge extension content script (`extension/content.js`) are generated from `src/`.

## Setup

Requires **Node.js 20+**.

```bash
npm install
```

## Project Layout

- `src/core.js` — Pure, testable wheel-stepping, gesture-latching, and edge-release algorithms.
- `src/switcher.js` — DOM integration, X carousel/lightbox adapters, and visual indicators.
- `extension/` — Manifest V3 extension wrapper (`manifest.json`, `popup.html`, `popup.js`, icons).
- `scripts/build.mjs` — Zero-dependency bundler that builds `x-media-wheel-switcher.user.js` & `extension/content.js` and syncs the version from `package.json`.
- `tests/` — Node built-in unit tests (`node --test`).

## Development Workflow

1. Edit source files in `src/` (never hand-edit `x-media-wheel-switcher.user.js` or `extension/content.js`).
2. Rebuild generated artifacts:
   ```bash
   npm run build
   ```
3. Run all verification checks before opening a PR:
   ```bash
   npm test
   npm run lint
   npm run format:check
   npm run check
   ```

## Bumping a Version

1. Update `"version"` in `package.json`.
2. Run `npm run build` so `manifest.json`, `popup.html`, userscript `@version`, and README badges update automatically.
3. Commit and push a matching `vX.Y.Z` tag — GitHub Actions verifies the tag matches `package.json`, runs tests + lint + build check, and publishes the Release.
