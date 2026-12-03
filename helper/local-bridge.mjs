// Local PC Bridge Helper support: per-user config storage on the streamer's own PC (never sent to Frills),
// safe validation for optional BYO Euler/TikTools API keys, and the self-contained local dashboard page
// served at http://127.0.0.1:8765/helper/ (and at `/` in `--bridge` mode).

import os from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DEFAULT_BRIDGE_ORIGINS = ["https://frills.valwidgets.live"];
export const DEFAULT_SITE_URL = "https://frills.valwidgets.live";
export const DEFAULT_VERSION_URL = `${DEFAULT_SITE_URL}/helper-version.json`;
export const UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000;
export const UPDATE_CHECK_ERR_TTL_MS = 10 * 60 * 1000;

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;

/** Compares two `major.minor.patch` version strings (-1, 0, 1) or returns null when either is invalid. */
export function compareSemver(a, b) {
  const ma = SEMVER_RE.exec(String(a ?? "").trim());
  const mb = SEMVER_RE.exec(String(b ?? "").trim());
  if (!ma || !mb) return null;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** Formats seconds into a short human-readable duration (`45s`, `12m 5s`, `3h 14m`). */
export function formatUptime(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/**
 * Formats a safe, zero-PII diagnostic summary from `/local/status` for support/feedback reports.
 * Never includes TikTok handles, API keys, IP addresses, or local file paths.
 */
export function formatDiagnostics(status = {}) {
  const rooms = Array.isArray(status.rooms) ? status.rooms : [];
  let live = 0;
  let offline = 0;
  let errors = 0;
  for (const r of rooms) {
    if (r?.live || r?.state === "connected") live += 1;
    else if (r?.state === "offline") offline += 1;
    else if (r?.state === "error" || r?.state === "limited") errors += 1;
  }
  const k = status.keys || {};
  const sig = status.signing || {};
  const mode = status.mode === "local" ? "local" : "bridge";
  const version = String(status.version || "unknown").replace(/^v/, "");
  const runtime = [status.nodeVersion || "node", status.platform || "unknown", status.arch || ""].filter(Boolean).join(" ");
  const port = Number(status.port) || 8765;
  const mem = Math.max(0, Math.round(Number(status.memoryMB) || 0));
  const lastErr = String(status.lastError || "").replace(/\s+/g, " ").trim().slice(0, 160);
  return [
    "Frills PC Helper diagnostics",
    `Version: v${version} (${mode})`,
    `Runtime: ${runtime}`,
    `Listen: 127.0.0.1:${port}`,
    `Uptime: ${formatUptime(status.uptimeS)}`,
    `Memory: ${mem} MB RSS`,
    `Active rooms: ${rooms.length} (live: ${live}, offline: ${offline}, error: ${errors})`,
    `Signing keys: Euler ${k.eulerConfigured ? "set" : "none"} · TikTools ${k.tiktoolsConfigured ? "set" : "none"}`,
    `Signing today: ${Math.max(0, Math.round(Number(sig.connectsDay) || 0))} connects · busy: ${sig.busy ? "yes" : "no"}`,
    `Last error: ${lastErr || "none"}`,
  ].join("\n");
}

const safeHttpsUrl = (raw, fallback) => {
  const s = String(raw ?? "").trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : fallback;
};

/**
 * Quietly checks static `helper-version.json` on Frills for a newer helper version.
 * Never throws, never auto-downloads, and sends zero cookies or identifiers.
 */
export async function checkHelperUpdate({
  currentVersion = "0.7.8",
  versionUrl = DEFAULT_VERSION_URL,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  timeoutMs = 4000,
} = {}) {
  const checkedAt = new Date().toISOString();
  const base = {
    ok: false,
    updateAvailable: false,
    currentVersion: String(currentVersion || "").replace(/^v/, ""),
    latestVersion: null,
    downloadUrl: `${DEFAULT_SITE_URL}/downloads/Frills-Helper.exe`,
    guideUrl: `${DEFAULT_SITE_URL}/guides/tiktok/#pc-helper`,
    sizeMb: "",
    checkedAt,
  };
  if (typeof fetchImpl !== "function" || !/^https?:\/\//i.test(String(versionUrl ?? ""))) return base;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetchImpl(versionUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: ctrl.signal,
    });
    if (!res.ok) return base;
    const data = await res.json().catch(() => null);
    const latest = String(data?.version ?? "").trim().replace(/^v/, "");
    const cmp = compareSemver(base.currentVersion, latest);
    if (cmp === null) return base;
    return {
      ok: true,
      updateAvailable: cmp < 0,
      currentVersion: base.currentVersion,
      latestVersion: latest,
      downloadUrl: safeHttpsUrl(data?.downloadUrl, base.downloadUrl),
      guideUrl: safeHttpsUrl(data?.guideUrl, base.guideUrl),
      sizeMb: /^\d+(?:\.\d+)?$/.test(String(data?.sizeMb ?? "").trim()) ? String(data.sizeMb).trim() : "",
      checkedAt,
    };
  } catch {
    return base;
  } finally {
    clearTimeout(timer);
  }
}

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
export function localDashboardPage({ port = 8765, version = "0.7.8", siteUrl = DEFAULT_SITE_URL, bridgeOrigins = DEFAULT_BRIDGE_ORIGINS } = {}) {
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
    --ink-hover: oklch(34% 0.08 250);
    --rule: oklch(64% 0.022 90);
    --accent: oklch(86% 0.18 95);
    --accent-hover: oklch(81% 0.19 95);
    --accent-deep: oklch(46% 0.14 95);
    --mint: oklch(93% 0.05 150);
    --mint-deep: oklch(44% 0.10 155);
    --warn: oklch(94% 0.06 95);
    --err: oklch(46% 0.19 25);
    --err-deep: oklch(39% 0.19 25);
    --err-tint: oklch(93% 0.04 18);
    --focus: oklch(48% 0.20 265);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; overflow-x: clip; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 47rem; margin: 0 auto; padding: 2rem 1.25rem 3rem; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.25rem; }
  h1 { margin: 0; font-size: clamp(1.5rem, 3vw, 2rem); line-height: 1.2; }
  h2 { margin: 0 0 0.5rem; font-size: 1.05rem; }
  p { margin: 0; }
  .card { background: var(--paper-2); border: 1px solid var(--rule); border-radius: 16px; padding: 1.25rem; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.75rem; min-width: 0; }
  .card[hidden] { display: none; }
  .card--ok { background: var(--mint); border-color: var(--mint-deep); }
  .card--stopped { background: var(--paper-2); border-color: var(--rule); }
  .card--update { background: var(--warn); border-color: var(--accent-deep); }
  .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; min-width: 0; }
  .update__row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem 1rem; min-width: 0; }
  .update__copy { display: grid; gap: 0.2rem; min-width: 0; flex: 1 1 15rem; }
  .update__title { font-size: 0.95rem; font-weight: 800; line-height: 1.3; }
  .update__meta { font-size: 0.875rem; color: var(--ink-2); line-height: 1.45; }
  .pill { display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.25rem 0.75rem; border-radius: 999px; border: 1.5px solid var(--ink); background: var(--paper); font-size: 0.8rem; font-weight: 700; white-space: nowrap; }
  .dot { width: 0.55rem; height: 0.55rem; border-radius: 999px; background: var(--mint-deep); }
  .card--stopped .dot { background: var(--rule); }
  .stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.65rem; }
  @media (max-width: 30rem) { .stats { grid-template-columns: minmax(0, 1fr); } }
  .stat { background: var(--paper); border: 1px solid var(--rule); border-radius: 10px; padding: 0.65rem 0.8rem; display: grid; gap: 0.15rem; font-variant-numeric: tabular-nums; min-width: 0; }
  .stat span { font-size: 0.75rem; color: var(--ink-2); }
  .stat b { font-size: 0.95rem; overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.65rem; align-items: center; }
  .btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 1rem; border-radius: 999px; border: 1.5px solid var(--ink); background: var(--accent); color: var(--ink); font: inherit; font-weight: 700; font-size: 0.9rem; text-decoration: none; cursor: pointer; white-space: nowrap; transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease; }
  .btn--ghost { background: var(--paper); }
  .btn--stop { background: var(--paper); color: var(--err); border-color: var(--err); }
  .btn--stop[data-confirm="1"] { background: var(--err); color: var(--paper); border-color: var(--err); }
  @media (hover: hover) {
    .btn:not(:disabled):hover { background: var(--accent-hover); }
    .btn--ghost:not(:disabled):hover { background: var(--paper-2); }
    .btn--stop:not(:disabled):hover { background: var(--err-tint); }
    .btn--stop[data-confirm="1"]:not(:disabled):hover { background: var(--err-deep); border-color: var(--err-deep); }
    summary:hover { color: var(--ink-hover); }
  }
  .btn:not(:disabled):active { transform: translateY(1px); }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; transition: none; }
  input:focus-visible, summary:focus-visible { border-radius: 8px; }
  @media (prefers-reduced-motion: reduce) { .btn, summary::after { transition: none; } }
  ul.facts { margin: 0; padding-left: 1.2rem; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.4rem; font-size: 0.9rem; color: var(--ink); min-width: 0; }
  ul.facts li { min-width: 0; overflow-wrap: anywhere; }
  code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.86em; overflow-wrap: anywhere; }
  details { border: 1px solid var(--rule); border-radius: 16px; background: var(--paper-2); padding: 0.75rem 1.25rem; min-width: 0; }
  summary { cursor: pointer; font-weight: 700; min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: "▸"; flex: none; font-size: 1rem; color: var(--ink-2); transition: transform 140ms ease; }
  details[open] > summary::after { transform: rotate(90deg); }
  details[open] > .hint { margin-top: 0.5rem; }
  form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.85rem; margin-top: 0.75rem; }
  label { display: grid; gap: 0.3rem; font-size: 0.875rem; font-weight: 600; }
  input[type="password"] { width: 100%; min-height: 44px; padding: 0 0.75rem; border: 1px solid var(--rule); border-radius: 10px; background: var(--paper); color: var(--ink); font: inherit; }
  input[type="password"]:disabled { opacity: 0.6; cursor: not-allowed; }
  .hint { font-size: 0.85rem; color: var(--ink-2); }
  .msg { min-height: 1.3em; font-size: 0.875rem; font-weight: 600; }
  .msg:empty { min-height: 0; display: none; }
  .msg[data-state="ok"] { color: var(--mint-deep); }
  .msg[data-state="err"] { color: var(--err); }
  .rooms { font-size: 0.875rem; color: var(--ink-2); overflow-wrap: anywhere; }
  .sr-copy { position: fixed; inset: 0 auto auto 0; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
</style>
</head>
<body>
<main>
  <section class="card card--ok" id="status-card">
    <div class="head">
      <h1>Frills PC Helper</h1>
      <span class="pill" id="pill"><span class="dot" aria-hidden="true"></span>Running on 127.0.0.1:${Number(port) || 8765}</span>
    </div>
    <p id="status-copy">Running quietly in the background — you can safely close the command window and this browser tab anytime. Every TikTok editor and OBS / TikTok LIVE Studio overlay link on <strong>${safeSite}</strong> automatically connects through this PC instead of the capped shared relay.</p>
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
      <button class="btn btn--ghost" type="button" id="copy-diag-btn">Copy diagnostics</button>
      <button class="btn btn--stop" type="button" id="stop-btn">Stop PC Helper</button>
    </div>
    <p class="msg" id="diag-msg" role="status"></p>
  </section>

  <section class="card card--update" id="update-banner" hidden aria-live="polite">
    <div class="update__row">
      <div class="update__copy">
        <p class="update__title" id="update-title">Update available</p>
        <p class="update__meta" id="update-meta">A newer Frills PC Helper is ready on Frills. Nothing downloads automatically.</p>
      </div>
      <div class="actions">
        <a class="btn" id="update-link" href="${safeSite}/guides/tiktok/#pc-helper" target="_blank" rel="noopener">Get update →</a>
      </div>
    </div>
  </section>

  <section class="card">
    <h2>What this program does (full transparency)</h2>
    <ul class="facts">
      <li><strong>One small process on your PC:</strong> typically 40–80 MB RAM, under 1% CPU, and 0% GPU (no bundled browser).</li>
      <li><strong>Public chat only:</strong> no TikTok login, no password, no cookies, and zero chat history written to disk.</li>
      <li><strong>Locked to Frills:</strong> listens only on <code>127.0.0.1:${Number(port) || 8765}</code> and only answers <code>${safeOrigins}</code> (plus this local page). Every other website is blocked.</li>
      <li><strong>Zero link changes:</strong> keep using your normal <code>${safeSite}/overlay/…</code> links in OBS. Click <strong>Stop PC Helper</strong> whenever you finish streaming to shut it down completely (your links fall back to the shared free relay).</li>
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
let latestStatus = null;
let stopped = false;
let pollTimer = 0;
let stopConfirmTimer = 0;
let refreshFails = 0;
function fmtUptime(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m " + (s % 60) + "s";
  return Math.floor(m / 60) + "h " + (m % 60) + "m";
}
function buildDiagnostics(s) {
  const st = s || {};
  const rooms = Array.isArray(st.rooms) ? st.rooms : [];
  let live = 0, offline = 0, errors = 0;
  for (const r of rooms) {
    if (r && (r.live || r.state === "connected")) live += 1;
    else if (r && r.state === "offline") offline += 1;
    else if (r && (r.state === "error" || r.state === "limited")) errors += 1;
  }
  const k = st.keys || {};
  const sig = st.signing || {};
  const runtime = [st.nodeVersion || "node", st.platform || "unknown", st.arch || ""].filter(Boolean).join(" ");
  const lastErr = String(st.lastError || "").replace(/\\s+/g, " ").trim().slice(0, 160);
  return [
    "Frills PC Helper diagnostics",
    "Version: v" + String(st.version || "${esc(version)}").replace(/^v/, "") + " (" + (st.mode === "local" ? "local" : "bridge") + ")",
    "Runtime: " + runtime,
    "Listen: 127.0.0.1:" + (Number(st.port) || ${Number(port) || 8765}),
    "Uptime: " + fmtUptime(st.uptimeS),
    "Memory: " + Math.max(0, Math.round(Number(st.memoryMB) || 0)) + " MB RSS",
    "Active rooms: " + rooms.length + " (live: " + live + ", offline: " + offline + ", error: " + errors + ")",
    "Signing keys: Euler " + (k.eulerConfigured ? "set" : "none") + " · TikTools " + (k.tiktoolsConfigured ? "set" : "none"),
    "Signing today: " + Math.max(0, Math.round(Number(sig.connectsDay) || 0)) + " connects · busy: " + (sig.busy ? "yes" : "no"),
    "Last error: " + (lastErr || "none"),
  ].join("\\n");
}
async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.className = "sr-copy";
  ta.value = text;
  ta.setAttribute("readonly", "");
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("copy_failed");
}
function markStopped(reason) {
  if (stopped) return;
  stopped = true;
  clearInterval(pollTimer);
  clearTimeout(stopConfirmTimer);
  const card = $("status-card");
  card.classList.remove("card--ok");
  card.classList.add("card--stopped");
  const pill = $("pill");
  pill.textContent = "";
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.setAttribute("aria-hidden", "true");
  pill.append(dot, "Stopped");
  $("status-copy").textContent = reason || "Frills PC Helper has stopped completely. You can close this tab — double-click Frills-Helper.exe anytime to start it again.";
  $("mem").textContent = "0 MB (stopped)";
  $("rooms-count").textContent = "0";
  $("rooms-list").textContent = "Offline — your OBS and TikTok LIVE Studio links fall back to the shared free relay while the helper is stopped.";
  const stopBtn = $("stop-btn");
  delete stopBtn.dataset.confirm;
  stopBtn.textContent = "Stopped";
  stopBtn.disabled = true;
  $("copy-diag-btn").disabled = true;
  $("save-btn").disabled = true;
  $("clear-btn").disabled = true;
  $("euler-key").disabled = true;
  $("tt-key").disabled = true;
  document.title = "Frills PC Helper (stopped)";
}
async function refresh() {
  if (stopped) return;
  try {
    const res = await fetch("/local/status", { cache: "no-store" });
    if (!res.ok) throw new Error("status_http");
    const s = await res.json();
    refreshFails = 0;
    latestStatus = s;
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
  } catch {
    refreshFails += 1;
    if (refreshFails >= 2) {
      markStopped("Frills PC Helper is no longer running. Double-click Frills-Helper.exe anytime to start it again.");
    }
  }
}
async function checkUpdate() {
  try {
    const res = await fetch("/local/update-check", { cache: "no-store" });
    if (!res.ok) return;
    const u = await res.json();
    if (!u || !u.ok || !u.updateAvailable || !u.latestVersion) return;
    $("update-title").textContent = "Update available: Frills PC Helper v" + u.latestVersion;
    $("update-meta").textContent = "You are running v" + u.currentVersion + (u.sizeMb ? " · new build is " + u.sizeMb + " MB" : "") + ". Download manually whenever you are between streams.";
    if (u.guideUrl) $("update-link").href = u.guideUrl;
    $("update-banner").hidden = false;
  } catch {}
}
let diagTimer = 0;
$("copy-diag-btn").addEventListener("click", async () => {
  if (stopped) return;
  const btn = $("copy-diag-btn");
  const msg = $("diag-msg");
  btn.disabled = true;
  try {
    if (!latestStatus) await refresh();
    await copyText(buildDiagnostics(latestStatus));
    btn.textContent = "Copied!";
    msg.dataset.state = "ok";
    msg.textContent = "Copied safe diagnostics (no TikTok handles or API keys included).";
    clearTimeout(diagTimer);
    diagTimer = setTimeout(() => { btn.textContent = "Copy diagnostics"; }, 2500);
  } catch {
    msg.dataset.state = "err";
    msg.textContent = "Could not copy to clipboard — check browser clipboard permission.";
  } finally {
    if (!stopped) btn.disabled = false;
  }
});
$("stop-btn").addEventListener("click", async () => {
  if (stopped) return;
  const btn = $("stop-btn");
  const msg = $("diag-msg");
  if (btn.dataset.confirm !== "1") {
    btn.dataset.confirm = "1";
    btn.textContent = "Click again to stop";
    msg.dataset.state = "err";
    msg.textContent = "Click once more within 4 seconds to stop the background helper completely.";
    clearTimeout(stopConfirmTimer);
    stopConfirmTimer = setTimeout(() => {
      if (stopped) return;
      delete btn.dataset.confirm;
      btn.textContent = "Stop PC Helper";
      if (msg.textContent.includes("4 seconds")) {
        msg.textContent = "";
        delete msg.dataset.state;
      }
    }, 4000);
    return;
  }
  clearTimeout(stopConfirmTimer);
  delete btn.dataset.confirm;
  btn.disabled = true;
  btn.textContent = "Stopping…";
  msg.textContent = "";
  delete msg.dataset.state;
  try {
    const res = await fetch("/local/shutdown", {
      method: "POST",
      headers: { "X-Frills-Local": "1" },
    });
    if (!res.ok) throw new Error("stop_refused");
    markStopped();
    msg.dataset.state = "ok";
    msg.textContent = "Frills PC Helper stopped cleanly.";
  } catch {
    if (!stopped) {
      btn.disabled = false;
      btn.textContent = "Stop PC Helper";
      msg.dataset.state = "err";
      msg.textContent = "Could not stop the helper — it may have already stopped.";
    }
  }
});
async function saveKeys(payload) {
  if (stopped) return;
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
    if (!stopped) {
      $("save-btn").disabled = false;
      $("clear-btn").disabled = false;
    }
  }
}
$("key-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (stopped) return;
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
checkUpdate();
pollTimer = setInterval(refresh, 3000);
</script>
</body>
</html>`;
}
