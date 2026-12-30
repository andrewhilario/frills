// The Frills helper:  npm run tiktok
// A small program for your own PC. It does two things:
//   1. serves the Frills site (the editor, the matcha page, the overlay for OBS) at http://127.0.0.1:8765/, and
//   2. reads TikTok LIVE chat for an account and hands it to those pages, so TikTok chat can appear in your overlay.
// It listens only on this computer. It reads public chat only: no TikTok login, no password, nothing is sent to Frills (there is no Frills
// server in this). TikTok, and the signing service its connector uses (Euler Stream), see your internet address and which account you
// watch, as they would for any viewer. Chat is held in memory just long enough to show it; nothing is written to disk.
//
// The same program can also run as a shared RELAY:  npm run relay
// That is the free hosted version for people who don't install anything: it answers the Frills website from another address, has a
// limited number of spots and a line for them, and keeps no chat (see createHelper's `relay` option).

import http from "node:http";
import os from "node:os";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createStatic } from "../scripts/lib/static.mjs";
import { cleanTikTokUser } from "../src/js/tiktok.js";
import { BACKUPS, Hub } from "./rooms.mjs";
import { trackRegulars } from "./regulars.mjs";
import { ALERT_KINDS } from "./map.mjs";
import { DEMO_USER, DemoConnection } from "./demo.mjs";
import { TIKTOOLS_DEFAULT_URL, TikToolsConnection, parseTikToolsConfig } from "./tiktools.mjs";
import { DEFAULT_BRIDGE_ORIGINS, DEFAULT_SITE_URL, UPDATE_CHECK_ERR_TTL_MS, UPDATE_CHECK_TTL_MS, checkHelperUpdate, forgetSavedKeys, localDashboardPage } from "./local-bridge.mjs";
import { ALERT_AT, EULER_DEFAULT_CAP, EULER_DEFAULT_ROOM_CAP, Signing, capacity, deviceFacts, recommendedSlots, snapshot, statusPage } from "./status.mjs";
import { SlotAlerts, discordNotifier, termuxNotifier } from "./alerts.mjs";
import { OWNER, ownerGate } from "./owner.mjs";
import { handleProStatus } from "../worker/region.mjs";
import { handleDevPass, handleTts } from "../worker/tts.mjs";
import { validTicketSecret, verifyRelayTicket } from "../worker/relay-ticket.mjs";

export const VERSION = "0.7.9";
/** What this program can do, so a page can tell an old one ("chat" only) from one that sends alerts. */
const FEATURES = ["chat", "alerts", "info", "roles", "status", "viewers", "battle", "box"];
const PLUS_HELD_ROOMS = 5; // of the signing service's 100 new LIVE rooms a day, kept back for Frills Plus overlays
const OVERLAY_ID = /^[a-z0-9-]{1,24}$/;

/** Accepts a short, safe overlay slug (e.g. "chat", "jar", "alerts", "jar-editor"); anything else becomes "". */
export function cleanOverlayTag(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  return OVERLAY_ID.test(s) ? s : "";
}

const DIRECT_API_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.tiktok.com/",
};

/**
 * Clean single-shot direct TikTok `/api-live/user/room/` check (0 Euler calls).
 * Uses clean standard headers instead of `tiktok-live-connector`'s randomized outdated UA/region params,
 * returning `{ live, roomId, followers, viewers }` or throwing an error with `.status` on HTTP 403/429.
 */
export async function probeTikTokLiveDirect(uniqueId, { fetchImpl = globalThis.fetch?.bind(globalThis), timeoutMs = 10000 } = {}) {
  if (typeof fetchImpl !== "function") return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(
      `https://www.tiktok.com/api-live/user/room/?aid=1988&sourceType=54&uniqueId=${encodeURIComponent(uniqueId)}`,
      { method: "GET", headers: DIRECT_API_HEADERS, signal: ctrl.signal },
    );
    if (res.status === 403 || res.status === 429) {
      throw Object.assign(new Error(`TikTok /api-live/user/room/ returned HTTP ${res.status}`), { status: res.status });
    }
    if (!res.ok) throw Object.assign(new Error(`TikTok /api-live/user/room/ returned HTTP ${res.status}`), { status: res.status });
    const body = await res.json().catch(() => null);
    if (!body || typeof body !== "object") return null;
    if (body.statusCode === 19881007 || /user_not_found/i.test(String(body.message ?? ""))) {
      const err = new Error("TikTok doesn't know that name. Check the spelling.");
      err.name = "InvalidUniqueIdError";
      throw err;
    }
    const status = body?.data?.liveRoom?.status;
    const roomId = body?.data?.user?.roomId ? String(body.data.user.roomId) : "";
    const followers = Math.round(Number(body?.data?.stats?.followerCount ?? body?.data?.user?.stats?.followerCount ?? 0)) || 0;
    const viewers = Math.round(Number(body?.data?.liveRoom?.liveRoomStats?.userCount ?? 0)) || 0;
    if (status === 2 && roomId) return { live: true, roomId, followers, viewers, ...(body.data.user.id ? { userId: String(body.data.user.id) } : {}) };
    // HTTP 200 with status === 4, or HTTP 200 with no active roomId/liveRoom (account offline or has no live room)
    if (status === 4 || (!roomId && !body.statusCode)) return { live: false, roomId: "", followers, viewers: 0 };
    return { live: null, roomId, followers, viewers };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Configures `tiktok-live-connector` routes for minimal wasted traffic and single-account compliance:
 * - Always skips the dead HTML `SIGI_STATE` scrape (returns 1.4 KB JS challenge).
 * - Always keeps `IsLiveRouteConfig` Euler-free.
 * - Disables Euler's paid-only `/webcast/room_id` fallback by default (returns HTTP 403 on Free Euler plans);
 *   can be opted in via `EULER_ALLOW_ROOM_ID_FALLBACK=1` on Euler Business/Enterprise plans.
 */
export function configureConnectorRoutes(library, { allowEulerRoomIdFallback = false } = {}) {
  const skipRoomEuler = !allowEulerRoomIdFallback;
  if (library?.RoomIdRouteConfig) {
    library.RoomIdRouteConfig.skipFetchRoomInfoFromHtmlRoute = true;
    library.RoomIdRouteConfig.skipFetchRoomIdFromEulerRoute = skipRoomEuler;
  }
  if (library?.IsLiveRouteConfig) {
    library.IsLiveRouteConfig.skipFetchRoomInfoFromHtmlRoute = true;
    library.IsLiveRouteConfig.skipFetchRoomIdFromEulerRoute = true;
  }
  return { skipEulerRoomIdFallback: skipRoomEuler, skipHtmlScrape: true };
}

/**
 * Updates `tiktok-live-connector`'s global `SignConfig` and clears its cached Euler client whenever the key changes.
 */
export function syncConnectorSignKey(library, apiKey = "") {
  const cfg = library?.SignConfig;
  if (!cfg) return false;
  const next = String(apiKey ?? "").trim() || undefined;
  if (cfg.apiKey === next) return false;
  cfg.apiKey = next;
  cfg.cachedInstance = undefined;
  return true;
}

/** Makes a connection to TikTok for one account. The library is loaded only now, so everything else works (and is tested) without it. */
export async function realFactory(user, { apiKey, allowEulerRoomIdFallback = false } = {}) {
  let library;
  try {
    library = await import("tiktok-live-connector");
  } catch {
    const error = new Error("The TikTok connector isn't installed yet. Run: npm run tiktok:setup");
    error.name = "SetupError";
    throw error;
  }
  configureConnectorRoutes(library, { allowEulerRoomIdFallback });
  syncConnectorSignKey(library, apiKey);
  // processInitialData: false skips the little history TikTok sends on joining, so an overlay shows new chat only.
  const conn = new library.TikTokLiveConnection(user, { processInitialData: false, ...(apiKey ? { signApiKey: apiKey } : {}) });
  conn.checkLiveDirect = () => probeTikTokLiveDirect(conn.uniqueId);
  return conn;
}

/**
 * Reads the single compliant Euler Stream key (`EULER_API_KEY`; if legacy `EULER_API_KEYS` is present, uses ONLY the first key),
 * daily request cap (`EULER_KEY_CAP`, default 1,500), optional daily reserve (`EULER_DAILY_RESERVE`, default 0),
 * rolling 24h distinct LIVE room cap (`EULER_ROOM_CAP`, default 100; `"0"` or `"unlimited"` for Business/Enterprise),
 * distinct-room reserve for priority users and Frills Plus overlays (`EULER_ROOM_RESERVE`, default 5 on a relay that knows Plus
 * tickets (`RELAY_TICKET_SECRET`), else 0), editor-only cutoff
 * (`EULER_EDITOR_ROOM_CUTOFF`, default 10% up to 10 on capped tiers), and room-ID fallback toggle.
 */
export function parseEulerConfig(env = process.env) {
  const explicit = String(env.EULER_API_KEY ?? "").trim();
  const legacyList = String(env.EULER_API_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const key = explicit || legacyList[0] || "";
  const ignoredExtraKeys = explicit
    ? [env.EULER_API_KEY_2, env.EULER_API_KEY_3].filter((s) => String(s ?? "").trim()).length
    : Math.max(0, legacyList.length - 1);
  const cap = Math.max(1, Number(env.EULER_KEY_CAP) || EULER_DEFAULT_CAP);
  const reserve = Math.max(0, Math.min(cap - 1, Math.round(Number(env.EULER_DAILY_RESERVE) || 0)));
  const rawRoomCap = String(env.EULER_ROOM_CAP ?? "").trim().toLowerCase();
  const roomCap =
    rawRoomCap === "0" || rawRoomCap === "unlimited"
      ? 0
      : Math.max(1, Math.round(Number(rawRoomCap) || EULER_DEFAULT_ROOM_CAP));
  const rawRoomReserve = String(env.EULER_ROOM_RESERVE ?? "").trim() || (String(env.RELAY_TICKET_SECRET ?? "").trim() ? PLUS_HELD_ROOMS : 0);
  const roomReserve = roomCap > 0 ? Math.max(0, Math.min(roomCap - 1, Math.round(Number(rawRoomReserve) || 0))) : 0;
  const rawEditorCutoff = String(env.EULER_EDITOR_ROOM_CUTOFF ?? "").trim();
  // On capped tiers, block web-editor live previews from burning new daily distinct rooms by default (0..roomCap; set 0 to allow).
  const defaultEditorCutoff = roomCap > 0 ? roomCap : 0;
  const editorRoomCutoff =
    roomCap <= 0
      ? 0
      : rawEditorCutoff === ""
        ? defaultEditorCutoff
        : Math.max(0, Math.min(roomCap, Math.round(Number(rawEditorCutoff) || 0)));
  const allowEulerRoomIdFallback = env.EULER_ALLOW_ROOM_ID_FALLBACK === "1" || env.EULER_ALLOW_ROOM_ID_FALLBACK === "true";
  return { key, keys: key ? [key] : [], ignoredExtraKeys, cap, reserve, roomCap, roomReserve, editorRoomCutoff, allowEulerRoomIdFallback };
}

/** Parses comma-separated priority (owner/VIP) TikTok handles from `RELAY_PRIORITY_USERS`. */
export function parsePriorityUsers(raw = "") {
  const seen = new Set();
  for (const part of String(raw ?? "").split(",")) {
    const clean = cleanTikTokUser(part);
    if (clean) seen.add(clean);
  }
  return [...seen];
}

/** Resolves `RELAY_SLOTS` (explicit positive integer or `"auto"` derived from Euler + single-IP capacity). */
export function resolveRelaySlots({ raw, eulerCap = 0, allowEulerRoomIdFallback = false, directGapMs = 3500, fallback = 30 } = {}) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (text === "auto") {
    const rec = recommendedSlots({ eulerCap, allowEulerRoomIdFallback, directGapMs }).recommended;
    return { auto: true, slots: rec ?? 56 };
  }
  const n = Number(text);
  if (text !== "" && Number.isFinite(n) && n > 0) return { auto: false, slots: Math.max(1, Math.round(n)) };
  return { auto: false, slots: fallback };
}

let visitor = null; // { cookie, at }: one visitor cookie for the whole relay, asked for again after an hour (never sooner: a refusal is an answer)
async function visitorCookie() {
  if (visitor && Date.now() - visitor.at < 3600000) return visitor.cookie;
  const res = await fetch("https://www.tiktok.com/live", { headers: DIRECT_API_HEADERS, redirect: "manual", signal: AbortSignal.timeout(10000) });
  await res.body?.cancel();
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("ttwid="));
  if (!cookie) throw new Error(`TikTok gave no visitor cookie (HTTP ${res.status})`);
  visitor = { cookie, at: Date.now() };
  return cookie;
}

/**
 * The backup for when Euler's rooms are used up: the same connector, joining as TikTok's own LIVE page does for a visitor who is not signed in.
 * No signing service, no key, no account. Only the "where do I connect" step differs, so everything after it is the code every room runs.
 */
export async function guestFactory(user, options = {}) {
  const conn = await realFactory(user, options);
  const { RouteConfig } = await import("tiktok-live-connector");
  if (!RouteConfig.askEuler) {
    RouteConfig.askEuler = RouteConfig.fetchSignedWebSocketFromProvider;
    RouteConfig.fetchSignedWebSocketFromProvider = async (ask) => ask.webClient.guest
      ? { fetchResult: { pushServer: "wss://webcast-ws.tiktok.com/webcast/im/ws_proxy/ws_reuse_supplement/", routeParams: { ws_direct: "1" }, cursor: "0", internalExt: "", messages: [] }, fetchResultCookieHeader: await visitorCookie() }
      : RouteConfig.askEuler(ask);
  }
  conn.webClient.guest = true;
  conn.provider = "guest";
  const join = conn.connect.bind(conn);
  conn.connect = async (roomId) => {
    // A LIVE that is closed to guests lets the connection open and shuts it at once: a refusal, not a drop to try again in 3 seconds.
    const heard = new Promise((resolve, reject) => {
      conn.once("websocketData", resolve);
      conn.once("disconnected", () => reject(new Error("TikTok does not let a guest into this LIVE")));
      setTimeout(reject, 30000, new Error("TikTok let the guest in but sent nothing")).unref();
    });
    heard.catch(() => {}); // (when joining itself fails, that error is the one to report)
    const state = await join(roomId);
    await heard;
    return state;
  };
  return conn;
}

/** Makes a connection to TikTok via TikTools (@tiktool/live, MIT license). Offline checks still bypass TikTools (0 API calls). */
export async function tikToolsFactory(user, { apiKey, mode = "direct", signServerUrl = TIKTOOLS_DEFAULT_URL } = {}) {
  const conn = new TikToolsConnection(user, { apiKey, mode, signServerUrl });
  conn.checkLiveDirect = () => probeTikTokLiveDirect(conn.uniqueId);
  return conn;
}

/**
 * Builds the helper (nothing listens until listen() is called). `factory(user, { apiKey })` makes the connection to TikTok; tests pass a
 * pretend one. Anything else in `tuning` (waits, limits) goes to the Hub.
 *
 * `relay` turns it into the shared version: { origins: [the website's address], slots, maxPerIp, maxAccountsPerIp, trustProxy }. A relay
 * answers pages on those other addresses (the website), has `slots` spots and a line for them, limits how many streams (and how many
 * different accounts) one visitor address can hold open, and serves no site of its own unless a folder is given.
 */
export function createHelper({ distDir, factory = realFactory, tikToolsFactory: ttFactory = tikToolsFactory, guestFactory: makeGuest = null, apiKey = "", apiKeys = null, eulerCap = EULER_DEFAULT_CAP, eulerReserve = 0, eulerRoomCap = EULER_DEFAULT_ROOM_CAP, eulerRoomReserve = 0, eulerEditorRoomCutoff = 0, allowEulerRoomIdFallback = false, tikToolsKey = "", tikToolsMode = "direct", tikToolsUrl = TIKTOOLS_DEFAULT_URL, provider = "auto", bridgeOrigins = DEFAULT_BRIDGE_ORIGINS, siteUrl = DEFAULT_SITE_URL, versionUrl = "", updateCheckFetch = null, onShutdown = null, log = () => {}, demoPace, relay = null, ...tuning } = {}) {
  const singleKey = String(apiKey ?? "").trim().split(",")[0].trim()
    || (Array.isArray(apiKeys) ? apiKeys.map((k) => String(k ?? "").trim()).find(Boolean) ?? "" : "");
  const ttKey = String(tikToolsKey ?? "").trim();
  const ttMode = tikToolsMode === "relayed" ? "relayed" : "direct";
  const ttUrl = String(tikToolsUrl ?? TIKTOOLS_DEFAULT_URL).trim().replace(/\/+$/, "") || TIKTOOLS_DEFAULT_URL;
  const isTikToolsPrimary = () => Boolean(ttKey) && (provider === "tiktools" || (provider === "auto" && !signing.hasKeys()));
  const isTikToolsOverflow = () => Boolean(ttKey) && !isTikToolsPrimary() && provider !== "euler" && !makeGuest;
  const tikToolsStats = ttKey ? { configured: true, mode: ttMode, primary: Boolean(ttKey) && (provider === "tiktools" || (provider === "auto" && !singleKey)), overflow: Boolean(ttKey) && !(provider === "tiktools" || (provider === "auto" && !singleKey)) && provider !== "euler" && !makeGuest, connects: 0, rateLimited: 0 } : null;
  const guestStats = makeGuest && !tikToolsStats?.primary ? { connects: 0, rateLimited: 0 } : null;
  const backupStats = guestStats ?? tikToolsStats;

  const makeTikTools = (user) => ttFactory(user, { apiKey: ttKey, mode: ttMode, signServerUrl: ttUrl });
  // The one built-in account, frills_demo, never reaches TikTok: it makes up chat so the whole chain can be tested without a LIVE.
  const make = (user, options) => {
    if (user === DEMO_USER) return new DemoConnection({ pace: demoPace });
    if (isTikToolsPrimary()) return makeTikTools(user);
    return factory(user, { allowEulerRoomIdFallback, ...options });
  };
  const ticketSecret = relay ? String(relay.ticketSecret ?? "").trim() : "";
  let hub = null;
  const signing = new Signing(Date.now, {
    key: singleKey,
    cap: eulerCap,
    reserve: eulerReserve,
    roomCap: eulerRoomCap,
    roomReserve: eulerRoomReserve,
    editorRoomCutoff: eulerEditorRoomCutoff,
    onBudgetPause: ({ reason, pauseUntil }) => {
      const until = pauseUntil ? new Date(pauseUntil).toISOString().slice(11, 16) + " UTC" : "quota reset";
      log(`Euler signing budget guard paused new connects (${reason}) until ${until}${guestStats ? " — new rooms join TikTok as a guest" : isTikToolsOverflow() ? " — overflowing new rooms to TikTools" : ""}`);
    },
  });
  const shared = relay
    ? {
        queue: true,
        smartEvict: true,
        offlineEvictAfterMs: 120000,
        connectAtOnce: 3,
        directGapMs: 3500,
        directBurst: 3,
        signPerMinute: () => signing.safeSignPerMinute(),
        signBurst: 5,
        tiktokWaitMs: 30000,
        tiktokMaxMs: 180000,
        idleStopMs: 300000,
        offlineIdleStopMs: 45000,
        offlineWaitMs: 45000,
        offlineGiveUpMs: 7200000,
        editorOfflineGiveUpMs: 1800000,
        dropOnGiveUp: true,
        offlineSlowSteps: [[600000, 120000], [1800000, 300000], [3600000, 600000]],
        wakeGapMs: 60000,
        silentMs: 300000,
        silentMaxMs: 1800000,
        maxRooms: relay.slots ?? 30,
        priorityUsers: relay.priorityUsers ?? [],
      }
    : {};
  const startedAt = Date.now();
  hub = new Hub({
    factory: make,
    overflowFactory: guestStats ? (user) => makeGuest(user, { apiKey: signing.currentKey(), allowEulerRoomIdFallback }) : isTikToolsOverflow() ? makeTikTools : null, // (the key: the connector keeps one for the whole program, so a guest must not clear it)
    overflowFindsRoom: !guestStats, // a guest needs TikTok's room check, so it is no way around a pause on those
    apiKey: () => signing.currentKey(),
    canSign: (info) => signing.canSign(info),
    canSignReason: (info) => signing.blockReason(info),
    log,
    onLimited: (info) => signing.limitHit(info),
    onTikToolsLimited: () => {
      signing.note();
      if (backupStats) backupStats.rateLimited += 1;
    },
    // Without this, "the backup was never needed" and "the backup fails every time" both read as 0 connects.
    onTikToolsFailed: (reason) => {
      if (!backupStats) return;
      backupStats.failed = (backupStats.failed ?? 0) + 1;
      backupStats.lastError = (ttKey ? String(reason ?? "").replaceAll(ttKey, "<key>") : String(reason ?? "")).slice(0, 160);
    },
    onSigned: (info) => {
      if (BACKUPS.has(info?.provider)) {
        if (backupStats) backupStats.connects += 1;
        signing.use({ ...info, tiktoolsOnly: true });
      } else {
        signing.use(info);
      }
    },
    onOfflineSaved: () => signing.noteOfflineSaved(),
    onCacheHit: () => signing.noteCacheHit(),
    onBudgetBlocked: () => signing.noteBudgetBlocked(),
    ...shared,
    ...tuning,
  });
  // Optional 10-minute roomId restart cache + 24h seen-room tracker (public numeric roomIds only; zero chat ever persisted).
  const roomCachePath = relay?.roomCachePath ? String(relay.roomCachePath).trim() : "";
  if (roomCachePath) {
    try {
      if (existsSync(roomCachePath)) {
        const parsed = JSON.parse(readFileSync(roomCachePath, "utf8"));
        const roomEntries = parsed && typeof parsed === "object" && parsed.rooms && typeof parsed.rooms === "object" ? parsed.rooms : parsed;
        const count = hub.importRoomCache(roomEntries);
        const seenCount = parsed?.seenRooms ? signing.importSeenRooms(parsed.seenRooms) : 0;
        if (count > 0 || seenCount > 0) {
          log(`loaded ${count} cached live roomId${count === 1 ? "" : "s"}${seenCount > 0 ? ` and ${seenCount} 24h seen room${seenCount === 1 ? "" : "s"}` : ""} for fast restart recovery`);
        }
      }
    } catch { /* ignore unreadable or corrupt cache */ }
  }
  const flushRoomCache = () => {
    if (!roomCachePath) return;
    try {
      const data = { rooms: hub.exportRoomCache(), seenRooms: signing.exportSeenRooms() };
      writeFileSync(roomCachePath, JSON.stringify(data), { mode: 0o600 });
    } catch { /* disk cache is best-effort */ }
  };
  const cacheFlushTimer = roomCachePath ? setInterval(flushRoomCache, 60000) : null;
  cacheFlushTimer?.unref?.();
  const regulars = relay?.regularsPath ? trackRegulars(relay.regularsPath) : null;
  const countRegulars = () => {
    for (const [user, open] of hub.liveOverlays()) regulars.see(user, open);
    hub.regulars = new Set(regulars.list().filter((r) => r.vip).map((r) => r.user));
    signing.regularHold = hub.regulars.size;
    regulars.save();
  };
  if (regulars) countRegulars();
  const regularsTimer = regulars ? setInterval(countRegulars, relay.regularsEveryMs ?? 60000) : null;
  regularsTimer?.unref?.();
  // what this program costs the device, measured now and then, for the capacity guess on the status page
  const baseRss = process.memoryUsage().rss;
  let cpuFraction = 0;
  let lastCpu = { at: Date.now(), used: process.cpuUsage() };
  const sample = () => {
    const at = Date.now();
    const used = process.cpuUsage();
    const wall = (at - lastCpu.at) * 1000; // microseconds
    if (wall > 0) cpuFraction = Math.min(1, ((used.user - lastCpu.used.user) + (used.system - lastCpu.used.system)) / wall);
    lastCpu = { at, used };
  };
  const sampler = setInterval(sample, 10000);
  sampler.unref?.();
  const gate = ownerGate(relay?.ownerKey); // the owner's password, to see the names from anywhere
  const numbers = (local, owned = false) => {
    const stats = hub.stats();
    const estimate = capacity({
      freeMem: os.freemem(),
      rss: process.memoryUsage().rss,
      baseRss,
      rooms: stats.used,
      cpuFraction,
      eulerCap: signing.hasKeys() ? signing.effectiveCap() : 0,
      allowEulerRoomIdFallback,
      directGapMs: relay ? (hub.opts.directGapMs || 0) : 0,
    });
    const streams = relay ? { open: openCount(), limit: maxPerIp, turnedAway: away.total, replaced: away.replaced, lastTurnedAwayS: away.lastAt ? Math.round((Date.now() - away.lastAt) / 1000) : null } : null;
    const overlays = relay ? hub.overlayCounts() : null;
    return snapshot({ stats, startedAt, now: Date.now(), version: VERSION, features: FEATURES, signing, tiktools: tikToolsStats ? { ...tikToolsStats } : null, guest: guestStats ? { ...guestStats } : null, estimate, streams, overlays, rare: relay ? { ...hub.rare } : null, keyed: signing.hasKeys() || Boolean(ttKey), alertAt: relay?.alertAt ?? ALERT_AT, device: local ? deviceFacts(cpuFraction) : null, roster: local ? hub.roster() : null, regulars: local && regulars ? regulars.list().slice(0, 50) : null, ownerLogin: gate.enabled && !owned, actions: owned ? { restart: Boolean(relay?.restart) } : null });
  };
  const nothing = (req, res) => {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found.");
  };
  const files = distDir ? createStatic(distDir) : nothing;
  const allowedOrigins = new Set((relay?.origins ?? []).map((o) => o.replace(/\/+$/, "")));
  const allowedBridgeOrigins = new Set((Array.isArray(bridgeOrigins) ? bridgeOrigins : []).map((o) => String(o ?? "").trim().replace(/\/+$/, "")).filter(Boolean));
  const resolvedVersionUrl = String(versionUrl || `${String(siteUrl || DEFAULT_SITE_URL).replace(/\/+$/, "")}/helper-version.json`);
  let updateCache = null; // { expiresAt, data }
  let updateInFlight = null;
  const getUpdateStatus = () => {
    const now = Date.now();
    if (updateCache && now < updateCache.expiresAt) return Promise.resolve(updateCache.data);
    if (updateInFlight) return updateInFlight;
    updateInFlight = checkHelperUpdate({
      currentVersion: VERSION,
      versionUrl: resolvedVersionUrl,
      ...(typeof updateCheckFetch === "function" ? { fetchImpl: updateCheckFetch } : {}),
    })
      .then((data) => {
        updateCache = {
          data,
          expiresAt: Date.now() + (data.ok ? UPDATE_CHECK_TTL_MS : UPDATE_CHECK_ERR_TTL_MS),
        };
        return data;
      })
      .finally(() => { updateInFlight = null; });
    return updateInFlight;
  };
  let listenPort = 8765;
  // The streams each visitor address holds open (relay only), each { user, page, end() }. A streamer's chat, alerts, last gifts, goals and top likers
  // in OBS, plus the editors they have open, are many pages at once, and some internet providers put many homes behind one address, so the limit is
  // generous: it is there to stop one address from running away, not to count a streamer's own pages. How many different accounts one address can watch
  // is limited too, so that it cannot fill the spots.
  const open = new Map();
  const maxPerIp = relay?.maxPerIp ?? 60;
  const maxAccountsPerIp = relay?.maxAccountsPerIp ?? 12;
  const away = { total: 0, replaced: 0, lastAt: 0 }; // how often a page was turned away or replaced its own earlier stream, for the status page (numbers only)
  const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;
  const openCount = () => { let n = 0; for (const set of open.values()) n += set.size; return n; };
  let hosts = new Set();
  let origins = new Set();

  /** Who is asking: behind Cloudflare's tunnel the real address is in a header, otherwise it is the connection's own. */
  const visitor = (req) => {
    const forwarded = relay?.trustProxy ? String(req.headers["cf-connecting-ip"] ?? req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "";
    return forwarded || req.socket.remoteAddress || "unknown";
  };
  const text = (res, status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
    res.end(body);
  };
  const json = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(body));
  };
  let restartAt = 0; // when the owner last asked for a restart
  const proEnv = {
    DEV: true,
    DB: null,
    OPENAI_TTS_KEY: process.env.OPENAI_TTS_KEY || "",
    GOOGLE_TTS_KEY: process.env.GOOGLE_TTS_KEY || "",
    GROQ_TTS_KEY: process.env.GROQ_TTS_KEY || "",
    PRO_DEV_KEY: process.env.PRO_DEV_KEY || "",
    PRO_COUNTRIES: process.env.PRO_COUNTRIES || "",
    REQUIRE_PRO_PASS: process.env.REQUIRE_PRO_PASS || "",
    LEMON_CHECKOUT_URL: process.env.LEMON_CHECKOUT_URL || "",
    LEMON_STORE_ID: process.env.LEMON_STORE_ID || "",
    LEMON_PRODUCT_ID: process.env.LEMON_PRODUCT_ID || "",
    LEMON_WEBHOOK_SECRET: process.env.LEMON_WEBHOOK_SECRET || "",
    LEMON_TEST_MODE: process.env.LEMON_TEST_MODE || "", // (off unless asked for: a test-mode payment is for a test setup only)
  };
  let dbInit = null;
  const ensureDb = async () => {
    if (proEnv.DB || dbInit) return dbInit;
    dbInit = import("../scripts/lib/d1-sqlite.mjs")
      .then(({ localDatabase }) => {
        const metaUrl = typeof import.meta?.url === "string" ? import.meta.url : "";
        const dbPath = process.env.FEEDBACK_DB ?? (metaUrl && existsSync(fileURLToPath(new URL("../scripts/serve.mjs", metaUrl)))
          ? fileURLToPath(new URL("../.dev-feedback.sqlite", metaUrl))
          : ":memory:");
        proEnv.DB = localDatabase(dbPath);
      })
      .catch(() => {});
    return dbInit;
  };

  const server = http.createServer(async (req, res) => {
    let cors = {};
    const url = new URL(req.url, "http://localhost");
    if (relay) {
      // Only the Frills website's own pages may use a relay from a browser. Other programs (no Origin) can ask, within the limits.
      // (Any site files a relay is given to serve, in tests, are not part of that.)
      const origin = req.headers.origin;
      if (origin && (url.pathname.startsWith("/tiktok/") || url.pathname === "/health")) {
        if (!allowedOrigins.has(origin)) return text(res, 403, "Not allowed.");
        cors = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
      }
      if (req.method === "OPTIONS") return text(res, 204, "", { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "600" });
    } else {
      // Only pages from this computer (same-origin) or Frills' own website (bridge origins, on /tiktok/* only) may talk to us.
      // Host is always checked strictly so DNS rebinding cannot reach 127.0.0.1.
      if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) return text(res, 421, "Open this from the address the Frills helper printed.");
      const origin = req.headers.origin;
      const isBridgeRoute = url.pathname === "/tiktok/ping" || url.pathname === "/tiktok/stream";
      if (origin && !origins.has(origin)) {
        if (isBridgeRoute && allowedBridgeOrigins.has(origin)) {
          cors = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Private-Network": "true", Vary: "Origin" };
        } else {
          return text(res, 403, "Not allowed.");
        }
      }
      if (req.method === "OPTIONS") {
        if (!isBridgeRoute || !cors["Access-Control-Allow-Origin"]) return text(res, 403, "Not allowed.");
        return text(res, 204, "", { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "600" });
      }
    }
    // The relay's own address in a browser is a readable page; a program (or the page itself, asking again) gets the numbers as JSON.
    const accept = String(req.headers.accept ?? "");
    const wantsPage = Boolean(relay) && (url.pathname === "/" || url.pathname === "/health") && accept.includes("text/html") && !accept.includes("application/json");
    // The device's details and the names of who is connected: for someone on the device itself, or anyone who sends the owner's password.
    // Everyone else gets only the numbers.
    const onDevice = !req.headers["cf-connecting-ip"] && !req.headers["x-forwarded-for"];
    // Restarting the relay from the status page. It takes the owner's password in a header, like everything else of the owner's: a page on another site cannot send
    // that header without asking the relay's permission first, and the relay never gives it (it sends no CORS headers for this address).
    if (relay && url.pathname === "/owner/restart") {
      if (req.method !== "POST") return text(res, 405, "Use POST.", { Allow: "POST" });
      if (!gate.enabled) return json(res, 403, { ok: false, error: "no_owner_password" });
      const who = gate.check(req.headers.authorization, visitor(req));
      if (who === "locked") return json(res, 429, { ok: false, error: "locked" });
      if (who !== "ok") return json(res, 401, { ok: false, error: who === "wrong" ? "wrong_key" : "key_needed" });
      if (!relay.restart) return json(res, 409, { ok: false, error: "not_supervised" }); // nothing would start it again, so it stays up
      const now = Date.now();
      if (now - startedAt < (relay.minUptimeMs ?? 15000) || now - restartAt < (relay.restartGapMs ?? 30000)) return json(res, 429, { ok: false, error: "too_soon" });
      restartAt = now;
      log("a restart was asked for from the status page");
      res.on("finish", () => setTimeout(relay.restart, 250));
      return json(res, 200, { ok: true, restarting: true });
    }
    if (relay && url.pathname === "/owner/euler") {
      if (req.method !== "POST") return text(res, 405, "Use POST.", { Allow: "POST" });
      if (!onDevice) {
        if (!gate.enabled) return json(res, 403, { ok: false, error: "no_owner_password" });
        const who = gate.check(req.headers.authorization, visitor(req));
        if (who === "locked") return json(res, 429, { ok: false, error: "locked" });
        if (who !== "ok") return json(res, 401, { ok: false, error: who === "wrong" ? "wrong_key" : "key_needed" });
      }
      if (!signing.hasKeys()) return json(res, 409, { ok: false, error: "no_keys_configured" });
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return json(res, 400, { ok: false, error: "bad_json" }); }
      const action = body?.action;
      if (action === "refill") {
        const ok = signing.refillKey();
        if (ok) hub.clearBusy();
        return json(res, ok ? 200 : 400, { ok, action: "refill", quota: signing.quotaSummary(), pool: signing.poolSummary() });
      }
      if (action === "sync") {
        const quota = await signing.syncRemoteLimits();
        if (quota?.state === "active") hub.clearBusy();
        return json(res, quota ? 200 : 502, { ok: Boolean(quota), action: "sync", quota, pool: signing.poolSummary() });
      }
      return json(res, 400, { ok: false, error: "bad_action" });
    }
    let owner = onDevice;
    let proven = false; // the owner's password was sent and is right (being on the device is enough to see the names, not to restart it)
    if (relay && url.pathname === "/health" && !wantsPage) {
      const asked = gate.check(req.headers.authorization, visitor(req));
      if (asked === "wrong" || asked === "locked") {
        res.writeHead(asked === "wrong" ? 401 : 429, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(asked === "locked" ? { "Retry-After": "600" } : {}), ...cors });
        return res.end(JSON.stringify({ ok: false, error: asked === "wrong" ? "wrong_key" : "locked" }));
      }
      owner = owner || asked === "ok";
      proven = asked === "ok";
    }
    if (wantsPage) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'" });
      res.end(statusPage(numbers(onDevice))); // a page load can't carry the password: the page asks again with it
    } else if (url.pathname === "/tiktok/ping" || (relay && url.pathname === "/health")) {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...cors });
      const q = relay ? signing.quotaSummary() : null;
      const pingRooms = q?.rooms?.cap > 0
        ? {
            used: q.rooms.used,
            cap: q.rooms.cap,
            remaining: q.rooms.remaining,
            available: q.rooms.available,
            exhausted: q.rooms.exhausted,
            editorCutoff: q.rooms.editorCutoff,
            editorBlocked: q.rooms.editorCutoff > 0 && q.rooms.remaining <= Math.max(q.rooms.reserve, q.rooms.editorCutoff),
            resetAt: q.rooms.resetAt,
          }
        : null;
      res.end(JSON.stringify(relay && url.pathname === "/health" ? numbers(owner, proven) : relay ? { ok: true, name: "frills-relay", version: VERSION, features: FEATURES, ...(ticketSecret ? { plus: true } : {}), slots: hub.stats(), ...(pingRooms ? { rooms: pingRooms } : {}) } : { ok: true, name: "frills-helper", version: VERSION, features: FEATURES }));
    } else if (!relay && (url.pathname === "/helper" || url.pathname === "/helper/" || (!distDir && url.pathname === "/"))) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'" });
      res.end(localDashboardPage({ port: listenPort, version: VERSION, siteUrl, bridgeOrigins: [...allowedBridgeOrigins] }));
    } else if (!relay && req.method === "GET" && url.pathname === "/local/status") {
      const roster = hub.roster();
      const rooms = roster?.accounts ?? [];
      const memMB = Math.max(1, Math.round(process.memoryUsage().rss / 1e6));
      const uptimeS = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
      const lastError = rooms.find((r) => r.lastError)?.lastError || "";
      json(res, 200, {
        ok: true,
        version: VERSION,
        mode: distDir ? "local" : "bridge",
        port: listenPort,
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptimeS,
        memoryMB: memMB,
        rooms,
        keys: { eulerConfigured: signing.hasKeys(), tiktoolsConfigured: Boolean(ttKey) },
        signing: { busy: signing.recent() > 0, connectsDay: signing.usedIn(86_400_000) },
        lastError,
      });
    } else if (!relay && req.method === "GET" && url.pathname === "/local/update-check") {
      const result = await getUpdateStatus();
      json(res, 200, result);
    } else if (!relay && url.pathname === "/local/shutdown") {
      if (req.method !== "POST") return text(res, 405, "Use POST.", { Allow: "POST" });
      if (String(req.headers["x-frills-local"] ?? "") !== "1") {
        return json(res, 403, { ok: false, error: "local_header_required" });
      }
      log("stop requested from local dashboard");
      const canStop = typeof onShutdown === "function";
      if (canStop) res.on("finish", () => setTimeout(() => onShutdown(), 150));
      return json(res, 200, { ok: true, stopping: canStop });
    } else if (!relay && req.method === "GET" && url.pathname === "/api/account/me") {
      json(res, 200, { ok: true, signedIn: false });
    } else if (!relay && req.method === "GET" && url.pathname === "/api/cloud-overlays") {
      json(res, 200, { ok: true, signedIn: false, plusActive: false, eligible: false, overlays: [] });
    } else if (!relay && (url.pathname === "/api/pro/status" || url.pathname === "/api/pro/dev-pass" || url.pathname === "/api/tts")) {
      try {
        await ensureDb();
        const chunks = [];
        if (!["GET", "HEAD"].includes(req.method)) for await (const chunk of req) chunks.push(chunk);
        const request = new Request(`http://${req.headers.host || "127.0.0.1"}${req.url}`, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
        const response = await (
          url.pathname === "/api/pro/status"
            ? handleProStatus(request, proEnv)
            : url.pathname === "/api/pro/dev-pass"
              ? handleDevPass(request, proEnv)
              : handleTts(request, proEnv)
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        json(res, 500, { ok: false, error: "tts_failed" });
      }
    } else if (url.pathname === "/tiktok/stream") {
      await stream(req, res, url, cors);
    } else {
      files(req, res);
    }
  });

  async function stream(req, res, url, cors) {
    // No ticket: a free page, served as always. A ticket that is no longer good is refused, so the page asks for a new one or comes back without it.
    const ticket = relay && ticketSecret ? url.searchParams.get("ticket") ?? "" : "";
    if (ticket) {
      const checked = await verifyRelayTicket(ticket, ticketSecret);
      if (!checked.ok) {
        const error = checked.error === "expired" ? "ticket_expired" : "ticket_invalid";
        res.writeHead(401, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...cors });
        return res.end(JSON.stringify({ error, message: "This Frills Plus ticket is not valid any more." }));
      }
    }
    const user = cleanTikTokUser(url.searchParams.get("user"));
    if (!user) return text(res, 400, "That is not a TikTok name.", cors);
    const who = relay ? visitor(req) : "";
    const asked = url.searchParams.get("page") ?? "";
    const page = PAGE_ID.test(asked) ? asked : "";
    const held = relay ? (open.get(who) ?? new Set()) : null;
    if (held) {
      // A page that opens a new stream after its connection dropped says which page it is (`page`). The stream it left behind may still look open
      // here for as long as the network takes to give up on it (a connection that dies without a word is not noticed for many minutes), so that
      // one is replaced at once instead of counting against the limit.
      if (page) {
        for (const earlier of [...held]) {
          if (earlier.page !== page) continue;
          away.replaced += 1;
          log(`@${earlier.user}: a page came back; its earlier stream was replaced`);
          earlier.end();
        }
      }
      const accounts = new Set([...held].map((s) => s.user));
      const full = held.size >= maxPerIp ? "pages" : !accounts.has(user) && accounts.size >= maxAccountsPerIp ? "accounts" : "";
      if (full) {
        away.total += 1;
        away.lastAt = Date.now();
        log(full === "pages" ? `@${user}: a page was turned away (${held.size} pages are already open from its address)` : `@${user}: a page was turned away (pages for ${accounts.size} different accounts are already open from its address)`);
        // The page reads this (it is allowed to), so it can tell the person what is wrong instead of a vague "busy".
        // It says why in plain words (`message`), which the page shows as it is, so the wording can change here without changing the website.
        const why = full === "pages"
          ? { error: "too_many_pages", open: held.size, limit: maxPerIp, message: `Too many Frills pages are open from your internet address (this relay allows ${maxPerIp}), so this one is waiting its turn. Close Frills tabs you are not using, or wait: pages left behind by a dropped connection clear by themselves. Trying again…` }
          : { error: "too_many_accounts", open: accounts.size, limit: maxAccountsPerIp, message: `This relay is already watching ${maxAccountsPerIp} different TikTok accounts from your internet address, so this one is waiting its turn. Trying again…` };
        res.writeHead(429, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "30", "X-Content-Type-Options": "nosniff", ...cors });
        return res.end(JSON.stringify(why));
      }
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      ...cors,
    });
    res.on("error", () => {}); // a page that has gone away mid-write is not worth stopping for
    res.write("retry: 3000\n\n");
    const events = new Set((url.searchParams.get("events") ?? "").split(",").filter((kind) => ALERT_KINDS.includes(kind)));
    const overlay = cleanOverlayTag(url.searchParams.get("overlay"));
    let closeStream = () => {};
    const client = {
      events,
      overlay,
      plus: Boolean(ticket), // (checked above)
      send: (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
      close: () => closeStream(),
    };
    const room = hub.subscribe(user, client);
    if (!room) {
      res.end(); // too many accounts at once: the page has been told why
      return;
    }
    const kinds = events.size ? [...events].join("+") : "chat"; // which kind of page it is: chat, or the alerts it asked for
    const label = overlay ? (events.size && overlay !== kinds ? `${overlay} · ${kinds}` : overlay) : kinds;
    let beat = 0;
    let released = false;
    const release = () => {
      if (released) return; // a stream can be let go twice (replaced, then closed): once is enough
      released = true;
      clearInterval(beat);
      if (held) {
        held.delete(record);
        if (!held.size && open.get(who) === held) open.delete(who);
      }
      room.remove(client);
      if (relay) log(`@${user}: a page left (${label}), ${room.activeClientCount()} open`);
    };
    const record = { user, page, end() { release(); res.end(); } };
    closeStream = () => record.end();
    if (held) {
      if (!open.has(who)) open.set(who, held);
      held.add(record);
    }
    if (relay) log(`@${user}: a page connected (${label}), ${room.activeClientCount()} open`);
    beat = setInterval(() => res.write("event: beat\ndata: {}\n\n"), tuning.beatMs ?? 15000); // so a page can tell a quiet chat from a dead connection (an event, because a page cannot see a comment)
    res.on("close", release);
  }

  return {
    server,
    hub,
    signing,
    flushRoomCache,
    /** Starts listening, on this computer only unless a relay is told to bind elsewhere. Resolves with the port. */
    listen(port = 8765, bind = "127.0.0.1") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, bind, () => {
          const actual = server.address().port;
          listenPort = actual;
          hosts = new Set([`127.0.0.1:${actual}`, `localhost:${actual}`]);
          origins = new Set([`http://127.0.0.1:${actual}`, `http://localhost:${actual}`]);
          resolve(actual);
        });
      });
    },
    close() {
      clearInterval(cacheFlushTimer);
      clearInterval(regularsTimer);
      flushRoomCache();
      hub.closeAll();
      try { proEnv.DB?.raw?.close?.(); } catch { /* ignore */ }
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/** One plain line for the start-up message: is the owner password on, and if not, why. Never prints the password itself. */
function ownerState(key) {
  if (key === undefined || key === "") return "not set (RELAY_OWNER_KEY); the names show only on this phone";
  if (key.length < OWNER.minKey) return `NOT USED: it has ${key.length} characters and needs at least ${OWNER.minKey}`;
  return "on";
}

// ── Running it ────────────────────────────────────────────────────────────────────────────────────────────────────────────
function openInBrowser(url) {
  const [command, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true }).unref();
  } catch { /* the address is printed anyway */ }
}

const stamp = () => new Date().toLocaleTimeString("en-GB");
const say = (line) => console.log(`[${stamp()}] ${line}`);

/** The shared relay: settings come from the environment so a phone or a server can be set up once and left alone. */
async function mainRelay() {
  const numberOr = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
  const origins = (process.env.RELAY_ORIGINS ?? "https://frills.valwidgets.live").split(",").map((o) => o.trim()).filter(Boolean);
  const euler = parseEulerConfig(process.env);
  const tiktools = parseTikToolsConfig(process.env);
  const slotConfig = resolveRelaySlots({
    raw: process.env.RELAY_SLOTS,
    eulerCap: tiktools.apiKey && (tiktools.provider === "tiktools" || !euler.key) ? 10000 : (euler.key ? euler.cap : 0),
    allowEulerRoomIdFallback: euler.allowEulerRoomIdFallback,
    directGapMs: 3500,
    fallback: 30,
  });
  const alertAt = Number.isFinite(Number(process.env.RELAY_ALERT_SPOTS)) && process.env.RELAY_ALERT_SPOTS !== undefined && process.env.RELAY_ALERT_SPOTS !== "" ? Math.max(0, Number(process.env.RELAY_ALERT_SPOTS)) : 10;
  const ownerKey = process.env.RELAY_OWNER_KEY;
  const ticketSecret = (process.env.RELAY_TICKET_SECRET ?? "").trim();
  if (ticketSecret && !validTicketSecret(ticketSecret)) {
    console.error("RELAY_TICKET_SECRET must be at least 16 characters.");
    process.exit(1);
  }
  const priorityUsers = parsePriorityUsers(process.env.RELAY_PRIORITY_USERS);
  const roomCachePath = process.env.RELAY_ROOM_CACHE === "0" ? "" : (process.env.RELAY_ROOM_CACHE || join(os.tmpdir(), "frills-relay-rooms.json"));
  // Something starts the relay again when it stops: the keeper that `npm run relay` runs (it sets RELAY_SUPERVISED), or systemd (it sets INVOCATION_ID).
  const supervised = Boolean(process.env.RELAY_SUPERVISED || process.env.INVOCATION_ID);
  const relay = { origins, slots: slotConfig.slots, alertAt, ownerKey, ticketSecret, priorityUsers, roomCachePath, regularsPath: join(os.homedir(), ".frills-relay-regulars.json"), maxPerIp: numberOr(process.env.RELAY_PER_IP, 60), maxAccountsPerIp: numberOr(process.env.RELAY_ACCOUNTS_PER_IP, 12), trustProxy: process.env.RELAY_TRUST_PROXY !== "0" };
  const port = numberOr(process.argv.find((a) => a.startsWith("--port="))?.slice(7) ?? process.env.PORT, 8765);
  const bind = process.env.RELAY_BIND ?? "127.0.0.1"; // behind a tunnel nothing else may reach it
  const helper = createHelper({ relay, apiKey: euler.key, eulerCap: euler.cap, eulerReserve: euler.reserve, eulerRoomCap: euler.roomCap, eulerRoomReserve: euler.roomReserve, eulerEditorRoomCutoff: euler.editorRoomCutoff, allowEulerRoomIdFallback: euler.allowEulerRoomIdFallback, tikToolsKey: tiktools.apiKey, tikToolsMode: tiktools.mode, tikToolsUrl: tiktools.signServerUrl, provider: tiktools.provider, guestFactory: tiktools.provider === "euler" ? null : guestFactory, log: say });
  const syncAutoSlots = () => {
    if (!slotConfig.auto) return;
    const rec = recommendedSlots({
      eulerCap: helper.signing.hasKeys() ? helper.signing.effectiveCap() : 0,
      allowEulerRoomIdFallback: euler.allowEulerRoomIdFallback,
      directGapMs: helper.hub.opts.directGapMs || 3500,
    }).recommended;
    if (rec && helper.hub.setMaxRooms(rec)) say(`auto-adjusted RELAY_SLOTS to ${rec} based on Euler quota (${helper.signing.effectiveCap()}/day)`);
  };
  if (helper.signing.hasKeys()) {
    // Sync live Euler quota before opening the server so budget guards & auto spots reflect real remaining requests immediately.
    await Promise.race([
      helper.signing.syncRemoteLimits(),
      new Promise((resolve) => setTimeout(resolve, 4000).unref?.()),
    ]).catch(() => {});
    syncAutoSlots();
  }
  try {
    await helper.listen(port, bind);
  } catch (error) {
    console.error(error.code === "EADDRINUSE" ? `Port ${port} is already in use. Is the relay already running?` : `Couldn't start: ${error.message}`);
    process.exit(1);
  }
  import("tiktok-live-connector").catch(() => {}); // warm it up now: the first account to connect should not wait for the library to load
  const recSlots = recommendedSlots({ eulerCap: helper.signing.hasKeys() ? helper.signing.effectiveCap() : 0, allowEulerRoomIdFallback: euler.allowEulerRoomIdFallback, directGapMs: 3500 }).recommended;
  const liveSlots = helper.hub.stats().max;
  const slotsNote = slotConfig.auto
    ? `${liveSlots} (auto from Euler ${helper.signing.effectiveCap()}/day & single-IP limit)`
    : `${liveSlots}${recSlots && liveSlots > recSlots * 1.25 ? ` (recommended: ~${recSlots} for ${helper.signing.effectiveCap()}/day Euler — set RELAY_SLOTS=auto to match automatically)` : ""}`;
  const roomCapDesc = euler.roomCap > 0
    ? `${euler.roomCap} distinct rooms/24h${euler.roomReserve ? ` (${euler.roomReserve} reserved)` : ""}${euler.editorRoomCutoff >= euler.roomCap ? " · editor live preview blocked" : euler.editorRoomCutoff ? ` · editor cutoff last ${euler.editorRoomCutoff}` : ""}`
    : "unlimited distinct rooms";
  const eulerDesc = euler.key
    ? `single compliant key configured (${helper.signing.effectiveCap()}/day cap · ${roomCapDesc} · ${helper.signing.safeSignPerMinute()}/min burst cap${euler.reserve ? ` · ${euler.reserve} req reserved` : ""} · Euler roomId fallback ${euler.allowEulerRoomIdFallback ? "ON" : "OFF (leak shield)"}${euler.ignoredExtraKeys ? ` · NOTE: ${euler.ignoredExtraKeys} extra key(s) in env ignored` : ""})`
    : "NOT set: the limits are shared with everyone, and TikTok will often be busy at night";
  const ttPrimary = Boolean(tiktools.apiKey) && (tiktools.provider === "tiktools" || (tiktools.provider === "auto" && !euler.key));
  const ttDesc = tiktools.apiKey
    ? `active (${tiktools.mode} mode · ${ttPrimary ? "primary provider — bypasses Euler 100-room cap" : "configured but not used"})`
    : "not set";
  const discordHook = discordNotifier({ webhookUrl: process.env.RELAY_ALERT_WEBHOOK, log: say });
  console.log(`\nFrills relay ${VERSION} is running on ${bind}:${port}.\n  Spots: ${slotsNote}. Allowed website addresses: ${origins.join(", ")}.\n  Status page: http://${bind}:${port}/health (open it in a browser)\n  Warns you when ${alertAt} spots or fewer are left${process.env.RELAY_ALERTS === "0" ? " (alerts are off)" : ""}${discordHook ? " + Discord webhook" : ""}.\n  Priority accounts (RELAY_PRIORITY_USERS): ${priorityUsers.length ? priorityUsers.map((u) => "@" + u).join(", ") : "none (set RELAY_PRIORITY_USERS=yourhandle so you never wait in line)"}.\n  Smart slot eviction & restart roomId cache: on (${roomCachePath ? "disk cache enabled" : "disk cache off"}).\n  Owner password (to see who is connected from your PC): ${ownerState(ownerKey)}.\n  Frills Plus tickets (RELAY_TICKET_SECRET): ${ticketSecret ? `on (Plus overlays skip the line, ${euler.roomReserve} daily rooms held for them)` : "off (every overlay is treated the same)"}.\n  TikTools (TIKTOOLS_API_KEY): ${ttDesc}.\n  Signing service (EULER_API_KEY): ${eulerDesc}.\n  When its rooms are used up: ${tiktools.provider === "euler" ? "new LIVEs wait (TIKTOK_PROVIDER=euler)" : ttPrimary ? "not used" : "new LIVEs join TikTok as a guest (TIKTOK_PROVIDER=euler turns that off)"}.\n  Pages one internet address may keep open: ${relay.maxPerIp} (RELAY_PER_IP), for at most ${relay.maxAccountsPerIp} different accounts (RELAY_ACCOUNTS_PER_IP).\n`);
  console.log(`  Restart from the status page: ${ownerKey && ownerKey.length >= OWNER.minKey ? (supervised ? "on" : "off (start the relay with npm run relay, or under systemd, so that something starts it again)") : "off (it needs the owner password)"}`);
  if (process.env.RELAY_ALERTS !== "0") {
    const phoneNotify = termuxNotifier({ log: say });
    const notify = (title, content) => { phoneNotify(title, content); discordHook?.(title, content); };
    const alerts = new SlotAlerts({ stats: () => helper.hub.stats(), signing: helper.signing, alertAt, notify, log: say });
    alerts.start();
  }
  setInterval(() => {
    const s = helper.hub.stats();
    say(`spots ${s.used}/${s.max}, ${s.waiting} waiting`);
  }, 5 * 60000).unref();
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log("Stopping…");
    await helper.close();
    process.exit(0);
  };
  if (supervised) relay.restart = stop; // asked for from the owner's status page: it stops and is started again. Without a keeper it would just stay stopped.
  if (helper.signing.hasKeys()) {
    setInterval(() => {
      if (helper.signing.hasKeys()) helper.signing.syncRemoteLimits().then(syncAutoSlots).catch(() => {});
    }, 5 * 60000).unref();
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/** Checks if an existing Frills PC Helper is already answering on `port`. */
async function probeExistingHelper(port) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/tiktok/ping`, { signal: ctrl.signal });
      if (!r.ok) return null;
      const body = await r.json();
      if (!body?.ok || body?.name !== "frills-helper") return null;
      return { ok: true, version: String(body.version ?? "") };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/** Builds argv for the detached console-less background worker in both Node SEA and plain Node. */
export function buildWorkerArgs({ sea = false, argv = process.argv } = {}) {
  const raw = sea ? argv.slice(1) : argv.slice(2);
  const forwarded = raw.filter((arg, idx) => {
    if (sea && idx === 0 && !String(arg).startsWith("-")) return false;
    return !["--background", "--background-worker", "--foreground", "--no-wait", "--no-open"].includes(arg);
  });
  const prefix = sea ? [] : [argv[1]].filter(Boolean);
  return [...prefix, ...forwarded, "--background-worker", "--no-open"];
}

/** Keeps a double-clicked standalone console window readable before closing. */
function waitBeforeExit(code, { pauseMs = 0, prompt = "\nPress Enter to close this window…" } = {}) {
  if (pauseMs > 0) {
    setTimeout(() => process.exit(code), pauseMs);
    return;
  }
  if (!process.stdin.isTTY) {
    process.exit(code);
    return;
  }
  console.log(prompt);
  process.stdin.resume();
  process.stdin.once("data", () => process.exit(code));
}

/**
 * Friendly safe-to-close CMD launcher for standalone PC Helper mode:
 * spawns a detached console-less worker, waits until 127.0.0.1:<port> answers, opens /helper/,
 * and tells the user they can safely close BOTH the CMD window and the browser tab.
 */
async function launchDetachedBridge({ wanted, shouldOpen, noWait, sea }) {
  const base = `http://127.0.0.1:${wanted}`;
  const dash = `${base}/helper/`;
  const finish = (code, prompt) => {
    if (noWait || !process.stdin.isTTY) process.exit(code);
    waitBeforeExit(code, { prompt });
  };

  const existing = await probeExistingHelper(wanted);
  if (existing) {
    if (process.stdout.isTTY) {
      process.stdout.write(`\x1b]0;Frills PC Helper v${existing.version || VERSION} (already running in background — safe to close)\x07`);
    }
    console.log(`
Frills PC Helper${existing.version ? ` v${existing.version}` : ""} is already running in the background on ${base}.

  Local dashboard & Stop button:         ${dash}
  Open Frills normally in your browser:  ${DEFAULT_SITE_URL}/editor/

You can safely close this command window AND the browser tab — it keeps running.
To stop Frills PC Helper completely, click "Stop PC Helper" on the dashboard page.
`);
    if (shouldOpen) openInBrowser(dash);
    finish(0, "\nYou can safely close (X) this window or press Enter…");
    return;
  }

  console.log(`\nStarting Frills PC Helper v${VERSION} in the background…`);
  let spawnErr = null;
  let childExited = false;
  let childCode = null;
  let child;
  try {
    child = spawn(process.execPath, buildWorkerArgs({ sea }), {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
      env: { ...process.env, FRILLS_NO_OPEN: "1" },
    });
    child.once("error", (err) => { spawnErr = err; });
    child.once("exit", (code) => { childExited = true; childCode = code; });
    child.unref();
  } catch (err) {
    spawnErr = err;
  }

  const deadline = Date.now() + 10000;
  let ready = null;
  while (!spawnErr && !childExited && Date.now() < deadline) {
    ready = await probeExistingHelper(wanted);
    if (ready) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!ready && !spawnErr) ready = await probeExistingHelper(wanted);

  if (ready) {
    if (process.stdout.isTTY) {
      process.stdout.write(`\x1b]0;Frills PC Helper v${VERSION} (running in background — safe to close)\x07`);
    }
    console.log(`
Frills PC Helper v${VERSION} is now running in the background on ${base}.

  Local dashboard & Stop button:         ${dash}
  Open Frills normally in your browser:  ${DEFAULT_SITE_URL}/editor/

Every TikTok editor and OBS / TikTok LIVE Studio overlay link on ${DEFAULT_SITE_URL}
now connects straight through this PC (unlimited daily LIVE rooms).

SAFE TO CLOSE:
  • You can safely close this command window (click X or press Enter).
  • You can also close the browser tab at ${dash}.
  • Frills PC Helper stays running quietly in the background while you stream.

HOW TO STOP IT LATER:
  • Open ${dash} (or double-click Frills-Helper.exe again)
    and click "Stop PC Helper".

Reads public TikTok chat only — no login, no password, no cookies, nothing sent to Frills.
`);
    if (shouldOpen) openInBrowser(dash);
    finish(0, "\nYou can safely close (X) this window or press Enter — the helper keeps running in the background…");
    return;
  }

  console.error(`\nCould not start Frills PC Helper on 127.0.0.1:${wanted}.`);
  if (spawnErr) {
    console.error(`Error: ${spawnErr.message}`);
  } else if (childExited) {
    console.error(`Background process exited early (code ${childCode ?? "unknown"}). Port ${wanted} may already be used by another program.`);
    console.error(`Close that program, or run on a different port with --port=8766.`);
  } else {
    console.error(`Timed out waiting for ${base}. Port ${wanted} may be used by another program or blocked by a firewall.`);
    console.error(`Try running on a different port with --port=8766.`);
  }
  finish(1, "\nPress Enter to close this window…");
}

export async function startBridge(opts = {}) {
  return main({ ...opts, bridge: true });
}

async function main({ bridge: forceBridge = false, sea = false } = {}) {
  const bridge = forceBridge || process.argv.includes("--bridge") || process.env.FRILLS_BRIDGE === "1";
  const isBackgroundWorker = process.argv.includes("--background-worker");
  const isForeground = process.argv.includes("--foreground");
  const shouldOpen = !process.argv.includes("--no-open") && !process.env.FRILLS_NO_OPEN;
  const noWait = process.argv.includes("--no-wait") || process.env.FRILLS_NO_WAIT === "1";
  const portArg = process.argv.find((a) => a.startsWith("--port="));
  const wanted = Number(portArg?.slice(7) ?? process.env.PORT ?? 8765);

  if (bridge && !isBackgroundWorker && !isForeground && (sea || process.argv.includes("--background"))) {
    return launchDetachedBridge({ wanted, shouldOpen, noWait, sea });
  }

  if (isBackgroundWorker) {
    process.stdout?.on?.("error", () => {});
    process.stderr?.on?.("error", () => {});
  }

  const metaUrl = typeof import.meta?.url === "string" ? import.meta.url : "";
  const distDir = bridge ? "" : (metaUrl ? fileURLToPath(new URL("../dist", metaUrl)) : "");
  if (!bridge && (!distDir || !existsSync(join(distDir, "index.html")))) {
    console.error("The site hasn't been built yet. Run: npm run tiktok   (or run with --bridge for local bridge mode)");
    process.exit(1);
  }
  forgetSavedKeys();
  // The helper app never signs with a streamer's own key (the signing service's terms do not allow that), so it does not read one from this PC either.
  const keyEnv = bridge ? {} : process.env;
  const euler = parseEulerConfig(keyEnv);
  const tiktools = parseTikToolsConfig(keyEnv);
  const bridgeOrigins = (process.env.FRILLS_BRIDGE_ORIGINS ?? DEFAULT_BRIDGE_ORIGINS.join(",")).split(",").map((o) => o.trim()).filter(Boolean);
  let helper = null;
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    if (!isBackgroundWorker) console.log("\nStopping Frills PC Helper…");
    if (helper) await helper.close();
    process.exit(0);
  };
  helper = createHelper({ distDir, apiKey: euler.key, eulerCap: euler.cap, eulerReserve: euler.reserve, eulerRoomCap: euler.roomCap, eulerRoomReserve: euler.roomReserve, allowEulerRoomIdFallback: euler.allowEulerRoomIdFallback, tikToolsKey: tiktools.apiKey, tikToolsMode: tiktools.mode, tikToolsUrl: tiktools.signServerUrl, provider: tiktools.provider, bridgeOrigins, onShutdown: stop, log: isBackgroundWorker ? () => {} : say });
  let port;
  try {
    port = await helper.listen(wanted);
  } catch (error) {
    if (isBackgroundWorker) process.exit(1);
    if (error.code === "EADDRINUSE") {
      if (bridge && await probeExistingHelper(wanted)) {
        const dash = `http://127.0.0.1:${wanted}/helper/`;
        console.log(`\nFrills PC Helper is already running on 127.0.0.1:${wanted}.`);
        console.log(`Opened your local dashboard: ${dash}\n`);
        if (shouldOpen) openInBrowser(dash);
        return sea && !noWait ? waitBeforeExit(0, { pauseMs: 2500 }) : process.exit(0);
      }
      console.error(`Port ${wanted} is already in use by another program.\nClose that program, or run on a different port with --port=8766.`);
    } else {
      console.error(`Couldn't start: ${error.message}`);
    }
    return sea && !noWait ? waitBeforeExit(1) : process.exit(1);
  }
  import("tiktok-live-connector").catch(() => {}); // warm up connector so first LIVE connects immediately
  if (!isBackgroundWorker) {
    if (bridge && process.stdout.isTTY) {
      process.stdout.write("\x1b]0;Frills PC Helper (foreground mode — press Ctrl+C to stop)\x07");
    }
    const base = `http://127.0.0.1:${port}`;
    console.log(bridge ? `
Frills PC Helper ${VERSION} is running on ${base}.

  Local dashboard:                       ${base}/helper/
  Open Frills normally in your browser:  ${DEFAULT_SITE_URL}/editor/

Every TikTok editor and OBS / TikTok LIVE Studio overlay link on ${DEFAULT_SITE_URL}
now connects straight through this PC (unlimited daily LIVE rooms).

You can minimize this window while you stream.
Close this window (or press Ctrl+C, or click "Stop PC Helper" on the dashboard) to stop it.
Reads public TikTok chat only — no login, no password, no cookies, nothing sent to Frills.
` : `
Frills helper ${VERSION} is running.

  Editor (pick a look, connect TikTok):  ${base}/editor/
  Matcha styles:                         ${base}/matcha/
  Local helper dashboard:                ${base}/helper/

Leave this window open while you stream. Press Ctrl+C to stop.
It reads public TikTok chat only, with no TikTok login. TikTok and its signing service (Euler Stream)
can see your internet address and which account you watch, like any viewer. Nothing goes to Frills.
`);
    if (shouldOpen) openInBrowser(bridge ? `${base}/helper/` : `${base}/editor/`);
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return helper;
}

if (typeof import.meta?.url === "string" && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (process.argv.includes("--relay") || process.env.FRILLS_RELAY ? mainRelay : main)();
}
