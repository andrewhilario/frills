// "Check my setup": the editor's button that answers "did my overlay open in OBS or TikTok LIVE Studio?". Every overlay page is served by this Worker (run_worker_first
// in wrangler.jsonc), so it already knows when one opens. Here it also remembers, for an hour, which kind of overlay of which account opened last: a row of
// (code, kind, time), where the code is a one-way scramble of the account ("tiktok:name") with the same secret salt the counts use (STATS_SALT), never the name.
// The button asks GET /api/seen?a=tiktok:name and is told how long ago each kind opened. It can say an overlay opened, not that it is still running.
//
// Honest limits, written down: nothing is kept for a visitor who sends Do Not Track or Global Privacy Control; practice links (demo=1) are never kept; without the
// salt or the database nothing is kept and the answer says so; a rate limit keeps the answer from being used to look names up in bulk.

import { scramble } from "./stats.mjs";
import { LOADS } from "../src/js/stats-events.js";

export const SEEN = { keepMs: 24 * 3600 * 1000, askMs: 60 * 60 * 1000, perMinute: 20 };
const ACCOUNT = /^(tiktok|twitch):[a-z0-9._]{2,60}$/;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

const code = (env, account) => scramble(env.STATS_SALT, `seen|${account}`);

/** Remembers that an overlay of `kind` opened for `account` ("tiktok:name") just now. Never throws; does nothing without an account, the salt or the database. */
export async function noteOverlaySeen(env, account, kind, now = Date.now()) {
  try {
    if (!env?.DB || !env.STATS_SALT || !ACCOUNT.test(account) || !LOADS.includes(kind)) return false;
    await env.DB.prepare("INSERT INTO overlay_seen (code, kind, at) VALUES (?, ?, ?) ON CONFLICT(code, kind) DO UPDATE SET at = excluded.at")
      .bind(await code(env, account), kind, now).run();
    return true;
  } catch {
    return false; // a note must never get in the way of an overlay opening
  }
}

/** The daily clean-up: rows older than a day. */
export async function pruneSeen(env, now = Date.now()) {
  if (!env?.DB) return;
  await env.DB.prepare("DELETE FROM overlay_seen WHERE at < ?").bind(now - SEEN.keepMs).run();
}

// A soft limit per address, kept in this Worker's memory: it only has to stop looking names up in bulk, so one place at a time is enough.
const tries = new Map();
function tooMany(request, now) {
  const who = request.headers.get("cf-connecting-ip") || "unknown";
  const mine = (tries.get(who) ?? []).filter((t) => now - t < 60000);
  mine.push(now);
  tries.set(who, mine);
  if (tries.size > 5000) for (const [key, list] of tries) if (!list.some((t) => now - t < 60000)) tries.delete(key);
  return mine.length > SEEN.perMinute;
}

/** GET /api/seen?a=tiktok:name -> { enabled, seen: { chat: 95, jar: 400 } } (seconds since each kind opened, within the last hour). Only this site's own pages may ask. */
export async function handleSeen(request, env, { now = Date.now() } = {}) {
  if (request.method !== "GET") return json(405, { ok: false, error: "method" });
  const url = new URL(request.url);
  let referer = "";
  try { referer = new URL(request.headers.get("referer") ?? "").host; } catch { /* none */ }
  const site = request.headers.get("sec-fetch-site");
  if (!(site === "same-origin" || referer === url.host)) return json(403, { ok: false, error: "origin" });
  const account = String(url.searchParams.get("a") ?? "").trim().toLowerCase();
  if (!ACCOUNT.test(account)) return json(400, { ok: false, error: "account" });
  if (!env?.DB || !env.STATS_SALT) return json(200, { ok: true, enabled: false, seen: {} });
  if (tooMany(request, now)) return json(429, { ok: false, error: "slow_down" });
  try {
    const rows = (await env.DB.prepare("SELECT kind, at FROM overlay_seen WHERE code = ? AND at >= ?").bind(await code(env, account), now - SEEN.askMs).all()).results ?? [];
    const seen = {};
    for (const row of rows) if (LOADS.includes(row.kind)) seen[row.kind] = Math.max(0, Math.round((now - row.at) / 1000));
    return json(200, { ok: true, enabled: true, seen });
  } catch {
    return json(200, { ok: true, enabled: false, seen: {} });
  }
}
