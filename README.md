# Frills

Free, cute, customizable overlays for live streams ([frills.valwidgets.live](https://frills.valwidgets.live)). Pick a look, tweak every detail, and paste one Browser Source link into OBS Studio, TikTok LIVE Studio, or Streamlabs.

- **Twitch chat & events** connect directly in your browser.
- **TikTok LIVE chat & events** work out of the box through the free shared relay, or directly on your own PC via the optional **Frills PC Helper** (`helper/`).
- **Privacy-first:** settings live in your overlay URL; no account is required for any free overlay.

## Requirements

- Node.js 22 or newer

## Local Development

```bash
npm install
npm run dev
```

`npm run dev` builds `dist/`, serves it locally with the production Content-Security-Policy headers, and rebuilds on save.

```bash
npm run build      # builds static files into dist/
npm test           # builds and runs unit, static, helper, and browser tests
```

## Optional PC Helper (Local TikTok LIVE Bridge)

The PC Helper (`helper/`) runs strictly on loopback (`http://127.0.0.1:8765`), reads public TikTok LIVE chat directly from your PC with zero account login, and requires no administrator privileges.

```bash
npm run tiktok:setup     # installs helper dependencies in helper/
npm run helper:bridge    # starts the local loopback bridge and opens http://127.0.0.1:8765/helper/
```

See [helper/README.md](helper/README.md) for architecture, environment variables, and license details.

## Packaging Helpers

```bash
npm run helper:build-exe     # packages Frills-Helper.exe (Windows 64-bit Node SEA)
npm run helper:build-msix    # packages Frills-Helper.msix (Microsoft Store Desktop Bridge)
npm run helper:build-source  # packages Frills-Helper-source.zip (clean open-source helper bundle)
```

## Project Layout

```text
src/pages/     Page templates with JSON front matter
src/partials/  Shared navigation, footer, icons, and mascots
src/layouts/   Page layouts (site chrome vs. bare overlay)
src/js/        Editors, overlays, chat/event connectors, and site scripts
src/css/       Site styles (tokens.css) and OBS-safe overlay styles
helper/        Optional PC Helper & TikTok LIVE relay
worker/        Cloudflare Worker API, R2 downloads, and anonymous counters
public/        Static fonts, icons, and public files copied into dist/
scripts/       Build, dev server, asset generation, and packaging scripts
test/          Unit, static, helper, and headless browser tests
```

## License

Frills is free software licensed under the GNU Affero General Public License v3 ([LICENSE](LICENSE)). Fonts under `public/fonts/` carry their respective open licenses in `public/fonts/licenses/`.
