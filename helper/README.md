# Frills PC Helper

Optional open-source local bridge for [Frills](https://frills.valwidgets.live) TikTok LIVE overlays.

It runs strictly on your own PC (`http://127.0.0.1:8765`), reads **public** TikTok LIVE chat and events without logging into TikTok, and streams them directly to OBS Studio, TikTok LIVE Studio, and your browser on the same machine.

## Run from Source

Requires Node.js 22 or newer:

```bash
npm install --ignore-scripts
node server.mjs --bridge
```

This opens the local status dashboard at `http://127.0.0.1:8765/helper/`. While it is running, every Frills editor and existing overlay link detects it automatically and switches back to the free shared relay whenever you close it.

Type `frills_demo` as the TikTok username to test overlays with realistic demo chat without going live.

## Security & Privacy Boundaries

- **Loopback only:** binds strictly to `127.0.0.1:8765` and rejects cross-origin requests except `https://frills.valwidgets.live`.
- **No login or cookies:** reads public TikTok LIVE rooms only; never asks for your TikTok password or session.
- **No chat history saved:** messages pass through memory directly to your overlay and are never written to disk.
- **No background persistence:** requires zero administrator rights and exits completely when you close the window.
- **Optional BYO API keys:** you may optionally save your own Euler Stream or TikTools key locally in `%APPDATA%\frills-helper\config.json` (never sent to Frills).

## Environment Variables

- `PORT` — override the default `8765` port (`node server.mjs --bridge --port=8766`).
- `EULER_API_KEY` — optional Euler Stream key for higher signing rate limits.
- `--no-open` (or `FRILLS_NO_OPEN=1`) — start without opening the browser dashboard automatically.

## License

Frills PC Helper is licensed under **AGPL-3.0** (`LICENSE`). It uses `tiktok-live-connector` (`2.5.0`), which is distributed under a modified AGPL-3.0 license.
