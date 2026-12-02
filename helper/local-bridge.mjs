// Local PC Bridge Helper support: per-user config storage on the streamer's own PC (never sent to Frills),
// safe validation for optional BYO Euler/TikTools API keys, and the self-contained local dashboard page
// served at http://127.0.0.1:8765/helper/ (and at `/` in `--bridge` mode).

import os from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DEFAULT_BRIDGE_ORIGINS = ["https://frills.valwidgets.live"];
export const DEFAULT_SITE_URL = "https://frills.valwidgets.live";

/** Default per-user path for optional saved signing keys (strictly local to this PC). */
export function defaultLocalConfigPath(env = process.env, platform = process.platform) {
  if (env.FRILLS_HELPER_CONFIG) return String(env.FRILLS_HELPER_CONFIG).trim();
  if (platform === "win32" && env.APPDATA) return join(env.APPDATA, "FrillsHelper", "config.json");
  if (platform === "darwin") return join(os.homedir(), "Library", "Application Support", "FrillsHelper", "config.json");
  return join(env.XDG_CONFIG_HOME || join(os.homedir(), ".config"), "frills-helper", "config.json");
}

/** Cleans a single optional API key (no whitespace/control chars, bounded length). */
export function cleanApiKey(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s.length > 256 || /[\u0000-\u001f\u007f\s]/.test(s)) return null;
  return s;
}

/** Reads optional local keys from disk. Never throws on missing/corrupt files. */
export function readLocalConfig(configPath) {
  const empty = { eulerApiKey: "", tikToolsApiKey: "" };
  if (!configPath || !existsSync(configPath)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));
    const eulerApiKey = cleanApiKey(parsed?.eulerApiKey) || "";
    const tikToolsApiKey = cleanApiKey(parsed?.tikToolsApiKey) || "";
    return { eulerApiKey, tikToolsApiKey };
  } catch {
    return empty;
  }
}

/** Persists optional local keys on this PC only (0600 permissions). */
export function writeLocalConfig(configPath, { eulerApiKey = "", tikToolsApiKey = "" } = {}) {
  if (!configPath) return false;
  mkdirSync(dirname(configPath), { recursive: true });
  const payload = {
    eulerApiKey: cleanApiKey(eulerApiKey) || "",
    tikToolsApiKey: cleanApiKey(tikToolsApiKey) || "",
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(configPath, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
  return true;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Self-contained local dashboard for the Frills PC Helper (`http://127.0.0.1:8765/helper/`).
 * Uses zero external fonts/scripts so it works completely offline and under a strict CSP.
 */
export function localDashboardPage({ port = 8765, version = "0.7.6", siteUrl = DEFAULT_SITE_URL, bridgeOrigins = DEFAULT_BRIDGE_ORIGINS } = {}) {
  const safeSite = esc(siteUrl.replace(/\/+$/, ""));
  const safeOrigins = esc((bridgeOrigins.length ? bridgeOrigins : [siteUrl]).join(", "));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Frills PC Helper (running on 127.0.0.1:${Number(port) || 8765})</title>
<style>
  :root {
    --paper: oklch(97% 0.012 95);
    --paper-2: oklch(94% 0.016 95);
    --ink: oklch(20% 0.012 250);
    --ink-2: oklch(40% 0.014 250);
    --rule: oklch(64% 0.022 90);
    --accent: oklch(86% 0.18 95);
    --mint: oklch(93% 0.05 150);
    --mint-deep: oklch(44% 0.10 155);
    --warn: oklch(93% 0.07 95);
    --err: oklch(50% 0.20 25);
    --err-tint: oklch(93% 0.04 18);
    --focus: oklch(48% 0.20 265);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; overflow-x: clip; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 44rem; margin: 0 auto; padding: 2rem 1.25rem 3rem; display: grid; gap: 1.25rem; }
  h1 { margin: 0; font-size: clamp(1.5rem, 3vw, 2rem); line-height: 1.2; }
  h2 { margin: 0 0 0.5rem; font-size: 1.05rem; }
  p { margin: 0; }
  .card { background: var(--paper-2); border: 1px solid var(--rule); border-radius: 16px; padding: 1.25rem; display: grid; gap: 0.75rem; min-width: 0; }
  .card--ok { background: var(--mint); border-color: var(--mint-deep); }
  .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
  .pill { display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.25rem 0.75rem; border-radius: 999px; border: 1.5px solid var(--ink); background: var(--paper); font-size: 0.8rem; font-weight: 700; white-space: nowrap; }
  .dot { width: 0.55rem; height: 0.55rem; border-radius: 999px; background: var(--mint-deep); }
  .stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.65rem; }
  @media (max-width: 30rem) { .stats { grid-template-columns: minmax(0, 1fr); } }
  .stat { background: var(--paper); border: 1px solid var(--rule); border-radius: 10px; padding: 0.65rem 0.8rem; display: grid; gap: 0.15rem; font-variant-numeric: tabular-nums; min-width: 0; }
  .stat span { font-size: 0.75rem; color: var(--ink-2); }
  .stat b { font-size: 0.95rem; overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.65rem; align-items: center; }
  .btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 1.15rem; border-radius: 999px; border: 1.5px solid var(--ink); background: var(--accent); color: var(--ink); font: inherit; font-weight: 700; font-size: 0.9rem; text-decoration: none; cursor: pointer; white-space: nowrap; transition: background-color 140ms ease, transform 120ms ease; }
  .btn--ghost { background: var(--paper); }
  @media (hover: hover) {
    .btn:hover { background: oklch(81% 0.19 95); }
    .btn--ghost:hover { background: var(--paper-2); }
    summary:hover { color: oklch(34% 0.08 250); }
  }
  .btn:active { transform: translateY(1px); }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 8px; }
  ul.facts { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.4rem; font-size: 0.9rem; color: var(--ink); }
  code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.86em; }
  details { border: 1px solid var(--rule); border-radius: 16px; background: var(--paper-2); padding: 0.75rem 1.25rem; }
  summary { cursor: pointer; font-weight: 700; min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: "▸"; flex: none; font-size: 1rem; color: var(--ink-2); transition: transform 140ms ease; }
  details[open] > summary::after { transform: rotate(90deg); }
  details[open] > .hint { margin-top: 0.5rem; }
  form { display: grid; gap: 0.85rem; margin-top: 0.75rem; }
  label { display: grid; gap: 0.3rem; font-size: 0.875rem; font-weight: 600; }
  input[type="password"] { width: 100%; min-height: 44px; padding: 0 0.75rem; border: 1px solid var(--rule); border-radius: 10px; background: var(--paper); color: var(--ink); font: inherit; }
  .hint { font-size: 0.85rem; color: var(--ink-2); }
  .msg { min-height: 1.3em; font-size: 0.875rem; font-weight: 600; }
  .msg[data-state="ok"] { color: var(--mint-deep); }
  .msg[data-state="err"] { color: var(--err); }
  .rooms { font-size: 0.875rem; color: var(--ink-2); }
</style>
</head>
<body>
<main>
  <section class="card card--ok">
    <div class="head">
      <h1>Frills PC Helper</h1>
      <span class="pill" id="pill"><span class="dot" aria-hidden="true"></span>Running on 127.0.0.1:${Number(port) || 8765}</span>
    </div>
    <p>Leave this window running while you stream. Every TikTok editor and OBS / TikTok LIVE Studio overlay link on <strong>${safeSite}</strong> automatically connects through this PC instead of the capped shared relay.</p>
    <div class="stats">
      <div class="stat"><span>Process Memory</span><b id="mem">—</b></div>
      <div class="stat"><span>Active TikTok Rooms</span><b id="rooms-count">0</b></div>
      <div class="stat"><span>Signing Mode</span><b id="signing-mode">Free community (no key)</b></div>
      <div class="stat"><span>Helper Version</span><b>v${esc(version)}</b></div>
    </div>
    <p class="rooms" id="rooms-list">No TikTok LIVE room connected yet — open an editor or your OBS link to start.</p>
    <div class="actions">
      <a class="btn" href="${safeSite}/editor/" target="_blank" rel="noopener">Open Frills Editor →</a>
      <a class="btn btn--ghost" href="${safeSite}/guides/tiktok/#pc-helper" target="_blank" rel="noopener">How this works</a>
    </div>
  </section>

  <section class="card">
    <h2>What this program does (full transparency)</h2>
    <ul class="facts">
      <li><strong>One small process on your PC:</strong> typically 40–80 MB RAM, under 1% CPU, and 0% GPU (no bundled browser).</li>
      <li><strong>Public chat only:</strong> no TikTok login, no password, no cookies, and zero chat history written to disk.</li>
      <li><strong>Locked to Frills:</strong> listens only on <code>127.0.0.1:${Number(port) || 8765}</code> and only answers <code>${safeOrigins}</code> (plus this local page). Every other website is blocked.</li>
      <li><strong>Zero link changes:</strong> keep using your normal <code>${safeSite}/overlay/…</code> links in OBS. When this helper is closed, they fall back to the shared free relay.</li>
    </ul>
  </section>

  <details>
    <summary>Optional: Use your own free Euler or TikTools signing key</summary>
    <p class="hint">Not needed for normal use — the helper works out of the box with no key. If free community signing is busy at peak hours, you can paste your own free key here. Keys are saved only on this computer and never sent to Frills.</p>
    <form id="key-form">
      <label>Euler Stream API key <span class="hint" id="euler-state">(not set)</span>
        <input type="password" id="euler-key" autocomplete="off" placeholder="Paste new key, or leave blank to keep current">
      </label>
      <label>TikTools API key <span class="hint" id="tt-state">(not set)</span>
        <input type="password" id="tt-key" autocomplete="off" placeholder="Paste new key, or leave blank to keep current">
      </label>
      <div class="actions">
        <button class="btn" type="submit" id="save-btn">Save key</button>
        <button class="btn btn--ghost" type="button" id="clear-btn">Clear saved keys</button>
      </div>
      <p class="msg" id="form-msg" role="status"></p>
    </form>
  </details>
</main>
<script>
const $ = (id) => document.getElementById(id);
async function refresh() {
  try {
    const res = await fetch("/local/status", { cache: "no-store" });
    if (!res.ok) return;
    const s = await res.json();
    $("mem").textContent = (s.memoryMB || 0) + " MB RAM · 0% GPU";
    const list = Array.isArray(s.rooms) ? s.rooms : [];
    $("rooms-count").textContent = String(list.length);
    $("rooms-list").textContent = list.length
      ? "Connected: " + list.map((r) => "@" + r.user + " (" + r.state + ")").join(", ")
      : "No TikTok LIVE room connected yet — open an editor or your OBS link to start.";
    const k = s.keys || {};
    $("euler-state").textContent = k.eulerConfigured ? "(saved on this PC)" : "(not set)";
    $("tt-state").textContent = k.tiktoolsConfigured ? "(saved on this PC)" : "(not set)";
    $("signing-mode").textContent = k.eulerConfigured && k.tiktoolsConfigured
      ? "Your Euler + TikTools keys"
      : k.eulerConfigured ? "Your Euler key"
      : k.tiktoolsConfigured ? "Your TikTools key"
      : "Free community (no key)";
  } catch {}
}
async function saveKeys(payload) {
  const msg = $("form-msg");
  $("save-btn").disabled = true;
  $("clear-btn").disabled = true;
  try {
    const res = await fetch("/local/config", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      msg.dataset.state = "err";
      msg.textContent = data.error || "Could not save key.";
    } else {
      msg.dataset.state = "ok";
      msg.textContent = payload.clear ? "Saved keys cleared." : "Saved on this PC and applied immediately.";
      $("euler-key").value = "";
      $("tt-key").value = "";
      await refresh();
    }
  } catch {
    msg.dataset.state = "err";
    msg.textContent = "Could not reach the local helper.";
  } finally {
    $("save-btn").disabled = false;
    $("clear-btn").disabled = false;
  }
}
$("key-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const payload = {};
  const ek = $("euler-key").value.trim();
  const tk = $("tt-key").value.trim();
  if (ek) payload.eulerApiKey = ek;
  if (tk) payload.tikToolsApiKey = tk;
  if (!payload.eulerApiKey && !payload.tikToolsApiKey) {
    $("form-msg").dataset.state = "err";
    $("form-msg").textContent = "Paste a key above, or press Clear saved keys.";
    return;
  }
  saveKeys(payload);
});
$("clear-btn").addEventListener("click", () => saveKeys({ clear: true }));
refresh();
setInterval(refresh, 3000);
</script>
</body>
</html>`;
}
