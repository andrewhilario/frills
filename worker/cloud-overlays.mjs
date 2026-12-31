// Frills Plus Live-Updating Cloud Overlays (/o/<id> + /api/cloud-overlays + /api/o/<id>):
//   - Signed-in Frills Plus accounts can save named overlay presets in D1 (up to 50 per account) and get a permanent URL (/o/<id>).
//   - Updating a preset in any Frills editor increments `version`; OBS / TikTok LIVE Studio tabs hosting /o/<id> poll /api/o/<id>?v=<n>
//     and apply changes live automatically with zero URL re-pasting.
//   - Overlay paths are derived strictly from the server-side OVERLAY_KINDS allowlist (never client-supplied URLs).
//   - Reading /o/<id> keeps rendering the last saved overlay even if Plus ends (graceful fallback, never breaks a live stream),
//     while creating/updating requires active Frills Plus.

import { getPlus, plusActive, sessionAccount } from "./accounts.mjs";
import { COOKIE, cookieOf } from "./account-routes.mjs";
import { checkProRegion } from "./region.mjs";
import { LIMITS as TIMER_LIMITS, tidy as tidyTimerCommand } from "./timer.mjs";

export const OVERLAY_KINDS = Object.freeze({
  chat: { path: "/overlay/", editorPath: "/editor/", label: "Chat" },
  matcha: { path: "/overlay/", editorPath: "/matcha/", label: "Matcha chat" },
  alerts: { path: "/overlay/alerts/", editorPath: "/alerts/", label: "Alerts" },
  gifts: { path: "/overlay/gifts/", editorPath: "/gifts/", label: "Last gifts" },
  jar: { path: "/overlay/jar/", editorPath: "/jar/", label: "Gift jar" },
  wheel: { path: "/overlay/wheel/", editorPath: "/wheel/", label: "Spin the wheel" },
  giveaway: { path: "/overlay/giveaway/", editorPath: "/giveaway/", label: "Giveaway raffle" },
  poll: { path: "/overlay/poll/", editorPath: "/poll/", label: "Live chat poll" },
  throne: { path: "/overlay/throne/", editorPath: "/throne/", label: "Throne King" },
  actions: { path: "/overlay/actions/", editorPath: "/actions/", label: "OBS Actions" },
  outline: { path: "/overlay/outline/", editorPath: "/outline/", label: "Stream outline" },
  goal: { path: "/overlay/goal/", editorPath: "/goal/", label: "Goal" },
  likers: { path: "/overlay/likers/", editorPath: "/likers/", label: "Top likers" },
  gifters: { path: "/overlay/gifters/", editorPath: "/gifters/", label: "Top gifters" },
  labels: { path: "/overlay/labels/", editorPath: "/labels/", label: "Rotating highlights" },
  gallery: { path: "/overlay/gallery/", editorPath: "/gallery/", label: "Gift gallery rotator" },
  battle: { path: "/overlay/battle/", editorPath: "/battle/", label: "Battle scoreboard" },
  hearts: { path: "/overlay/hearts/", editorPath: "/hearts/", label: "Floating hearts" },
  counter: { path: "/overlay/counter/", editorPath: "/counter/", label: "Viewer & like counter" },
  timer: { path: "/overlay/timer/", editorPath: "/timer/", label: "Subathon timer" },
  songs: { path: "/overlay/songs/", editorPath: "/songs/", label: "Song requests" },
  tts: { path: "/overlay/tts/", editorPath: "/tts/", label: "Talking pet TTS" },
  scene: { path: "/o/", editorPath: "/account/#acct-cloud", label: "Master scene (all-in-one)" },
});

export const SCENE_SLOTS = Object.freeze(["frame", "tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"]);

const snapEven = (n, min, max) => {
  const num = Number(n);
  if (!Number.isFinite(num)) return min;
  const clamped = Math.max(min, Math.min(max, num));
  return Math.max(min, Math.min(max, Math.round(clamped / 2) * 2));
};

/** Default 2%-snapped canvas box for a named Master Scene zone. */
export function slotRectFor(slot, aspect = "16x9") {
  if (slot === "frame") return { x: 0, y: 0, w: 100, h: 100, z: 0 };
  if (aspect === "9x16") {
    const map = {
      tl: { x: 2, y: 2, w: 46, h: 30, z: 2 },
      tc: { x: 6, y: 2, w: 88, h: 24, z: 2 },
      tr: { x: 52, y: 2, w: 46, h: 30, z: 2 },
      ml: { x: 2, y: 34, w: 46, h: 30, z: 2 },
      mc: { x: 8, y: 32, w: 84, h: 34, z: 2 },
      mr: { x: 52, y: 34, w: 46, h: 30, z: 2 },
      bl: { x: 2, y: 68, w: 46, h: 30, z: 2 },
      bc: { x: 6, y: 74, w: 88, h: 24, z: 2 },
      br: { x: 52, y: 68, w: 46, h: 30, z: 2 },
    };
    return map[slot] ?? map.mc;
  }
  const map = {
    tl: { x: 2, y: 2, w: 32, h: 42, z: 2 },
    tc: { x: 26, y: 2, w: 48, h: 28, z: 2 },
    tr: { x: 66, y: 2, w: 32, h: 42, z: 2 },
    ml: { x: 2, y: 28, w: 32, h: 42, z: 2 },
    mc: { x: 24, y: 26, w: 52, h: 48, z: 2 },
    mr: { x: 66, y: 28, w: 32, h: 42, z: 2 },
    bl: { x: 2, y: 56, w: 32, h: 42, z: 2 },
    bc: { x: 22, y: 68, w: 56, h: 30, z: 2 },
    br: { x: 66, y: 56, w: 32, h: 42, z: 2 },
  };
  return map[slot] ?? map.mc;
}

/** Parses a Master Scene query (`aspect=16x9|9x16&items=id1:slot1,id2:x:y:w:h[:z]`) into normalized layer specs. */
export function parseSceneQuery(rawQuery) {
  const params = new URLSearchParams(String(rawQuery ?? ""));
  const aspect = params.get("aspect") === "9x16" ? "9x16" : "16x9";
  const seen = new Set();
  const items = [];
  for (const part of String(params.get("items") ?? "").split(",")) {
    const segs = part.trim().split(":");
    const rawId = segs[0] || "";
    if (!ID_RE.test(rawId) || seen.has(rawId)) continue;
    seen.add(rawId);
    if (segs.length >= 5 && /^\d+$/.test(segs[1]) && /^\d+$/.test(segs[2]) && /^\d+$/.test(segs[3]) && /^\d+$/.test(segs[4])) {
      const w = snapEven(segs[3], 8, 100);
      const h = snapEven(segs[4], 8, 100);
      const x = snapEven(segs[1], 0, 100 - w);
      const y = snapEven(segs[2], 0, 100 - h);
      const z = segs.length >= 6 && /^\d+$/.test(segs[5]) ? Math.max(0, Math.min(12, Math.round(Number(segs[5])))) : 2;
      items.push({ id: rawId, slot: "custom", x, y, w, h, z });
    } else {
      const rawSlot = segs[1] || "";
      const slot = SCENE_SLOTS.includes(rawSlot) ? rawSlot : "mc";
      items.push({ id: rawId, slot, ...slotRectFor(slot, aspect) });
    }
    if (items.length >= 12) break;
  }
  return { aspect, items };
}

export const MAX_CLOUD_OVERLAYS = 50;
export const MAX_RECAPS = 30;
const MAX_BODY = 24576;
const MAX_QUERY = 16384;
const MAX_STATE = 16384;
const MAX_STATE_VALUE = 14000;
const MAX_NAME = 60;
const ID_RE = /^[A-Za-z0-9_-]{12}$/;
const BUILT_IN_SOUNDS = ["fanfare", "levelup", "sparkle", "chime", "bell", "coin", "pop", "bubble", "boop"];
const SOUND_MEDIA_RE = /^[A-Za-z0-9_-]{16}$/;

const cleanRecapText = (v, max = 80) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

async function readRecaps(db, accountId) {
  try {
    const box = await db.prepare("SELECT key_hash FROM timer_boxes WHERE code = ?").bind(`recaps_${accountId}`).first();
    if (!box?.key_hash || !box.key_hash.startsWith("[")) return [];
    const parsed = JSON.parse(box.key_hash);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECAPS) : [];
  } catch {
    return [];
  }
}

async function writeRecaps(db, accountId, list, now) {
  const code = `recaps_${accountId}`;
  const raw = JSON.stringify(list.slice(0, MAX_RECAPS));
  await db.prepare(
    "INSERT INTO timer_boxes (code, key_hash, seq, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(code) DO UPDATE SET key_hash = excluded.key_hash, updated_at = excluded.updated_at",
  ).bind(code, raw, now).run();
}

const LOOK_CLEAR_KEYS = ["look", "font", "size", "text", "accent", "pop", "bg", "bgAlpha", "shape", "borderW", "border", "radius", "shadow", "blur", "anim", "speed", "deco", "tag"];

export const GLOBAL_THEMES = Object.freeze({
  neko: {
    name: "Neko Café",
    chat: { look: "bubblegum", deco: "neko", tag: "pill" },
    widget: { look: "bubblegum" },
  },
  bunny: {
    name: "Bunny Cloud",
    chat: { look: "blueberry", bg: "#211636", bgAlpha: "90", accent: "#cdb4ff", borderW: "2", radius: "22", font: "Fredoka", deco: "bunny", tag: "pill" },
    widget: { look: "night", bg: "#211636", accent: "#cdb4ff", pop: "#ffd166", font: "Fredoka" },
  },
  matcha: {
    name: "Matcha Frog",
    chat: { look: "mint", bg: "#f5f0e1", bgAlpha: "95", text: "#33432a", accent: "#8dae5f", pop: "#c4572f", shape: "filled", font: "Fredoka", deco: "frog2", tag: "pill" },
    widget: { look: "matcha" },
  },
  bubblegum: {
    name: "Bubblegum",
    chat: { look: "bubblegum" },
    widget: { look: "bubblegum" },
  },
  frost: {
    name: "Frost Glass",
    chat: { look: "frost" },
    widget: { look: "glass" },
  },
  sticker: {
    name: "Sticker Cream",
    chat: { look: "butter" },
    widget: { look: "sticker" },
  },
  night: {
    name: "Cozy Night",
    chat: { look: "blueberry" },
    widget: { look: "night" },
  },
  arcade: {
    name: "Arcade Pixel",
    chat: { look: "arcade" },
    widget: { look: "arcade" },
  },
});

export function applyThemeToQuery(kind, rawQuery, themeId) {
  if (kind === "scene") return null;
  const theme = GLOBAL_THEMES[themeId];
  if (!theme) return null;
  const params = new URLSearchParams(String(rawQuery ?? ""));
  for (const k of LOOK_CLEAR_KEYS) params.delete(k);
  const patch = kind === "chat" || kind === "matcha" ? theme.chat : theme.widget;
  for (const [k, v] of Object.entries(patch)) params.set(k, String(v));
  if (kind === "outline") {
    const packMap = { neko: "neko", bunny: "bunny", matcha: "frog2" };
    if (packMap[themeId]) params.set("artPack", packMap[themeId]);
    else if (themeId === "arcade") params.set("frameStyle", "pixel");
    else if (themeId === "bubblegum") params.set("frameStyle", "neon");
    else if (themeId === "sticker") params.set("frameStyle", "sticker");
  }
  return cleanOverlayQuery(params.toString());
}

const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });

const sameOrigin = (request) => {
  const origin = request.headers.get("origin");
  return Boolean(origin) && origin === new URL(request.url).origin;
};

const regionAllowed = (request, env) => {
  const hasCfCountry = typeof request.cf?.country === "string" && /^[A-Za-z]{2}$/.test(request.cf.country.trim());
  const hasDevSim = Boolean(env?.DEV && (request.headers.get("x-frills-country") || new URL(request.url).searchParams.get("country")));
  if (!hasCfCountry && !hasDevSim) return true;
  return checkProRegion(request, env).eligible;
};

/** Generates a URL-safe base64url identifier of `charLen` characters (multiple of 4 recommended, e.g. 12 or 16). */
function randomId(charLen = 12) {
  const byteLen = Math.ceil((charLen * 3) / 4);
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, charLen);
}

/** Validates and normalizes a user-chosen preset name (1..60 visible chars). */
export function cleanOverlayName(raw) {
  const text = String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.slice(0, MAX_NAME);
}

/** Validates and canonicalizes an overlay query string (never allows control chars, fragments, or oversized payloads). */
export function cleanOverlayQuery(raw) {
  let text = String(raw ?? "").trim();
  if (text.startsWith("?")) text = text.slice(1);
  if (!text || text.length > MAX_QUERY || /[\r\n\u0000#]/.test(text)) return null;
  try {
    const params = new URLSearchParams(text);
    // Strip ephemeral host-only parameters so stored configs stay clean
    params.delete("_cv");
    params.delete("cloud");
    params.delete("loaded");
    const normalized = params.toString();
    if (!normalized || normalized.length > MAX_QUERY) return null;
    return normalized;
  } catch {
    return null;
  }
}

/** Returns the 12-char cloud overlay ID from a `/o/<id>` (or `/o/<id>/`) pathname, or "". */
export function cloudHostIdFromPath(pathname) {
  const m = /^\/o\/([A-Za-z0-9_-]{12})\/?$/.exec(String(pathname ?? ""));
  return m ? m[1] : "";
}

function formatRow(row, origin) {
  const meta = OVERLAY_KINDS[row.kind] ?? { path: row.path, editorPath: "/editor/", label: row.kind };
  return {
    id: row.id,
    kind: row.kind,
    label: meta.label,
    name: row.name,
    path: meta.path,
    editorPath: meta.editorPath,
    query: row.query,
    version: Number(row.version) || 1,
    liveUrl: `${origin}/o/${row.id}`,
    editUrl: `${meta.editorPath}?cloud=${row.id}`,
    targetUrl: `${meta.path}?${row.query}`,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return { tooBig: true };
  try {
    const body = JSON.parse(text);
    return body && typeof body === "object" ? { body } : {};
  } catch {
    return {};
  }
}

/** Aggregates live cloud-checkpointed MVP stats (Top Gifters, Top Likers, Gift Jar, Goal Bar) for the Post-Stream Recap generator. */
export function buildStreamRecap(rows, stateByBoxCode) {
  let channel = "";
  const topGifters = [];
  const topLikers = [];
  let jar = null;
  let goal = null;
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");

  for (const row of rows ?? []) {
    if (!channel && row.query) {
      const ch = new URLSearchParams(String(row.query)).get("channel");
      if (ch) channel = String(ch).trim();
    }
    const rawState = stateByBoxCode?.get(`co_${row.id}`);
    if (!rawState || typeof rawState !== "string" || !rawState.startsWith("{")) continue;
    let parsed;
    try { parsed = JSON.parse(rawState); } catch { continue; }
    for (const [k, valStr] of Object.entries(parsed)) {
      if (typeof valStr !== "string") continue;
      let val;
      try { val = JSON.parse(valStr); } catch { continue; }
      if (k.startsWith("frills:gifters:") && Array.isArray(val) && !topGifters.length) {
        for (const p of val.slice(0, 3)) {
          if (!p?.name) continue;
          const parts = [];
          if (p.diamonds > 0) parts.push(`${fmt(p.diamonds)} diamonds`);
          if (p.subgifts > 0) parts.push(`${fmt(p.subgifts)} subs`);
          if (p.bits > 0) parts.push(`${fmt(p.bits)} bits`);
          topGifters.push({ name: String(p.name), label: parts.join(" · ") || "Top gifter" });
        }
      } else if (k.startsWith("frills:likers:") && Array.isArray(val) && !topLikers.length) {
        for (const p of val.slice(0, 3)) {
          if (!p?.name) continue;
          topLikers.push({ name: String(p.name), label: `${fmt(p.count)} likes` });
        }
      } else if (k.startsWith("frills:jar:") && val && typeof val.total === "number" && !jar) {
        jar = { label: `${fmt(val.total)} / ${fmt(val.target || 1000)} in Gift Jar` };
      } else if (k.startsWith("frills:goal:") && val && typeof val.gained === "number" && !goal) {
        goal = { label: `${fmt(val.gained)} gained toward ${fmt(val.goal || 100)} goal` };
      }
    }
  }
  return { channel, topGifters, topLikers, jar, goal };
}

/**
 * Handles:
 *   GET    /api/o/:id[?v=<n>]        -> public OBS live config read (no auth cookies needed)
 *   GET    /api/cloud-overlays       -> list signed-in account's cloud overlays
 *   POST   /api/cloud-overlays       -> create a new cloud overlay (active Plus required)
 *   GET    /api/cloud-overlays/:id   -> fetch one cloud overlay owned by the signed-in account
 *   PUT    /api/cloud-overlays/:id   -> update name and/or query, incrementing version (active Plus required)
 *   DELETE /api/cloud-overlays/:id   -> delete one cloud overlay owned by the signed-in account
 */
export async function handleCloudOverlays(request, env, { now = Date.now() } = {}) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (!env?.DB) return json(503, { ok: false, error: "not_ready" });
  const db = env.DB;

  try {
    // ── Public OBS read & state-checkpoint endpoint: GET / POST /api/o/:id ─────────────────────────────
    if (pathname.startsWith("/api/o/")) {
      const id = pathname.slice("/api/o/".length).replace(/\/+$/, "");
      if (!ID_RE.test(id)) return json(404, { ok: false, error: "not_found" });
      const row = await db.prepare("SELECT id, account_id, kind, name, path, query, version, updated_at FROM cloud_overlays WHERE id = ?").bind(id).first();
      if (!row || !Object.hasOwn(OVERLAY_KINDS, row.kind)) return json(404, { ok: false, error: "not_found" });
      const boxCode = `co_${id}`;

      if (request.method === "POST") {
        if (!sameOrigin(request)) return json(403, { ok: false, error: "wrong_origin" });
        const { body: stateBody, tooBig: stateBig } = await readJson(request);
        if (stateBig || !stateBody || typeof stateBody.state !== "object" || Array.isArray(stateBody.state)) {
          return json(400, { ok: false, error: "bad_state" });
        }
        const cleanedState = {};
        for (const [k, v] of Object.entries(stateBody.state)) {
          if (typeof k === "string" && k.startsWith("frills:") && typeof v === "string" && v.length <= MAX_STATE_VALUE) {
            cleanedState[k] = v;
          }
        }
        const serialized = JSON.stringify(cleanedState);
        if (serialized.length > MAX_STATE) return json(413, { ok: false, error: "too_big" });
        const existingBox = await db.prepare("SELECT seq FROM timer_boxes WHERE code = ?").bind(boxCode).first();
        if (existingBox) {
          await db.prepare("UPDATE timer_boxes SET key_hash = ?, updated_at = ? WHERE code = ?").bind(serialized, now, boxCode).run();
        } else {
          await db.prepare("INSERT INTO timer_boxes (code, key_hash, seq, updated_at) VALUES (?, ?, 0, ?)").bind(boxCode, serialized, now).run();
        }
        return json(200, { ok: true, id });
      }

      if (request.method !== "GET") return json(405, { ok: false, error: "method" }, { allow: "GET, POST" });
      const currentVersion = Number(row.version) || 1;
      const askedVersion = url.searchParams.get("v");
      const askedCmd = url.searchParams.get("c");
      const box = await db.prepare("SELECT key_hash, seq FROM timer_boxes WHERE code = ?").bind(boxCode).first();
      const cmdSeq = Number(box?.seq) || 0;
      let cmds = [];
      if (askedCmd !== null && /^\d+$/.test(askedCmd) && cmdSeq > Number(askedCmd)) {
        const cmdRows = (await db.prepare("SELECT seq, cmd, value FROM timer_commands WHERE code = ? AND seq > ? ORDER BY seq LIMIT 20").bind(boxCode, Number(askedCmd)).all()).results ?? [];
        cmds = cmdRows.map((r) => ({ seq: Number(r.seq), cmd: r.cmd, value: Number(r.value) || 0 }));
      }

      if (askedVersion !== null && /^\d+$/.test(askedVersion) && Number(askedVersion) === currentVersion) {
        return json(200, { ok: true, id: row.id, version: currentVersion, changed: false, cmdSeq, cmds });
      }
      let state = null;
      if (box?.key_hash && box.key_hash.startsWith("{")) {
        try { state = JSON.parse(box.key_hash); } catch { state = null; }
      }
      if (row.kind === "scene") {
        const parsed = parseSceneQuery(row.query);
        const childRows = (await db.prepare("SELECT id, kind, name, version FROM cloud_overlays WHERE account_id = ? AND kind != 'scene'").bind(row.account_id).all()).results ?? [];
        const byId = new Map(childRows.map((c) => [c.id, c]));
        const layers = parsed.items
          .map((item) => {
            const child = byId.get(item.id);
            if (!child) return null;
            return {
              id: child.id,
              kind: child.kind,
              name: child.name,
              slot: item.slot,
              x: item.x,
              y: item.y,
              w: item.w,
              h: item.h,
              z: item.z,
              liveUrl: `/o/${child.id}`,
              version: Number(child.version) || 1,
            };
          })
          .filter(Boolean);
        return json(200, {
          ok: true,
          id: row.id,
          kind: row.kind,
          name: row.name,
          version: currentVersion,
          changed: true,
          aspect: parsed.aspect,
          layers,
          query: row.query,
          updatedAt: Number(row.updated_at) || 0,
          cmdSeq,
          cmds,
        });
      }
      const meta = OVERLAY_KINDS[row.kind];
      return json(200, {
        ok: true,
        id: row.id,
        kind: row.kind,
        name: row.name,
        version: currentVersion,
        changed: true,
        url: `${meta.path}?${row.query}`,
        query: row.query,
        updatedAt: Number(row.updated_at) || 0,
        cmdSeq,
        cmds,
        state,
      });
    }

    // ── Authenticated account routes: /api/cloud-overlays[/theme | /recaps[/:rid] | /:id[/timer | /cmd]] ──
    if (pathname !== "/api/cloud-overlays" && !pathname.startsWith("/api/cloud-overlays/")) {
      return json(404, { ok: false, error: "not_found" });
    }
    const tail = pathname === "/api/cloud-overlays" ? "" : pathname.slice("/api/cloud-overlays/".length).replace(/\/+$/, "");
    const isBulkTheme = tail === "theme";
    const isRecaps = tail === "recaps" || tail.startsWith("recaps/");
    const recapId = isRecaps && tail.startsWith("recaps/") ? tail.slice("recaps/".length) : "";
    if (isRecaps && recapId && !ID_RE.test(recapId)) {
      return json(404, { ok: false, error: "not_found" });
    }
    const parts = tail && !isBulkTheme && !isRecaps ? tail.split("/") : [];
    const id = parts[0] ?? "";
    const subAction = parts[1] ?? "";
    if (!isBulkTheme && !isRecaps && id && (!ID_RE.test(id) || parts.length > 2 || (subAction && subAction !== "timer" && subAction !== "cmd"))) {
      return json(404, { ok: false, error: "not_found" });
    }

    const eligible = regionAllowed(request, env);
    const who = await sessionAccount(db, cookieOf(request, COOKIE), { now });
    if (!who) {
      if (!id && request.method === "GET" && url.searchParams.get("probe") === "1") {
        return json(200, { ok: true, signedIn: false, plusActive: false, eligible, overlays: [] });
      }
      return json(401, { ok: false, error: "sign_in_first", eligible });
    }
    const plus = await getPlus(db, who.accountId);
    const hasPlus = plusActive(plus, now);
    const origin = String(env.SITE_URL ?? url.origin).replace(/\/+$/, "");

    if (isRecaps) {
      if (request.method === "GET" && !recapId) {
        const recaps = await readRecaps(db, who.accountId);
        return json(200, { ok: true, plusActive: hasPlus, recaps });
      }
      if (!["POST", "DELETE"].includes(request.method)) {
        return json(405, { ok: false, error: "method" }, { allow: recapId ? "DELETE" : "GET, POST" });
      }
      if (!sameOrigin(request)) return json(403, { ok: false, error: "wrong_origin" });
      if (request.method === "DELETE" && recapId) {
        const current = await readRecaps(db, who.accountId);
        const next = current.filter((r) => r && r.id !== recapId);
        if (next.length === current.length) return json(404, { ok: false, error: "not_found" });
        await writeRecaps(db, who.accountId, next, now);
        return json(200, { ok: true, id: recapId, recaps: next });
      }
      if (request.method === "POST" && !recapId) {
        if (!hasPlus && !regionAllowed(request, env)) return json(403, { ok: false, error: "region_unavailable" });
        if (!hasPlus) return json(403, { ok: false, error: "plus_required" });
        const { body: rBody, tooBig: rBig } = await readJson(request);
        if (rBig) return json(413, { ok: false, error: "too_big" });
        if (!rBody) return json(400, { ok: false, error: "bad_data" });
        const title = cleanRecapText(rBody.title, 60) || "Stream Recap";
        const gifter = cleanRecapText(rBody.gifter, 80);
        const liker = cleanRecapText(rBody.liker, 80);
        const goal = cleanRecapText(rBody.goal, 80);
        const channel = cleanRecapText(rBody.channel, 40);
        const format = rBody.format === "16x9" ? "16x9" : "9x16";
        const theme = ["matcha", "night", "bubblegum"].includes(rBody.theme) ? rBody.theme : "matcha";
        const entry = { id: randomId(12), savedAt: now, title, gifter, liker, goal, channel, format, theme };
        const current = await readRecaps(db, who.accountId);
        const next = [entry, ...current].slice(0, MAX_RECAPS);
        await writeRecaps(db, who.accountId, next, now);
        return json(201, { ok: true, recap: entry, recaps: next });
      }
      return json(404, { ok: false, error: "not_found" });
    }

    if (!id && request.method === "GET") {
      const filterKind = String(url.searchParams.get("kind") ?? "").trim();
      const rows = (filterKind && Object.hasOwn(OVERLAY_KINDS, filterKind)
        ? (await db.prepare("SELECT * FROM cloud_overlays WHERE account_id = ? AND kind = ? ORDER BY updated_at DESC").bind(who.accountId, filterKind).all()).results
        : (await db.prepare("SELECT * FROM cloud_overlays WHERE account_id = ? ORDER BY updated_at DESC").bind(who.accountId).all()).results) ?? [];
      let recap = null;
      if (!filterKind && rows.length) {
        const codes = rows.map((r) => `co_${r.id}`);
        const placeholders = codes.map(() => "?").join(",");
        const stateRows = (await db.prepare(`SELECT code, key_hash FROM timer_boxes WHERE code IN (${placeholders})`).bind(...codes).all()).results ?? [];
        const stateByBox = new Map(stateRows.map((s) => [s.code, s.key_hash]));
        recap = buildStreamRecap(rows, stateByBox);
      }
      return json(200, {
        ok: true,
        plusActive: hasPlus,
        eligible: hasPlus || eligible,
        limit: MAX_CLOUD_OVERLAYS,
        overlays: rows.map((r) => formatRow(r, origin)),
        ...(recap ? { recap } : {}),
      });
    }

    if (id && request.method === "GET") {
      const row = await db.prepare("SELECT * FROM cloud_overlays WHERE id = ? AND account_id = ?").bind(id, who.accountId).first();
      if (!row) return json(404, { ok: false, error: "not_found" });
      return json(200, { ok: true, plusActive: hasPlus, overlay: formatRow(row, origin) });
    }

    // Mutating operations require same-origin CSRF protection
    if (!["POST", "PUT", "DELETE"].includes(request.method)) {
      return json(405, { ok: false, error: "method" }, { allow: id ? "GET, PUT, DELETE" : "GET, POST" });
    }
    if (!sameOrigin(request)) return json(403, { ok: false, error: "wrong_origin" });

    if (id && request.method === "DELETE") {
      const res = await db.prepare("DELETE FROM cloud_overlays WHERE id = ? AND account_id = ?").bind(id, who.accountId).run();
      if (!res?.meta?.changes) return json(404, { ok: false, error: "not_found" });
      return json(200, { ok: true, id });
    }

    // Create & update require active Frills Plus + eligible region (active Plus bypasses geo-lock)
    if (!hasPlus && !regionAllowed(request, env)) return json(403, { ok: false, error: "region_unavailable" });
    if (!hasPlus) return json(403, { ok: false, error: "plus_required" });

    const { body, tooBig } = await readJson(request);
    if (tooBig) return json(413, { ok: false, error: "too_big" });
    if (!body) return json(400, { ok: false, error: "bad_data" });

    if (!id && !isBulkTheme && request.method === "POST") {
      const kind = String(body.kind ?? "").trim();
      if (!Object.hasOwn(OVERLAY_KINDS, kind)) return json(400, { ok: false, error: "bad_kind" });
      const name = cleanOverlayName(body.name) || `${OVERLAY_KINDS[kind].label} overlay`;
      const query = cleanOverlayQuery(body.query);
      if (!query || (kind === "scene" && parseSceneQuery(query).items.length < 1)) return json(400, { ok: false, error: "bad_query" });

      const existing = await db.prepare("SELECT COUNT(*) AS n FROM cloud_overlays WHERE account_id = ?").bind(who.accountId).first();
      if (Number(existing?.n ?? 0) >= MAX_CLOUD_OVERLAYS) {
        return json(409, { ok: false, error: "limit_reached", limit: MAX_CLOUD_OVERLAYS });
      }

      const newId = randomId();
      const meta = OVERLAY_KINDS[kind];
      await db.prepare(
        "INSERT INTO cloud_overlays (id, account_id, kind, name, path, query, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
      ).bind(newId, who.accountId, kind, name, meta.path, query, now, now).run();

      const row = { id: newId, account_id: who.accountId, kind, name, path: meta.path, query, version: 1, created_at: now, updated_at: now };
      return json(201, { ok: true, overlay: formatRow(row, origin) });
    }

    if (isBulkTheme) {
      if (request.method !== "POST") return json(405, { ok: false, error: "method" }, { allow: "POST" });
      const themeId = String(body.theme ?? "").trim();
      if (!Object.hasOwn(GLOBAL_THEMES, themeId)) return json(400, { ok: false, error: "bad_theme" });
      const rows = (await db.prepare("SELECT * FROM cloud_overlays WHERE account_id = ?").bind(who.accountId).all()).results ?? [];
      let updatedCount = 0;
      for (const row of rows) {
        const nextQuery = applyThemeToQuery(row.kind, row.query, themeId);
        if (!nextQuery) continue;
        const nextVersion = (Number(row.version) || 1) + 1;
        await db.prepare("UPDATE cloud_overlays SET query = ?, version = ?, updated_at = ? WHERE id = ? AND account_id = ?")
          .bind(nextQuery, nextVersion, now, row.id, who.accountId).run();
        updatedCount += 1;
      }
      return json(200, { ok: true, theme: themeId, updated: updatedCount });
    }

    if (id && subAction === "cmd") {
      if (request.method !== "POST") return json(405, { ok: false, error: "method" }, { allow: "POST" });
      const existing = await db.prepare("SELECT * FROM cloud_overlays WHERE id = ? AND account_id = ?").bind(id, who.accountId).first();
      if (!existing) return json(404, { ok: false, error: "not_found" });
      const rawAction = String(body.action ?? "").trim();
      const ALLOWED_ACTIONS = ["alerts:gift", "alerts:sub", "alerts:sound", "tts:say", "tts:clear", "jar:drop", "jar:fill", "jar:clear", "wheel:spin", "wheel:clear", "giveaway:open", "giveaway:close", "giveaway:draw", "giveaway:clear", "poll:open", "poll:close", "poll:reset", "throne:demo", "throne:reset", "actions:run", "actions:clear", "outline:prev", "outline:next", "outline:set", "outline:reset", "goal:add", "goal:reach", "goal:reset", "gifters:reset", "likers:reset"];
      if (!ALLOWED_ACTIONS.includes(rawAction)) return json(400, { ok: false, error: "bad_command" });
      const val = Math.max(-1000000, Math.min(1000000, Math.round(Number(body.value) || 0)));
      const needsText = rawAction === "tts:say" || rawAction === "actions:run" || rawAction === "alerts:sound";
      let cleanText = String(body.text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
      if (rawAction === "alerts:sound") {
        if (!BUILT_IN_SOUNDS.includes(cleanText) && !SOUND_MEDIA_RE.test(cleanText)) {
          return json(400, { ok: false, error: "bad_sound" });
        }
      } else if (rawAction === "actions:run") {
        cleanText = cleanText.slice(0, 32);
      } else if (rawAction === "tts:say") {
        cleanText = cleanText.slice(0, 180);
      }
      const textPart = needsText ? ":" + cleanText : "";
      if (needsText && textPart.length <= 1) return json(400, { ok: false, error: "bad_text" });

      const boxCode = `co_${id}`;
      let box = await db.prepare("SELECT seq FROM timer_boxes WHERE code = ?").bind(boxCode).first();
      if (!box) {
        await db.prepare("INSERT INTO timer_boxes (code, key_hash, seq, updated_at) VALUES (?, '{}', 0, ?)").bind(boxCode, now).run();
        box = { seq: 0 };
      }
      const seq = (Number(box.seq) || 0) + 1;
      const encodedCmd = `${rawAction}${textPart}`;
      await db.prepare("INSERT INTO timer_commands (code, seq, cmd, value, at) VALUES (?, ?, ?, ?, ?)").bind(boxCode, seq, encodedCmd, val, now).run();
      await db.prepare("UPDATE timer_boxes SET seq = ?, updated_at = ? WHERE code = ?").bind(seq, now, boxCode).run();
      await db.prepare("DELETE FROM timer_commands WHERE code = ? AND (at < ? OR seq <= ?)").bind(boxCode, now - TIMER_LIMITS.keepCommandsMs, seq - TIMER_LIMITS.perBox).run();
      return json(200, { ok: true, id, seq, action: rawAction, value: val });
    }

    if (id && subAction === "timer") {
      if (request.method !== "POST") return json(405, { ok: false, error: "method" }, { allow: "POST" });
      const existing = await db.prepare("SELECT * FROM cloud_overlays WHERE id = ? AND account_id = ?").bind(id, who.accountId).first();
      if (!existing) return json(404, { ok: false, error: "not_found" });
      if (existing.kind !== "timer") return json(400, { ok: false, error: "not_timer" });
      const command = tidyTimerCommand(body);
      if (!command) return json(400, { ok: false, error: "bad_command" });

      const qParams = new URLSearchParams(existing.query);
      let code = qParams.get("code") ?? "";
      if (!/^[A-Za-z0-9_-]{16}$/.test(code)) {
        code = randomId(16);
        qParams.set("code", code);
        const nextQuery = qParams.toString();
        const nextVersion = (Number(existing.version) || 1) + 1;
        await db.prepare("UPDATE cloud_overlays SET query = ?, version = ?, updated_at = ? WHERE id = ? AND account_id = ?").bind(nextQuery, nextVersion, now, id, who.accountId).run();
      }

      let box = await db.prepare("SELECT seq FROM timer_boxes WHERE code = ?").bind(code).first();
      if (!box) {
        await db.prepare("INSERT INTO timer_boxes (code, key_hash, seq, updated_at) VALUES (?, ?, 0, ?)").bind(code, `cloud:${who.accountId}`, now).run();
        box = { seq: 0 };
      }
      const seq = (Number(box.seq) || 0) + 1;
      await db.prepare("INSERT INTO timer_commands (code, seq, cmd, value, at) VALUES (?, ?, ?, ?, ?)").bind(code, seq, command.cmd, command.value, now).run();
      await db.prepare("UPDATE timer_boxes SET seq = ?, updated_at = ? WHERE code = ?").bind(seq, now, code).run();
      await db.prepare("DELETE FROM timer_commands WHERE code = ? AND (at < ? OR seq <= ?)").bind(code, now - TIMER_LIMITS.keepCommandsMs, seq - TIMER_LIMITS.perBox).run();
      return json(200, { ok: true, id, code, seq, cmd: command.cmd, value: command.value });
    }

    if (id && request.method === "PUT") {
      const existing = await db.prepare("SELECT * FROM cloud_overlays WHERE id = ? AND account_id = ?").bind(id, who.accountId).first();
      if (!existing) return json(404, { ok: false, error: "not_found" });

      const nextName = body.name !== undefined ? cleanOverlayName(body.name) : existing.name;
      if (!nextName) return json(400, { ok: false, error: "bad_name" });
      const nextQuery = body.query !== undefined ? cleanOverlayQuery(body.query) : existing.query;
      if (!nextQuery) return json(400, { ok: false, error: "bad_query" });

      const nextVersion = (Number(existing.version) || 1) + 1;
      await db.prepare(
        "UPDATE cloud_overlays SET name = ?, query = ?, version = ?, updated_at = ? WHERE id = ? AND account_id = ?",
      ).bind(nextName, nextQuery, nextVersion, now, id, who.accountId).run();

      const updated = { ...existing, name: nextName, query: nextQuery, version: nextVersion, updated_at: now };
      return json(200, { ok: true, overlay: formatRow(updated, origin) });
    }

    return json(405, { ok: false, error: "method" });
  } catch {
    return json(500, { ok: false, error: "server" });
  }
}
