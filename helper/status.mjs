// What the relay says about itself: the numbers (free spots, people waiting, whether the free signing service is busy, a guess of how many
// accounts this device could hold) and the page a person sees when they open the relay's address in a browser. Pure functions, so they are
// tested without a server. Nothing here names an account: only counts.

import { REGULAR } from "./regulars.mjs";
import os from "node:os";

export const ALERT_AT = 10; // "this many spots left or fewer" raises the alarm
export const EULER_DEFAULT_CAP = 1500;
export const EULER_DEFAULT_ROOM_CAP = 100;
export const EULER_ROOM_WINDOW_MS = 24 * 60 * 60 * 1000;
export const EULER_RATE_LIMITS_URL = "https://tiktok.eulerstream.com/accounts/me/rate_limits";

/** One of Euler's counters ({ max, remaining, reset_at }), or null when the answer has no such thing. */
const parseEulerBucket = (b) => (b && typeof b === "object" ? { max: Number(b.max) || 0, remaining: Number(b.remaining) || 0, reset_at: b.reset_at ?? null } : null);

/** How full it is: "ok", "low" (the alarm number or fewer left) or "full" (nobody else fits). */
export function level({ used, max }, alertAt = ALERT_AT) {
  const free = Math.max(0, max - used);
  return free === 0 ? "full" : free <= alertAt ? "low" : "ok";
}

/**
 * Recommended max spots for a single relay node given its Euler daily cap and direct TikTok lookup pacing.
 * - Euler budget: keeps 25% headroom for restarts/spikes at ~20 signed connects/active slot/day.
 * - Single-IP lookup budget: keeps restart recovery under ~3.5 minutes when direct `/api-live` checks are paced
 *   (bypassed when `allowEulerRoomIdFallback` is enabled on Euler Business/Enterprise plans).
 */
export function recommendedSlots({ eulerCap = 0, allowEulerRoomIdFallback = false, directGapMs = 0 } = {}) {
  const cap = Number(eulerCap) || 0;
  const gap = Number(directGapMs) || 0;
  const euler = cap > 0 ? Math.max(1, Math.floor((cap * 0.75) / 20)) : null;
  const ipLookup = gap > 0 && !allowEulerRoomIdFallback ? Math.max(10, Math.floor(210000 / gap)) : null;
  const capMin = Math.min(euler ?? Infinity, ipLookup ?? Infinity);
  return {
    euler,
    ipLookup,
    recommended: Number.isFinite(capMin) ? Math.max(1, Math.min(capMin, 500)) : null,
  };
}

/**
 * A rough guess of how many accounts this device and relay setup could keep, from what it measures about itself
 * plus (when given) the Euler daily signing cap and single-IP direct lookup pacing. The smallest constraint wins.
 */
export function capacity({ freeMem, rss, baseRss, rooms, cpuFraction, eulerCap = 0, allowEulerRoomIdFallback = false, directGapMs = 0 }) {
  const measured = rooms >= 2;
  const perRoom = measured && rss > baseRss ? Math.max(1.5e6, (rss - baseRss) / rooms) : 6e6;
  const memory = Math.floor((freeMem * 0.5) / perRoom);
  const cpu = measured && cpuFraction > 0 ? Math.floor(0.5 / (cpuFraction / rooms)) : null;
  const hardware = Math.max(1, Math.min(memory, cpu ?? Infinity, 500));
  const { euler, ipLookup } = recommendedSlots({ eulerCap, allowEulerRoomIdFallback, directGapMs });
  const estimate = Math.max(1, Math.min(hardware, euler ?? Infinity, ipLookup ?? Infinity, 500));
  const candidates = [
    ["euler", euler],
    ["ip", ipLookup],
    ["memory", memory],
    ["cpu", cpu],
  ].filter(([, v]) => typeof v === "number" && Number.isFinite(v));
  candidates.sort((a, b) => a[1] - b[1]);
  const limiter = candidates[0]?.[0] ?? "memory";
  return {
    estimate,
    hardware,
    memory,
    cpu,
    euler,
    ipLookup,
    limiter,
    measured,
    perRoomMB: Math.round((perRoom / 1e6) * 10) / 10,
  };
}

/**
 * Tracks Euler Stream signing usage for one compliant Euler account (default 1,500 requests/day &
 * 100 distinct LIVE rooms per rolling 24h on Community), enforces optional daily request/room
 * reserves so free traffic never starves priority/Frills Plus streams or hammers Euler with doomed
 * 429 retries, lets already-seen LIVE rooms reconnect even when the daily distinct-room cap is
 * full, and records leak-shield savings (offline checks skipped, cached roomId reconnects, live
 * connects vs reconnects).
 */
export class Signing {
  constructor(
    now = () => Date.now(),
    {
      key = "",
      keys = [],
      cap = EULER_DEFAULT_CAP,
      reserve = 0,
      roomCap = EULER_DEFAULT_ROOM_CAP,
      roomReserve = 0,
      editorRoomCutoff = 0,
      onBudgetPause = null,
    } = {},
  ) {
    this.now = now;
    this.times = [];
    this.uses = [];
    const list = (Array.isArray(keys) ? keys : [keys]).map((k) => String(k ?? "").trim()).filter(Boolean);
    const singleKey = String(key ?? "").trim() || list[0] || "";
    this.key = singleKey;
    this.cap = Math.max(1, Number(cap) || EULER_DEFAULT_CAP);
    this.reserve = Math.max(0, Math.min(this.cap - 1, Math.round(Number(reserve) || 0)));
    const rawRoomCap = String(roomCap ?? "").trim().toLowerCase();
    this.roomCap =
      roomCap === 0 || rawRoomCap === "0" || rawRoomCap === "unlimited"
        ? 0
        : Math.max(1, Math.round(Number(roomCap) || EULER_DEFAULT_ROOM_CAP));
    this.roomReserve = this.roomCap > 0 ? Math.max(0, Math.min(this.roomCap - 1, Math.round(Number(roomReserve) || 0))) : 0;
    this.regularHold = 0; // rooms held for the regulars, on top of the ones held for Frills Plus
    this.editorRoomCutoff = this.roomCap > 0 ? Math.max(0, Math.min(this.roomCap, Math.round(Number(editorRoomCutoff) || 0))) : 0;
    this.onBudgetPause = typeof onBudgetPause === "function" ? onBudgetPause : null;
    this.used = 0;
    this.totalUsed = 0;
    this.exhausted = false;
    this.pauseUntil = 0;
    this.pauseReason = "";
    this.seenRooms = new Map(); // numeric roomId -> firstSeenAt (rolling 24h Euler window)
    this.roomExhausted = false;
    this.roomPauseUntil = 0;
    this.lastRoomLimitAt = 0;
    this.remote = null;
    this.lastLimitActionAt = 0;
    this.metrics = {
      liveConnects: 0,
      reconnects: 0,
      offlineSaved: 0,
      roomIdCacheHits: 0,
      budgetBlocked: 0,
      rateLimited: 0,
    };
  }

  note() { this.times.push(this.now()); if (this.times.length > 200) this.times.shift(); }
  recent(windowMs = 10 * 60 * 1000) { const from = this.now() - windowMs; return this.times.filter((t) => t >= from).length; }
  hasKeys() { return Boolean(this.key); }
  /** Always returns the configured API key when present; admission control is enforced by `canSign()`/`blockReason()`. */
  currentKey() { return this.key; }
  noteOfflineSaved() { this.metrics.offlineSaved += 1; }
  noteCacheHit() { this.metrics.roomIdCacheHits += 1; }
  noteBudgetBlocked() { this.metrics.budgetBlocked += 1; }

  /** Drops distinct LIVE roomIds older than 24 hours and clears expired distinct-room pauses. */
  pruneRooms(now = this.now()) {
    for (const [id, at] of this.seenRooms) {
      if (!(at > 0) || now - at >= EULER_ROOM_WINDOW_MS || at > now + 60000) this.seenRooms.delete(id);
    }
    if (this.roomExhausted && this.roomPauseUntil > 0 && now >= this.roomPauseUntil) {
      this.roomExhausted = false;
      this.roomPauseUntil = 0;
    }
  }

  /** True when `roomId` was already signed in the rolling 24h window (reconnecting it costs 0 new distinct rooms). */
  hasSeenRoom(roomId) {
    const id = String(roomId ?? "").trim();
    if (!id) return false;
    this.pruneRooms();
    return this.seenRooms.has(id);
  }

  /** True when the room count on the status page is Euler's own (asked for with `?type=ROOMS`), false when it is this relay's own list. */
  roomsFromEuler() {
    const r = this.remote?.ok ? this.remote.rooms : null;
    return Boolean(r && r.max > 0 && typeof r.remaining === "number");
  }

  /**
   * Number of distinct LIVE rooms used. When Euler has told us its own count that is the number, because it is the one that actually blocks us:
   * our own list (a rolling 24 hours of the rooms this relay signed) can be much higher, since Euler's day is its own window (on 2 Dec 2026 Euler said
   * 43 while this list said 86). Between two asks of Euler, every new room we sign is taken off its remaining count (see `use`). With no answer from
   * Euler, our own list is all there is.
   */
  distinctRoomsUsed() {
    this.pruneRooms();
    if (this.roomsFromEuler()) return Math.max(0, this.remote.rooms.max - this.remote.rooms.remaining);
    return this.seenRooms.size;
  }

  /** Effective distinct LIVE rooms/day cap (0 means unlimited). */
  effectiveRoomCap() {
    if (this.remote?.ok && this.remote.rooms && this.remote.rooms.max > 0) return this.remote.rooms.max;
    return this.roomCap;
  }

  /** Remaining distinct LIVE rooms before hitting the hard 24h ceiling (Infinity when unlimited). */
  remainingRooms() {
    const cap = this.effectiveRoomCap();
    if (cap <= 0) return Infinity;
    const localLeft = Math.max(0, cap - this.distinctRoomsUsed());
    if (this.remote?.ok && typeof this.remote.rooms?.remaining === "number") {
      return Math.min(localLeft, Math.max(0, this.remote.rooms.remaining));
    }
    return localLeft;
  }

  /** Daily rooms an ordinary LIVE may not take: the ones held for Frills Plus and for the regulars. */
  heldRooms() {
    return this.roomCap > 0 ? Math.min(this.roomCap - 1, this.roomReserve + this.regularHold) : 0;
  }

  /** Remaining distinct LIVE rooms available to non-priority traffic after the held ones. */
  availableRooms() {
    if (!this.key) return Infinity;
    const cap = this.effectiveRoomCap();
    if (cap <= 0) return Infinity;
    const now = this.now();
    this.pruneRooms(now);
    if (this.roomExhausted && this.roomPauseUntil > now) return 0;
    return Math.max(0, this.remainingRooms() - this.heldRooms());
  }

  /** Soonest timestamp (ms) when a distinct LIVE room slot is expected to open, or 0 if unknown/available. */
  nextRoomResetAt() {
    const now = this.now();
    this.pruneRooms(now);
    const candidates = [];
    if (this.roomPauseUntil > now) candidates.push(this.roomPauseUntil);
    if (this.remote?.ok && this.remote.rooms?.reset_at) {
      const remoteReset = Date.parse(this.remote.rooms.reset_at);
      if (Number.isFinite(remoteReset) && remoteReset > now) candidates.push(remoteReset);
    }
    const cap = this.effectiveRoomCap();
    if (cap > 0 && this.remainingRooms() <= this.heldRooms() && this.seenRooms.size > 0) {
      let oldest = Infinity;
      for (const at of this.seenRooms.values()) if (at < oldest) oldest = at;
      if (Number.isFinite(oldest) && oldest + EULER_ROOM_WINDOW_MS > now) candidates.push(oldest + EULER_ROOM_WINDOW_MS);
    }
    return candidates.length ? Math.min(...candidates) : 0;
  }

  /** Exports rolling 24h seen numeric roomIds for restart persistence (zero usernames or private data). */
  exportSeenRooms(now = this.now()) {
    this.pruneRooms(now);
    const out = {};
    for (const [id, at] of this.seenRooms) {
      if (/^\d{5,30}$/.test(id) && at > 0 && now - at < EULER_ROOM_WINDOW_MS) out[id] = at;
    }
    return out;
  }

  /** Restores rolling 24h seen numeric roomIds from disk after a relay restart. */
  importSeenRooms(entries, now = this.now()) {
    if (!entries || typeof entries !== "object") return 0;
    let loaded = 0;
    for (const [rawId, rawAt] of Object.entries(entries)) {
      const id = String(rawId ?? "").trim();
      const at = Number(rawAt) || 0;
      if (!/^\d{5,30}$/.test(id) || at <= 0 || now - at >= EULER_ROOM_WINDOW_MS || at > now + 60000) continue;
      const existing = this.seenRooms.get(id);
      this.seenRooms.set(id, existing ? Math.min(existing, at) : at);
      loaded += 1;
    }
    return loaded;
  }

  /** Effective daily cap from Euler's live /rate_limits response if synced, otherwise configured local cap. */
  effectiveCap() {
    return this.remote?.ok && this.remote.day?.max > 0 ? this.remote.day.max : this.cap;
  }

  /** Remaining daily requests before hitting the hard cap (respects synced Euler quota when present). */
  remainingDaily() {
    const cap = this.effectiveCap();
    const localLeft = Math.max(0, cap - this.used);
    if (this.remote?.ok && typeof this.remote.day?.remaining === "number") {
      return Math.min(localLeft, Math.max(0, this.remote.day.remaining));
    }
    return localLeft;
  }

  /** Remaining requests available for new connects after honoring `reserve`. */
  availableBudget() {
    if (!this.key) return Infinity;
    if (this.exhausted) return 0;
    if (this.pauseUntil > this.now()) return 0;
    if (this.remote?.ok && this.remote.hour && this.remote.hour.remaining <= 0) {
      const hourReset = Date.parse(this.remote.hour.reset_at ?? "");
      if (!Number.isFinite(hourReset) || hourReset > this.now()) return 0;
    }
    return Math.max(0, this.remainingDaily() - this.reserve);
  }

  /**
   * Returns `""` when signing is permitted right now, or a specific reason code:
   * - `"hour_limit"` / `"day_budget"` / `"rate_limited"`: request-rate budget blocked
   * - `"room_limit"` / `"room_reserve"` / `"editor_room_guard"`: new distinct LIVE room blocked
   *   (already-seen `roomId`s ALWAYS bypass distinct-room limits so active streams keep reconnecting).
   */
  blockReason({ priority = false, regular = false, roomId = "", editorOnly = false } = {}) {
    if (!this.key) return "";
    const now = this.now();
    // Auto-clear time-bounded request pause once its reset window has elapsed
    if (this.pauseUntil > 0 && now >= this.pauseUntil) {
      this.pauseUntil = 0;
      this.exhausted = false;
      this.pauseReason = "";
      if (!this.remote?.ok) this.used = 0;
    }
    this.pruneRooms(now);

    // 1. Request quota check (minute/hour/day)
    if (this.remote?.ok && this.remote.hour && this.remote.hour.remaining <= 0) {
      const hourReset = Date.parse(this.remote.hour.reset_at ?? "");
      if (!Number.isFinite(hourReset) || hourReset > now) return "hour_limit";
    }
    if (priority) {
      if (this.exhausted && this.pauseUntil > now && this.pauseReason === "rate_limited") return "rate_limited";
      if (this.remainingDaily() <= 0) return "day_budget";
    } else {
      if (this.exhausted || this.pauseUntil > now) return this.pauseReason || "rate_limited";
      if (this.availableBudget() <= 0) return "day_budget";
    }

    // 2. Distinct LIVE rooms per rolling 24h check
    //    Reconnecting an already-seen roomId uses 0 new distinct rooms on Euler, so always let it through!
    const cleanRoom = String(roomId ?? "").trim();
    if (cleanRoom && this.seenRooms.has(cleanRoom)) return "";
    if (this.roomExhausted && this.roomPauseUntil > now) return "room_limit";
    const roomCap = this.effectiveRoomCap();
    if (roomCap > 0) {
      const remRooms = this.remainingRooms();
      if (remRooms <= 0) return "room_limit";
      if (!priority && remRooms <= (regular ? this.roomReserve : this.heldRooms())) return "room_reserve"; // (a regular may not take the rooms Frills Plus paid for)
      if (!priority && editorOnly && this.editorRoomCutoff > 0 && remRooms <= Math.max(this.heldRooms(), this.editorRoomCutoff)) {
        return "editor_room_guard";
      }
    }
    return "";
  }

  /** True when this relay is allowed to open a new Euler-signed WebSocket connection right now. Priority users may use reserved buffers, and already-seen roomIds bypass distinct-room caps. */
  canSign(info = {}) {
    return this.blockReason(info) === "";
  }

  /** Safe per-minute signing rate (75% of Euler's synced minute cap, defaulting to 45/min on Euler Free). */
  safeSignPerMinute() {
    if (!this.key) return 0;
    const remoteMin = this.remote?.ok && this.remote.minute?.max > 0 ? this.remote.minute.max : 60;
    return Math.max(10, Math.floor(remoteMin * 0.75));
  }

  /** Next reset timestamp (ms) reported by Euler, or 0 if unknown. */
  nextResetAt() {
    const candidates = [this.pauseUntil];
    if (this.remote?.ok) {
      const hr = Date.parse(this.remote.hour?.reset_at ?? "");
      const dy = Date.parse(this.remote.day?.reset_at ?? "");
      if (this.remote.hour?.remaining <= 0 && Number.isFinite(hr)) candidates.push(hr);
      if (this.remote.day?.remaining <= this.reserve && Number.isFinite(dy)) candidates.push(dy);
    }
    const valid = candidates.filter((t) => Number.isFinite(t) && t > this.now());
    return valid.length ? Math.min(...valid) : 0;
  }

  /** Queries Euler Stream's `/accounts/me/rate_limits` for the single configured key and updates pause/quota state without wiping an active distinct-room 429 pause. */
  async syncRemoteLimits({ fetchImpl = globalThis.fetch?.bind(globalThis), url = EULER_RATE_LIMITS_URL } = {}) {
    if (!this.key || typeof fetchImpl !== "function") return null;
    try {
      const res = await fetchImpl(url, { method: "GET", headers: { "x-api-key": this.key, accept: "application/json" } });
      if (!res.ok) {
        this.remote = { ok: false, status: res.status, syncedAt: this.now() };
        return this.quotaSummary();
      }
      const body = await res.json().catch(() => null);
      if (!body || typeof body !== "object") {
        this.remote = { ok: false, status: 502, syncedAt: this.now() };
        return this.quotaSummary();
      }
      const day = parseEulerBucket(body.day);
      const hour = parseEulerBucket(body.hour);
      const minute = parseEulerBucket(body.minute);
      let rooms = parseEulerBucket(body.distinct_rooms ?? body.distinctRooms ?? body.rooms);
      // The default answer only counts requests. Euler keeps the distinct-rooms count (the "43 / 100" on its dashboard) in its own list, `?type=ROOMS`.
      let roomsNote = "";
      if (!rooms && this.roomCap > 0) {
        const asked = await this.fetchRemoteRooms({ fetchImpl, url });
        rooms = asked.bucket ?? null;
        roomsNote = asked.note ?? "";
      }
      const now = this.now();
      const prevDayRemaining = this.remote?.ok ? this.remote.day?.remaining : null;
      this.remote = { ok: true, day, hour, minute, ...(rooms ? { rooms } : {}), ...(roomsNote ? { roomsNote } : {}), syncedAt: now };
      if (day && day.max > 0) {
        this.used = Math.max(0, Math.min(day.max, day.max - day.remaining));
        const dayExhausted = day.remaining <= this.reserve;
        const hourExhausted = Boolean(hour && hour.remaining <= 0);
        if (dayExhausted || hourExhausted) {
          this.exhausted = true;
          this.pauseReason = hourExhausted ? "hour_limit" : "day_budget";
          const resetMs = Date.parse((hourExhausted ? hour?.reset_at : day?.reset_at) ?? "");
          this.pauseUntil = Number.isFinite(resetMs) && resetMs > now ? resetMs : now + 15 * 60 * 1000;
          this.onBudgetPause?.({ reason: this.pauseReason, pauseUntil: this.pauseUntil });
        } else {
          // Never prematurely clear an active minute/burst 429 cooldown unless Euler's daily counter actually reset upward.
          const resetUpward = typeof prevDayRemaining === "number" && day.remaining > prevDayRemaining;
          if (this.pauseReason !== "rate_limited" || this.pauseUntil <= now || resetUpward) {
            this.exhausted = false;
            this.pauseUntil = 0;
            this.pauseReason = "";
          }
        }
      }
      // Only update distinct-room exhaustion if Euler explicitly includes a distinct_rooms bucket; never clear a live room 429 from request counters alone.
      if (rooms && rooms.max > 0) {
        if (rooms.remaining <= 0) {
          this.roomExhausted = true;
          const rMs = Date.parse(rooms.reset_at ?? "");
          this.roomPauseUntil = Number.isFinite(rMs) && rMs > now ? rMs : now + 15 * 60 * 1000;
        } else {
          this.roomExhausted = false;
          this.roomPauseUntil = 0;
        }
      }
    } catch {
      this.remote = { ok: false, status: 0, syncedAt: this.now() };
    }
    return this.quotaSummary();
  }

  /**
   * Asks Euler for its own distinct-LIVE-rooms count (`GET …/rate_limits?type=ROOMS`; the same `{ day: { max, remaining, reset_at } }` shape as the request counters).
   * Returns `{ bucket }` when it can be trusted, or `{ note }` saying why not, which is shown in the relay's numbers so a wrong guess is easy to see.
   * Only a list whose size is the room limit we expect (the configured one, or Euler's 100 for Community) is believed: if `ROOMS` turned out to mean something else
   * (a different counter with another size), it is ignored and the relay's own list stays in use. It never throws.
   */
  async fetchRemoteRooms({ fetchImpl = globalThis.fetch?.bind(globalThis), url = EULER_RATE_LIMITS_URL } = {}) {
    if (!this.key || typeof fetchImpl !== "function") return { note: "not asked" };
    try {
      const res = await fetchImpl(`${url}${url.includes("?") ? "&" : "?"}type=ROOMS`, { method: "GET", headers: { "x-api-key": this.key, accept: "application/json" } });
      if (!res.ok) return { note: `Euler answered ${res.status}` };
      const body = await res.json().catch(() => null);
      const bucket = parseEulerBucket(body?.day ?? body?.distinct_rooms ?? body?.distinctRooms ?? body?.rooms);
      if (!bucket || !(bucket.max > 0)) return { note: "no room count in the answer" };
      if (bucket.max !== this.roomCap && bucket.max !== EULER_DEFAULT_ROOM_CAP) return { note: `ignored: its size is ${bucket.max}, not ${this.roomCap}` };
      return { bucket };
    } catch {
      return { note: "Euler could not be reached" };
    }
  }

  /** Resets local daily request & distinct-room counters and clears any budget pauses (e.g. after Euler's daily quota resets). */
  refillKey() {
    if (!this.key) return false;
    this.used = 0;
    this.exhausted = false;
    this.pauseUntil = 0;
    this.pauseReason = "";
    this.roomExhausted = false;
    this.roomPauseUntil = 0;
    this.seenRooms.clear();
    return true;
  }

  /**
   * Called when Euler reports HTTP 429 rate-limit despite local tracking (debounced to avoid log/pause storms).
   * Parses `SignatureRateLimitError` (`retryAfter`, `resetTime`, server message) and distinguishes Euler's
   * `Distinct LIVE rooms per day` cap from request-rate limits so already-seen LIVE rooms keep reconnecting.
   */
  limitHit(info = null) {
    this.note();
    this.metrics.rateLimited += 1;
    if (!this.key) return null;
    const now = this.now();
    this.pruneRooms(now);
    const err = info && typeof info === "object" && "error" in info ? info.error : info;
    const roomId = String(info?.roomId ?? "").trim();
    const msg = String(err?.message ?? info?.reason ?? "");
    const retryAfterMs = Math.max(0, Number(err?.retryAfter) || 0);
    const resetTimeMs = Number(err?.resetTime) || 0;
    const headerResetAt =
      resetTimeMs > now && resetTimeMs - now <= EULER_ROOM_WINDOW_MS + 60000
        ? resetTimeMs
        : retryAfterMs > 0 && retryAfterMs <= EULER_ROOM_WINDOW_MS
          ? now + retryAfterMs
          : 0;

    const explicitRoomLimit = /\bdistinct\b|\bunique\s+rooms?\b|\brooms?\s+per\s+day\b|\broom[_\s-]?limit\b/i.test(msg);
    const remoteRequestsHealthy =
      Boolean(this.remote?.ok) &&
      now - (this.remote.syncedAt ?? 0) <= 15 * 60 * 1000 &&
      (this.remote.day?.remaining ?? 0) > 50 &&
      (this.remote.hour?.remaining ?? 99) > 20 &&
      (this.remote.minute?.remaining ?? 99) > 5;
    const inferredRoomLimit =
      remoteRequestsHealthy &&
      !this.hasSeenRoom(roomId) &&
      (headerResetAt === 0 || headerResetAt - now > 10 * 60 * 1000);

    if (explicitRoomLimit || inferredRoomLimit) {
      if (now - this.lastRoomLimitAt < 5000) return { action: "room_paused", pauseUntil: this.roomPauseUntil };
      this.lastRoomLimitAt = now;
      this.roomExhausted = true;
      const roomReset = headerResetAt
        ? Math.min(headerResetAt, now + 60 * 60 * 1000)
        : this.nextRoomResetAt() > now
          ? Math.min(this.nextRoomResetAt(), now + 30 * 60 * 1000)
          : now + 15 * 60 * 1000;
      this.roomPauseUntil = roomReset;
      this.onBudgetPause?.({ reason: "room_limit", pauseUntil: this.roomPauseUntil });
      return { action: "room_paused", pauseUntil: this.roomPauseUntil };
    }

    if (now - this.lastLimitActionAt < 5000) return null;
    this.lastLimitActionAt = now;
    this.exhausted = true;
    this.pauseReason = "rate_limited";
    this.pauseUntil = headerResetAt || this.nextResetAt() || now + 5 * 60 * 1000;
    this.onBudgetPause?.({ reason: "rate_limited", pauseUntil: this.pauseUntil });
    return { action: "paused", pauseUntil: this.pauseUntil };
  }

  /** Records one signed TikTok WebSocket connection (tracks Euler daily/room counters only when not routed via TikTools). */
  use({ reconnect = false, roomId = "", tiktoolsOnly = false } = {}) {
    const now = this.now();
    this.uses.push(now);
    if (this.uses.length > 5000) this.uses.shift();
    if (reconnect) this.metrics.reconnects += 1;
    else this.metrics.liveConnects += 1;
    if (!this.key || tiktoolsOnly) return;
    this.pruneRooms(now);
    const cleanRoom = String(roomId ?? "").trim();
    const wasNewRoom = Boolean(cleanRoom && !this.seenRooms.has(cleanRoom));
    if (wasNewRoom) this.seenRooms.set(cleanRoom, now);
    this.used += 1;
    this.totalUsed += 1;
    if (this.remote?.ok && this.remote.day && this.remote.day.remaining > 0) {
      this.remote.day.remaining = Math.max(0, this.remote.day.remaining - 1);
    }
    if (this.remote?.ok && this.remote.hour && this.remote.hour.remaining > 0) {
      this.remote.hour.remaining = Math.max(0, this.remote.hour.remaining - 1);
    }
    if (wasNewRoom && this.remote?.ok && this.remote.rooms && this.remote.rooms.remaining > 0) {
      this.remote.rooms.remaining = Math.max(0, this.remote.rooms.remaining - 1);
    }
    if (this.remainingDaily() <= this.reserve) {
      this.exhausted = true;
      this.pauseReason = "day_budget";
      const resetAt = this.nextResetAt();
      this.pauseUntil = resetAt || now + 15 * 60 * 1000;
      this.onBudgetPause?.({ reason: "day_budget", pauseUntil: this.pauseUntil });
    } else if (wasNewRoom && this.effectiveRoomCap() > 0 && this.availableRooms() <= 0) {
      const rem = this.remainingRooms();
      this.onBudgetPause?.({ reason: rem <= 0 ? "room_limit" : "room_reserve", pauseUntil: this.nextRoomResetAt() });
    }
  }

  usedIn(windowMs) { const from = this.now() - windowMs; return this.uses.filter((t) => t >= from).length; }

  /** Safe telemetry summary for the single compliant Euler key (never exposes the raw API key). */
  quotaSummary() {
    if (!this.key) return null;
    const cap = this.effectiveCap();
    const remaining = this.remainingDaily();
    const available = this.availableBudget();
    const roomCap = this.effectiveRoomCap();
    const roomsUsed = this.distinctRoomsUsed();
    const roomsRemaining = roomCap > 0 ? this.remainingRooms() : null;
    const roomsAvailable = roomCap > 0 ? this.availableRooms() : null;
    const roomResetAt = this.nextRoomResetAt();
    const block = this.blockReason();
    const reqPaused = block === "day_budget" || block === "hour_limit" || block === "rate_limited";
    const roomPaused = block === "room_limit" || block === "room_reserve";
    const state = reqPaused
      ? (remaining <= 0 || block === "rate_limited" || block === "hour_limit" ? "exhausted" : "reserved")
      : roomPaused
        ? (block === "room_limit" ? "rooms_exhausted" : "rooms_reserved")
        : "active";
    const resetAt = this.nextResetAt();
    return {
      mode: "single",
      configured: true,
      state,
      used: this.used,
      totalUsed: this.totalUsed,
      cap,
      reserve: this.reserve,
      remaining,
      available,
      resetAt: resetAt ? new Date(resetAt).toISOString() : (this.remote?.day?.reset_at ?? null),
      rooms: {
        // where the count comes from: "euler" (Euler's own number, the one that decides) or "relay" (this relay's own list of the rooms it signed, an estimate)
        source: this.roomsFromEuler() ? "euler" : "relay",
        used: roomsUsed,
        cap: roomCap,
        reserve: this.heldRooms(),
        editorCutoff: this.editorRoomCutoff,
        remaining: roomsRemaining,
        available: roomsAvailable,
        exhausted: roomPaused,
        resetAt: roomResetAt ? new Date(roomResetAt).toISOString() : null,
      },
      remote: this.remote ?? null,
      metrics: { ...this.metrics },
    };
  }

  /** Compatibility alias returning the single-account summary in the legacy `pool` shape for older monitors. */
  poolSummary() {
    const q = this.quotaSummary();
    if (!q) return null;
    return {
      mode: "single",
      activeSlot: q.state === "active" ? 1 : null,
      cap: q.cap,
      reserve: q.reserve,
      configuredCount: 1,
      exhaustedCount: q.state === "active" ? 0 : 1,
      totalRemainingRequests: q.available,
      rooms: q.rooms,
      metrics: q.metrics,
      accounts: [
        {
          slot: 1,
          label: "Primary Euler Account",
          configured: true,
          active: q.state === "active",
          exhausted: q.state !== "active",
          state: q.state,
          used: q.used,
          totalUsed: q.totalUsed,
          cap: q.cap,
          reserve: q.reserve,
          remaining: q.remaining,
          available: q.available,
          resetAt: q.resetAt,
          rooms: q.rooms,
          remote: q.remote,
        },
      ],
    };
  }
}

/** Everything the page and the alerts need. `device` (processor, memory) is added only for someone on the device itself. */
export function snapshot({ stats, startedAt, now, version, features, signing, tiktools = null, guest = null, estimate, streams = null, overlays = null, rare = null, alertAt = ALERT_AT, device = null, roster = null, regulars = null, ownerLogin = false, keyed = null, actions = null }) {
  const free = Math.max(0, stats.max - stats.used);
  const quota = typeof signing.quotaSummary === "function" ? signing.quotaSummary() : null;
  const pool = typeof signing.poolSummary === "function" ? signing.poolSummary() : null;
  const metrics = signing.metrics ? { ...signing.metrics } : null;
  return {
    ok: true, name: "frills-relay", version, features, slots: stats,
    free, level: level(stats, alertAt), alertAt, uptimeS: Math.max(0, Math.round((now - startedAt) / 1000)),
    signing: {
      busyRecently: signing.recent(),
      busy: signing.recent(2 * 60 * 1000) > 0,
      ...(signing.usedIn ? { connectsHour: signing.usedIn(3600000), connectsDay: signing.usedIn(86400000) } : {}),
      ...(keyed === null ? {} : { key: keyed }),
      ...(metrics ? { metrics } : {}),
      ...(quota ? { quota } : {}),
      ...(pool ? { pool } : {}),
      ...(tiktools ? { tiktools } : {}),
      ...(guest ? { guest } : {}),
    },
    capacity: estimate,
    // the pages listening right now, the most one internet address may hold, how many pages were turned away because of it (and how long ago the last was),
    // and how many came back and replaced their own earlier stream; only counts, like everything else here
    ...(streams ? { streams } : {}),
    ...(overlays ? { overlays } : {}), // how many open pages are using each overlay right now (counts only, no account names)
    ...(rare ? { rare } : {}), // battles, subs, Super Fans and boxes seen since the start (numbers only), to learn which alerts are worth making
    ...(device ? { device } : {}),
    ...(regulars ? { regulars } : {}), // (names too: the same rule)
    ...(roster ? { roster } : {}), // the names: only for the owner (on the device, or with the owner's password), like `device`
    ...(ownerLogin ? { ownerLogin: true } : {}), // says only that an owner password exists, so the page can offer the box for it
    ...(actions ? { actions } : {}), // what the owner may do from the page (only when the owner's password was sent and is right)
  };
}

/** The device's own numbers, for the page that is opened on the device itself. */
export function deviceFacts(cpuFraction) {
  const mem = process.memoryUsage();
  return {
    cores: os.cpus().length || 1,
    memoryTotalMB: Math.round(os.totalmem() / 1e6),
    memoryFreeMB: Math.round(os.freemem() / 1e6),
    relayMemoryMB: Math.round(mem.rss / 1e6),
    relayCpuPercent: Math.round(cpuFraction * 1000) / 10,
    node: process.version,
  };
}

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const span = (s) => { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };

/**
 * Hallmark ("Hum tuned for Frills") self-contained relay health & command console.
 * Uses Frills' exact OKLCH tokens (cream paper, cool near-black ink, pear/sky/coral/mint/lavender accents),
 * Frilly SVG mascot, tabular mono numerals, filterable live roster, Euler Leak Shield card, and 5s auto-refresh.
 * Zero external requests (fits strict `default-src 'none'` CSP).
 */
export function statusPage(s) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Frills relay: ${esc(s.free)} spots free</title><meta name="robots" content="noindex">
<style>
/*! Hallmark · genre: playful · theme: Hum (tuned for Frills) · enrichment: Tier-B SVG Frilly */
:root{
  --color-paper:#f8f5ec;--color-paper:oklch(97% 0.012 95);
  --color-paper-2:#efeae0;--color-paper-2:oklch(94% 0.016 95);
  --color-paper-3:#e6e0d2;--color-paper-3:oklch(91% 0.020 95);
  --color-rule:#d5cec0;--color-rule:oklch(82% 0.024 90);
  --color-rule-2:#9f9888;--color-rule-2:oklch(64% 0.022 90);
  --color-ink:#1a1c22;--color-ink:oklch(20% 0.012 250);
  --color-ink-2:#545863;--color-ink-2:oklch(40% 0.014 250);
  --color-accent:#e6dc3a;--color-accent:oklch(86% 0.18 95);
  --color-accent-deep:#9a8920;--color-accent-deep:oklch(62% 0.15 85);
  --color-accent-tint:#f5f0c8;--color-accent-tint:oklch(93% 0.07 95);
  --color-accent-ink:var(--color-ink);
  --color-accent-2:#3f9be8;--color-accent-2:oklch(66% 0.18 235);
  --color-accent-2-tint:#e4eff9;--color-accent-2-tint:oklch(93% 0.035 235);
  --color-accent-3:#e65558;--color-accent-3:oklch(68% 0.24 18);
  --color-accent-3-tint:#fae7e7;--color-accent-3-tint:oklch(93% 0.04 18);
  --color-mint:#5cc98a;--color-mint:oklch(80% 0.16 150);
  --color-mint-tint:#e2f4e9;--color-mint-tint:oklch(93% 0.05 150);
  --color-lavender-tint:#eee6f9;--color-lavender-tint:oklch(93% 0.04 305);
  --color-ink-cast:oklch(20% 0.012 250 / 0.22);
  --color-focus:oklch(48% 0.20 265);
  --color-error:#a5222d;--color-error:oklch(50% 0.20 25);
  --color-success:#28734d;--color-success:oklch(46% 0.10 155);
  --color-warn:#b8860b;--color-warn:oklch(74% 0.15 85);
  --font-body:"Plus Jakarta Sans",ui-rounded,system-ui,-apple-system,"Segoe UI",sans-serif;
  --font-mono:"JetBrains Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --radius-sm:10px;--radius-card:20px;--radius-chunk:26px;--radius-pill:999px;
  --ease-out:cubic-bezier(0.16,1,0.3,1);
}
*{box-sizing:border-box}
html,body{overflow-x:clip}
body{margin:0;background:var(--color-paper);color:var(--color-ink);font:15px/1.5 var(--font-body);padding:clamp(16px,3vw,28px) clamp(12px,3vw,24px) 64px;-webkit-font-smoothing:antialiased}
main{max-width:1040px;margin:0 auto;display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-width:0}
[hidden]{display:none!important}
.mono{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.num-tab{font-variant-numeric:tabular-nums}

/* Top bar with Frilly mascot */
.topbar{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:12px 18px;border:2px solid var(--color-ink);border-radius:var(--radius-card);background:var(--color-paper-2);box-shadow:0 4px 0 var(--color-ink-cast);min-width:0}
.brand{display:flex;align-items:center;gap:12px;min-width:0}
.frilly{width:46px;height:46px;flex:none;animation:bob 3.6s ease-in-out infinite}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
.brand h1{margin:0;font-size:clamp(1.2rem,2.4vw,1.5rem);font-weight:800;letter-spacing:-0.025em;line-height:1.15;display:flex;align-items:center;gap:8px;flex-wrap:wrap;overflow-wrap:anywhere;min-width:0}
.ver{display:inline-flex;align-items:center;padding:2px 9px;border-radius:var(--radius-pill);border:1.5px solid var(--color-ink);background:var(--color-accent-tint);font:700 0.72rem/1.3 var(--font-mono);letter-spacing:0.02em;white-space:nowrap}
.sub{margin:2px 0 0;color:var(--color-ink-2);font-size:0.84rem}
.live-badge{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:var(--radius-pill);border:1.5px solid var(--color-ink);background:var(--color-paper);font:700 0.76rem/1 var(--font-mono);color:var(--color-ink);white-space:nowrap}
.dot{width:9px;height:9px;border-radius:50%;background:var(--color-success);box-shadow:0 0 0 3px var(--color-mint-tint);animation:pulse 2.2s ease-in-out infinite}
[data-level="low"] .dot{background:var(--color-warn);box-shadow:0 0 0 3px var(--color-accent-tint)}
[data-level="full"] .dot{background:var(--color-error);box-shadow:0 0 0 3px var(--color-accent-3-tint)}
@keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.55;transform:scale(.88)}}

/* Alert banner */
.banner{display:none;padding:12px 16px;border-radius:var(--radius-card);border:2px solid var(--color-ink);background:var(--color-error);color:var(--color-paper);font-weight:800;box-shadow:0 4px 0 var(--color-ink-cast)}
.banner[data-on="true"]{display:flex;align-items:center;gap:10px}

/* Hero capacity card */
.hero{position:relative;overflow:hidden;border:2px solid var(--color-ink);border-radius:var(--radius-chunk);background:var(--color-paper);padding:22px;box-shadow:0 6px 0 var(--color-ink);display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:20px;align-items:center;min-width:0}
.hero::before{content:"";position:absolute;top:0;left:0;right:0;height:6px;background:var(--color-mint)}
[data-level="low"] .hero::before{background:var(--color-accent)}
[data-level="full"] .hero::before{background:var(--color-accent-3)}
.kicker{font:800 0.72rem/1 var(--font-mono);text-transform:uppercase;letter-spacing:0.08em;color:var(--color-ink-2);margin:0 0 6px}
.hero-num-row{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.num{font-size:clamp(3.2rem,6vw,4.6rem);font-weight:800;line-height:.95;letter-spacing:-0.04em;font-variant-numeric:tabular-nums}
.of{color:var(--color-ink-2);font-size:1.05rem;font-weight:600}
.state{margin:8px 0 14px;font-weight:700;font-size:0.98rem;color:var(--color-ink)}
.bar{height:14px;border-radius:var(--radius-pill);background:var(--color-paper-3);border:1.5px solid var(--color-ink);overflow:hidden}
.bar i{display:block;height:100%;width:0;border-radius:var(--radius-pill);background:var(--color-success);transition:width .5s var(--ease-out)}
[data-level="low"] .bar i{background:var(--color-warn)}
[data-level="full"] .bar i{background:var(--color-error)}
.hero-side{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;min-width:0}
.mini{border:1.5px solid var(--color-rule-2);border-radius:16px;padding:12px 13px;background:var(--color-paper-2);display:grid;gap:3px;align-content:start;min-width:0}
.mini b{font-size:1.45rem;font-weight:800;line-height:1.05;letter-spacing:-0.02em;font-variant-numeric:tabular-nums}
.mini span{font-size:0.78rem;color:var(--color-ink-2);font-weight:600}

/* Telemetry strip */
.bento{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;min-width:0}
.card{border:2px solid var(--color-rule-2);border-radius:var(--radius-card);padding:15px 16px;background:var(--color-paper);min-width:0;max-width:100%}
.card--ink{border-color:var(--color-ink);box-shadow:0 4px 0 var(--color-ink-cast)}
.card--mint{border-color:var(--color-ink);background:linear-gradient(180deg,var(--color-mint-tint) 0%,var(--color-paper) 56%);box-shadow:0 4px 0 var(--color-ink-cast)}
.card--lav{border-color:var(--color-ink);background:linear-gradient(180deg,var(--color-lavender-tint) 0%,var(--color-paper) 70%);box-shadow:0 4px 0 var(--color-ink-cast)}
.card--sky{border-color:var(--color-rule-2);background:var(--color-paper-2)}
.card__label{display:block;font:800 0.7rem/1.1 var(--font-mono);text-transform:uppercase;letter-spacing:0.06em;color:var(--color-ink-2);margin-bottom:6px}
.card b.val{display:block;font-size:1.2rem;font-weight:800;line-height:1.25;letter-spacing:-0.015em;font-variant-numeric:tabular-nums;word-break:break-word}
.card .hint{display:block;margin-top:4px;color:var(--color-ink-2);font-size:0.82rem;line-height:1.4}
.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.card-head h2{margin:0;font-size:1.1rem;font-weight:800;letter-spacing:-0.015em;overflow-wrap:anywhere;min-width:0}
.note{margin:4px 0 0;color:var(--color-ink-2);font-size:0.85rem;line-height:1.45}

/* Active overlays strip & per-account badges */
.ov-bar{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;padding:14px 16px;border-color:var(--color-ink);background:var(--color-paper-2)}
.ov-bar .card__label{margin:0}
.ov-list{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}
.ov-tag{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:var(--radius-pill);border:1.5px solid var(--color-ink);background:var(--color-accent-2-tint);color:var(--color-ink);font:700 0.74rem/1.25 var(--font-body);white-space:nowrap}
.ov-tag[data-k="chat"],.ov-tag[data-k="matcha"]{background:var(--color-mint-tint)}
.ov-tag[data-k="alerts"]{background:var(--color-accent-tint)}
.ov-tag[data-ed="true"]{background:var(--color-paper);border-style:dashed;border-color:var(--color-rule-2);color:var(--color-ink-2)}
.ov-tag[data-legacy="true"]{background:var(--color-paper);border-color:var(--color-rule-2);color:var(--color-ink-2)}
.ov-n{font:800 0.7rem/1.1 var(--font-mono);font-variant-numeric:tabular-nums;padding:1px 6px;border-radius:var(--radius-pill);background:var(--color-paper);border:1px solid var(--color-rule-2);color:var(--color-ink)}
.ov-cell{min-width:130px;max-width:260px}
.ov-none{color:var(--color-ink-2);font-family:var(--font-mono)}

/* Euler panel */
.euler-bar{height:10px;border-radius:var(--radius-pill);background:var(--color-paper-3);border:1.5px solid var(--color-ink);overflow:hidden;margin:10px 0 12px}
.euler-bar i{display:block;height:100%;width:0;background:var(--color-success);transition:width .4s var(--ease-out)}
.euler-bar[data-level="low"] i{background:var(--color-warn)}
.euler-bar[data-level="full"] i{background:var(--color-error)}
.euler-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:10px 0 12px;min-width:0}
.metric{border:1.5px solid var(--color-rule-2);border-radius:14px;padding:11px 13px;background:var(--color-paper);display:grid;gap:2px;min-width:0}
.metric b{font-size:1.15rem;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-0.015em}
.metric span{font-size:0.78rem;color:var(--color-ink-2)}

/* Buttons & Inputs (Hallmark tactile) */
button{font:700 0.86rem/1 var(--font-body);color:var(--color-accent-ink);border:2px solid var(--color-ink);border-radius:var(--radius-pill);background:var(--color-accent);padding:10px 16px;min-height:44px;cursor:pointer;white-space:nowrap;box-shadow:0 3px 0 var(--color-ink);outline:3px solid transparent;outline-offset:2px;transition:transform 110ms var(--ease-out),box-shadow 110ms var(--ease-out),background-color 120ms}
button:active:not(:disabled){transform:translateY(2px);box-shadow:0 1px 0 var(--color-ink)}
button:disabled{opacity:.5;cursor:not-allowed;box-shadow:none}
button.btn-soft{background:var(--color-paper);color:var(--color-ink)}
button.btn-coral{background:var(--color-accent-3-tint);color:var(--color-error)}
button:focus-visible,input:focus-visible{outline:3px solid var(--color-focus);outline-offset:2px}
input[type=number],input[type=password],input[type=search]{font:inherit;font-size:0.92rem;color:var(--color-ink);background:var(--color-paper);border:2px solid var(--color-ink);border-radius:12px;padding:8px 12px;min-height:44px;outline:3px solid transparent;outline-offset:2px}
input[type=number]{width:5.2rem;text-align:center;font-family:var(--font-mono);font-weight:700}
.ownrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}
.ownrow input{flex:1 1 13rem;min-width:0}

/* Who is connected table + filters */
.dev{display:none}.dev[data-on="true"]{display:block}
.who-tools{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:10px 0 12px}
.reg-wrap{margin-top:12px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{position:relative;min-height:34px;padding:6px 12px;font-size:0.78rem;font-weight:800;border-width:1.5px;background:var(--color-paper-2);color:var(--color-ink);box-shadow:none;white-space:nowrap}
.chip::before{content:"";position:absolute;inset:-6px 0}
.chip[data-on="true"]{background:var(--color-ink);color:var(--color-paper);border-color:var(--color-ink)}
.who-search{flex:0 1 16rem;min-height:40px;padding:6px 12px;font-size:0.84rem;border-width:1.5px}
.wrap{overflow-x:auto;max-width:100%;border:1.5px solid var(--color-rule);border-radius:14px;background:var(--color-paper);-webkit-overflow-scrolling:touch}
table{border-collapse:collapse;width:100%;font-size:0.88rem}
thead th{text-align:left;background:var(--color-paper-2);color:var(--color-ink-2);font:800 0.7rem/1.2 var(--font-mono);text-transform:uppercase;letter-spacing:0.06em;padding:10px 12px;border-bottom:2px solid var(--color-ink);white-space:nowrap}
tbody td{padding:11px 12px;border-bottom:1px solid var(--color-rule);vertical-align:top}
tbody tr:last-child td{border-bottom:none}
td.num-col{font-family:var(--font-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
td a{font-weight:800;color:var(--color-ink);text-decoration:none;border-bottom:1.5px solid var(--color-accent-2);white-space:nowrap}
@media(hover:hover){
  button:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 4px 0 var(--color-ink)}
  .chip:hover:not(:disabled){transform:none;box-shadow:none;background:var(--color-paper-3)}
  .chip[data-on="true"]:hover:not(:disabled){background:var(--color-ink);color:var(--color-paper)}
  tbody tr:hover{background:var(--color-paper-2)}
  td a:hover{color:var(--color-accent-2)}
}
.pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:var(--radius-pill);border:1.5px solid var(--color-ink);font-weight:800;font-size:0.76rem;line-height:1.2;white-space:nowrap}
.pill[data-s="live"]{background:var(--color-accent);color:var(--color-accent-ink)}
.pill[data-s="live"]::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--color-success)}
.pill[data-s="wait"]{background:var(--color-paper-2);border-color:var(--color-rule-2);color:var(--color-ink)}
.pill[data-s="err"]{background:var(--color-accent-3-tint);border-color:var(--color-error);color:var(--color-error)}
.pill[data-s="gone"]{background:transparent;border-style:dashed;border-color:var(--color-rule-2);color:var(--color-ink-2)}
.vip{display:inline-flex;align-items:center;padding:1px 6px;border-radius:var(--radius-pill);border:1.5px solid var(--color-ink);background:var(--color-accent-tint);font:800 0.65rem/1.3 var(--font-mono)}
.acct-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.st-sub{margin-top:4px;font-size:0.76rem;line-height:1.35;color:var(--color-ink-2);max-width:290px;word-break:break-word}
.st-sub[data-err="true"]{color:var(--color-error);font-weight:700}

/* Bottom dock (Alarm + Owner/Device) */
.dock{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start;min-width:0}
.dock-stack{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;min-width:0}
.alarm{border:2px dashed var(--color-rule-2);border-radius:var(--radius-card);padding:16px;background:var(--color-paper-2);min-width:0}
.alarm label{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-weight:700;font-size:0.9rem}
.who-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:10px}
.q-pill{display:inline-flex;align-items:center;padding:4px 10px;border-radius:var(--radius-pill);border:1.5px solid var(--color-ink);font:800 0.72rem/1 var(--font-mono);background:var(--color-paper);white-space:nowrap}
.q-pill[data-state="active"]{background:var(--color-mint-tint);color:var(--color-success);border-color:var(--color-success)}
.q-pill[data-state="reserved"],.q-pill[data-state="exhausted"],.q-pill[data-state="rooms_reserved"],.q-pill[data-state="rooms_exhausted"]{background:var(--color-accent-3-tint);color:var(--color-error);border-color:var(--color-error)}

@media(max-width:860px){
  .hero{grid-template-columns:minmax(0,1fr)}
  .bento,.euler-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .dock{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:780px){
  .wrap{overflow-x:visible;border:none;border-radius:0;background:transparent}
  .who-table,.who-table tbody{display:block;width:100%}
  .who-table thead{display:none}
  .who-table tbody{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
  .who-table tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 10px;padding:12px 14px;border:1.5px solid var(--color-rule-2);border-radius:14px;background:var(--color-paper)}
  .who-table tbody td{display:block;padding:0;border:none;min-width:0}
  .who-table td.who-acct,.who-table td.who-stat,.who-table td.ov-cell,.who-table td.who-act{grid-column:1 / -1}
  .who-table td.ov-cell{min-width:0;max-width:none}
  .who-table td.who-act{padding-top:6px;border-top:1px solid var(--color-rule);font-size:0.8rem;color:var(--color-ink-2)}
  .who-table td[data-label]::before{content:attr(data-label);display:block;font:800 0.64rem/1.1 var(--font-mono);text-transform:uppercase;letter-spacing:0.06em;color:var(--color-ink-2);margin-bottom:3px}
  .who-table .st-sub{max-width:none}
}
@media(max-width:520px){
  .hero-side{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
  .mini{padding:9px 10px}.mini b{font-size:1.15rem}
  .bento,.euler-grid{grid-template-columns:minmax(0,1fr)}
  .who-search{flex:1 1 100%;width:100%}
}
@media(prefers-reduced-motion:reduce){
  .frilly,.dot{animation:none}
  *{transition:none!important}
}
</style></head>
<body><main data-level="${esc(s.level)}" id="app">
<header class="topbar">
  <div class="brand">
    <svg class="frilly" viewBox="0 0 120 120" width="46" height="46" aria-hidden="true" focusable="false"><path d="M26 78 19 101 47 80Z" fill="var(--color-accent)" stroke="var(--color-ink)" stroke-width="3.4" stroke-linejoin="round"/><path d="M40 12H80A28 28 0 0 1 108 40V74A8 8 0 0 1 92 74A8 8 0 0 1 76 74A8 8 0 0 1 60 74A8 8 0 0 1 44 74A8 8 0 0 1 28 74A8 8 0 0 1 12 74V40A28 28 0 0 1 40 12Z" fill="var(--color-accent)" stroke="var(--color-ink)" stroke-width="3.4" stroke-linejoin="round"/><path d="M24 66H96" fill="none" stroke="var(--color-accent-deep)" stroke-width="2.4" stroke-dasharray="4 5" stroke-linecap="round"/><circle cx="46" cy="44" r="5.2" fill="var(--color-ink)"/><circle cx="74" cy="44" r="5.2" fill="var(--color-ink)"/><circle cx="47.9" cy="42.1" r="1.7" fill="var(--color-paper)"/><circle cx="75.9" cy="42.1" r="1.7" fill="var(--color-paper)"/><ellipse cx="34" cy="56" rx="7" ry="4.2" fill="var(--color-accent-3)" opacity="0.7"/><ellipse cx="86" cy="56" rx="7" ry="4.2" fill="var(--color-accent-3)" opacity="0.7"/><path d="M53 55q7 7 14 0" fill="none" stroke="var(--color-ink)" stroke-width="3" stroke-linecap="round"/></svg>
    <div>
      <h1>Frills relay <span class="ver">v${esc(s.version)}</span></h1>
      <p class="sub" id="sub">Version ${esc(s.version)}. Refreshes every 5 seconds automatically.</p>
    </div>
  </div>
  <span class="live-badge"><i class="dot" aria-hidden="true"></i><span id="pulse-text">Live · 5s poll</span></span>
</header>

<div class="banner" id="banner" role="alert"></div>

<section class="hero" id="big">
  <div>
    <p class="kicker">Live Relay Capacity</p>
    <div class="hero-num-row"><span class="num" id="free">${esc(s.free)}</span><span class="of" id="of">free spots of ${esc(s.slots.max)}</span></div>
    <p class="state" id="state"></p>
    <div class="bar" aria-hidden="true"><i id="fill"></i></div>
  </div>
  <div class="hero-side">
    <div class="mini"><b id="used">${esc(s.slots.used)}</b><span>spots in use</span></div>
    <div class="mini"><b id="waiting">${esc(s.slots.waiting)}</b><span>waiting in line</span></div>
    <div class="mini"><b id="up">${esc(span(s.uptimeS))}</b><span>running for</span></div>
  </div>
</section>

<section class="bento" aria-label="Live relay metrics">
  <div class="card"><span class="card__label">Signing Service</span><b class="val" id="signing">-</b><span class="hint" id="signingnote">Euler single-account handshake</span></div>
  <div class="card"><span class="card__label">Pages Open</span><b class="val" id="streams">-</b><span class="hint" id="streamsnote">pages open right now</span></div>
  <div class="card"><span class="card__label">Rate Guard</span><b class="val" id="away">-</b><span class="hint" id="awaynote">pages turned away</span></div>
  <div class="card card--sky"><span class="card__label">Best Spots · Headroom</span><b class="val" id="cap">-</b><span class="hint" id="capnote"></span></div>
</section>

<section class="card ov-bar" id="ovbar" aria-label="Overlays in use" hidden>
  <span class="card__label">Overlays in use</span>
  <div class="ov-list" id="ovlist"></div>
</section>

<section class="card card--mint" id="euler" hidden>
  <div class="card-head">
    <div>
      <span class="card__label" id="eulerkicker">Single Account · 1,500 req · 100 rooms/24h</span>
      <h2>Euler Signing Quota &amp; Leak Shield</h2>
      <p class="note" id="eulernote"></p>
    </div>
    <span class="q-pill" id="euler-pill" data-state="active">ACTIVE</span>
  </div>
  <div class="euler-bar" id="euler-bar" data-level="ok" aria-hidden="true"><i id="euler-fill"></i></div>
  <div class="euler-grid" id="eulergrid"></div>
  <div class="ownrow" id="eulerctl" hidden>
    <button id="euler-sync" type="button">Sync live Euler quota</button>
    <button class="btn-soft" id="euler-refill" type="button">Reset local counter</button>
  </div>
  <p class="note" id="eulermsg" role="status"></p>
</section>

<section class="card card--ink who dev" id="who">
  <div class="card-head">
    <div>
      <span class="card__label">Owner Live Roster</span>
      <h2>Who is connected</h2>
      <p class="note" id="whonote"></p>
    </div>
  </div>
  <div class="who-tools">
    <div class="chips" id="whofilters" role="group" aria-label="Filter connected accounts">
      <button class="chip" type="button" data-filter="all" data-on="true">All</button>
      <button class="chip" type="button" data-filter="live">LIVE</button>
      <button class="chip" type="button" data-filter="wait">Waiting</button>
      <button class="chip" type="button" data-filter="err">Errors</button>
    </div>
    <input class="who-search" type="search" id="whosearch" placeholder="Filter @handle or overlay…" aria-label="Filter accounts by handle or overlay" spellcheck="false">
  </div>
  <div class="wrap"><table class="who-table" id="whotable"><thead><tr><th>Account</th><th>Status</th><th>Overlays</th><th>Pages</th><th>Followers</th><th>Here for</th><th>Last minute</th></tr></thead><tbody id="whobody"></tbody></table></div>
  <div class="who-foot">
    <p class="note" id="waitnote"></p>
    <button class="btn-soft" id="ownout" type="button" hidden>Hide the names again</button>
  </div>
</section>

<section class="card card--ink dev" id="reg">
  <div class="card-head">
    <div>
      <span class="card__label">Most regular first</span>
      <h2>Your regular streamers</h2>
      <p class="note" id="regnote"></p>
    </div>
  </div>
  <div class="wrap reg-wrap"><table class="who-table" id="regtable"><thead><tr><th>Account</th><th>In a row</th><th>LIVEs, 30 days</th><th>Overlays, last LIVE</th><th>Last LIVE</th></tr></thead><tbody id="regbody"></tbody></table></div>
</section>

<div class="dock">
  <section class="alarm">
    <span class="card__label">Low-Spot Alarm</span>
    <label>Warn me when <input type="number" id="at" min="0" max="500" value="${esc(s.alertAt)}"> or fewer spots are left <button id="allow" type="button">Turn on notifications</button></label>
    <p class="note" id="allownote">The warning also shows here as a red bar, and plays a short sound. Keep this page open to get it. Your phone can warn you by itself too (Termux notification), see the guide.</p>
  </section>

  <div class="dock-stack">
    <section class="card dev" id="dev"><span class="card__label">Host Hardware</span><b class="val">This device</b><span class="hint mono" id="devtext"></span></section>
    <section class="card card--lav" id="own" hidden>
      <span class="card__label">Owner Access</span>
      <b class="val">Owner?</b>
      <p class="note">Enter the relay password to see who is connected and to restart the relay. It stays in this tab only.</p>
      <div class="ownrow"><input type="password" id="ownkey" autocomplete="current-password" spellcheck="false" aria-label="Relay password"> <button id="ownsave" type="button">Sign in</button></div>
      <p class="note" id="ownmsg" role="status"></p>
    </section>
    <section class="card card--lav" id="ctl" hidden>
      <span class="card__label">Process Control</span>
      <b class="val">Restart</b>
      <p class="note">Stops the relay and starts it again. Everyone's chat reconnects by itself in a few seconds.</p>
      <div class="ownrow"><button class="btn-coral" id="restart" type="button">Restart the relay</button></div>
      <p class="note" id="ctlmsg" role="status"></p>
    </section>
  </div>
</div>
</main>
<script>
const REG=${JSON.stringify({ max: REGULAR.max, lives: REGULAR.lives, overlays: REGULAR.overlays })};
const $=(id)=>document.getElementById(id);let last="ok",first=true,rosterFilter="all",rosterQuery="",lastRoster=null;
const asText=(s)=>{const h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h?h+" h "+m+" min":m+" min"};
let OWNER="";try{OWNER=sessionStorage.getItem("frills:relay:owner")||""}catch{}
const keep=(v)=>{OWNER=v;try{v?sessionStorage.setItem("frills:relay:owner",v):sessionStorage.removeItem("frills:relay:owner")}catch{}};
const AT=localStorage.getItem("frills:relay:at");if(AT!==null)$("at").value=AT;
$("at").addEventListener("input",()=>localStorage.setItem("frills:relay:at",$("at").value));
$("allow").addEventListener("click",async()=>{try{const r=await Notification.requestPermission();$("allownote").textContent=r==="granted"?"Notifications are on. You will get one when spots run low.":"Notifications are blocked in this browser. The red bar and the sound still work."}catch{$("allownote").textContent="This browser cannot send notifications. The red bar and the sound still work."}});
let ctx;const beep=()=>{try{ctx=ctx||new AudioContext();const o=ctx.createOscillator(),g=ctx.createGain();o.connect(g);g.connect(ctx.destination);o.frequency.value=880;g.gain.setValueAtTime(.2,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.5);o.start();o.stop(ctx.currentTime+.5)}catch{}};
const cell=(tr,text,cls,label)=>{const td=document.createElement("td");if(cls)td.className=cls;if(label)td.dataset.label=label;td.textContent=text;tr.append(td);return td};
const forText=(n)=>n<90?n+" s":n<5400?Math.round(n/60)+" min":Math.floor(n/3600)+" h "+Math.round(n%3600/60)+" min";
const OV_NAMES={chat:"Chat",matcha:"Matcha Chat",alerts:"Alerts",jar:"Gift Jar",wheel:"Spin Wheel",goal:"Goal Bar",gifts:"Last Gifts",gifters:"Top Gifters",likers:"Top Likers",labels:"Stream Labels",gallery:"Gift Gallery",counter:"Counter",timer:"Subathon Timer",songs:"Song Requests",tts:"TTS Pet",actions:"Live Actions",outline:"Outline",editor:"Chat Editor","matcha-editor":"Matcha Editor","matcha-alerts-editor":"Matcha Alerts Ed.","spotify-editor":"Spotify Helper"};
const ovLabel=(k)=>{if(OV_NAMES[k])return OV_NAMES[k];if(k.endsWith("-editor")){const b=k.slice(0,-7);return (OV_NAMES[b]||b)+" (editor)";}return k};
const makeOvTag=(k,n,alwaysCount)=>{
  const tag=document.createElement("span");tag.className="ov-tag";tag.dataset.k=k;
  if(k==="editor"||k.endsWith("-editor"))tag.dataset.ed="true";
  else if(k.includes("+"))tag.dataset.legacy="true";
  tag.append(document.createTextNode(ovLabel(k)));
  if(alwaysCount||n>1){const c=document.createElement("span");c.className="ov-n";c.textContent=alwaysCount?String(n):"×"+n;tag.append(c);}
  return tag;
};
const ovEntries=(map)=>map&&typeof map==="object"?Object.entries(map).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])):[];
function bucketOf(a){return a.pages===0?"gone":a.state==="connected"&&a.live?"live":(a.state==="error"||a.state==="limited")?"err":"wait"}
function drawWho(r){
  lastRoster=r;
  $("who").dataset.on="true";
  const body=$("whobody");body.replaceChildren();
  const q=rosterQuery.trim().toLowerCase().replace(/^@/,"");
  const rows=r.accounts.filter((a)=>{
    if(q){
      const hitUser=a.user.toLowerCase().includes(q);
      const hitOv=ovEntries(a.overlays).some(([k])=>k.toLowerCase().includes(q)||ovLabel(k).toLowerCase().includes(q));
      if(!hitUser&&!hitOv)return false;
    }
    if(rosterFilter==="all")return true;
    return bucketOf(a)===rosterFilter;
  });
  for(const a of rows){
    const tr=document.createElement("tr");
    acctCell(tr,a.user,a.priority);
    const took = typeof a.connectMs === "number" ? "Connected in " + (a.connectMs / 1000).toFixed(1) + "\u00a0s" : "";
    const retry = typeof a.retryInS === "number" ? "Next check in " + forText(a.retryInS) : "";
    const st=a.pages===0?["No page open"+(a.live?" (still LIVE)":"")+", leaves in "+forText(a.leavesInS||0),"gone",""]
      :a.state==="connected"?(a.live?["LIVE now","live",took]:["Connected, not LIVE yet","wait",took])
      :a.state==="offline"?[a.endedS!=null?"LIVE ended "+forText(a.endedS)+" ago, waiting":"Waiting for their LIVE","wait",[retry,a.detail&&/stopped looking|Looking again/.test(a.detail)?a.detail:""].filter(Boolean).join(" · ")]
      :a.state==="limited"?["Rate limited / paused","err",[a.lastError||a.detail||"Waiting for signing quota or cooldown",retry].filter(Boolean).join(" · ")]
      :a.state==="error"?["Error","err",[a.lastError||a.detail||"Could not connect to TikTok",retry].filter(Boolean).join(" · ")]
      :[a.state,"wait",[a.detail||"",retry].filter(Boolean).join(" · ")];
    const sc=document.createElement("td"),pill=document.createElement("span");sc.className="who-stat";pill.className="pill";pill.dataset.s=st[1];pill.textContent=st[0];sc.append(pill);
    if(st[2]){const sub=document.createElement("div");sub.className="st-sub";if(st[1]==="err")sub.dataset.err="true";sub.textContent=st[2];sc.append(sub);}
    tr.append(sc);
    const oc=document.createElement("td");oc.className="ov-cell";oc.dataset.label="Overlays";
    const ovs=ovEntries(a.overlays);
    if(ovs.length){const list=document.createElement("div");list.className="ov-list";for(const [k,n] of ovs)list.append(makeOvTag(k,n,false));oc.append(list);}
    else{const dash=document.createElement("span");dash.className="ov-none";dash.textContent="-";oc.append(dash);}
    tr.append(oc);
    cell(tr,String(a.pages),"num-col","Pages");cell(tr,a.followers?a.followers.toLocaleString():"-","num-col","Followers");cell(tr,forText(a.forS),"num-col","Here for");
    cell(tr,a.counts.chat+" chat, "+a.counts.gift+" gifts, "+a.counts.follow+" follows, "+a.counts.share+" shares"+(a.lastS==null?" · nothing yet":" · last "+forText(a.lastS)+" ago"),"who-act","Last minute");
    body.append(tr);
  }
  const gone=r.accounts.filter((a)=>a.pages===0).length,live=r.accounts.filter((a)=>a.pages>0&&a.state==="connected"&&a.live).length,errored=r.accounts.filter((a)=>a.pages>0&&(a.state==="error"||a.state==="limited")).length,wait=r.accounts.length-gone-live-errored;
  for(const btn of $("whofilters").querySelectorAll("button")){
    const f=btn.dataset.filter;
    btn.dataset.on=String(f===rosterFilter);
    btn.textContent=f==="all"?"All ("+r.accounts.length+")":f==="live"?"LIVE ("+live+")":f==="wait"?"Waiting ("+wait+")":"Errors ("+errored+")";
  }
  $("whotable").hidden=rows.length===0;
  $("whonote").textContent=r.accounts.length?r.accounts.length+" on the list: "+live+" LIVE now, "+wait+" waiting for a LIVE"+(errored?", "+errored+" with error/limit":"")+", "+gone+" with no page open. Press a name to open their LIVE on TikTok.":"Nobody is connected right now.";
  $("waitnote").textContent=r.waiting.length?"In line: "+r.waiting.map((u)=>"@"+u).join(", "):"";
}
const acctCell=(tr,user,vip)=>{
  const td=document.createElement("td"),wrap=document.createElement("div"),link=document.createElement("a");
  td.className="who-acct";wrap.className="acct-row";
  link.textContent="@"+user;link.href="https://www.tiktok.com/@"+encodeURIComponent(user)+"/live";link.target="_blank";link.rel="noopener noreferrer";wrap.append(link);
  if(vip){const v=document.createElement("span");v.className="vip";v.textContent="VIP";wrap.append(v);}
  td.append(wrap);tr.append(td);
};
function drawRegulars(list){
  $("reg").dataset.on=String(Boolean(list));if(!list)return;
  const body=$("regbody");body.replaceChildren();
  for(const r of list){
    const tr=document.createElement("tr"),ago=Math.max(0,(Date.now()-r.lastAt)/1000),days=Math.round(ago/86400);
    acctCell(tr,r.user,r.vip);
    cell(tr,String(r.inRow),"num-col","In a row");cell(tr,String(r.lives),"num-col","LIVEs");cell(tr,String(r.overlays),"num-col","Overlays");
    cell(tr,ago<86400?forText(ago)+" ago":days+(days===1?" day ago":" days ago"),"who-act","Last LIVE");
    body.append(tr);
  }
  $("regtable").hidden=!list.length;
  const vips=list.filter((r)=>r.vip).length;
  $("regnote").textContent=(list.length?vips+" of "+REG.max+" VIP places taken. ":"Nobody yet: the count starts with the next LIVE. ")+REG.lives+" LIVEs in a row with "+REG.overlays+" or more different overlays makes a VIP: first in line, with a daily room held for them.";
}
$("whofilters").addEventListener("click",(e)=>{const b=e.target.closest("button[data-filter]");if(!b)return;rosterFilter=b.dataset.filter;if(lastRoster)drawWho(lastRoster)});
$("whosearch").addEventListener("input",(e)=>{rosterQuery=e.target.value;if(lastRoster)drawWho(lastRoster)});
function draw(s){
  const at=Math.max(0,Number($("at").value)||0),free=s.free,low=free<=at||s.slots.waiting>0;
  $("app").dataset.level=free===0?"full":low?"low":"ok";
  $("free").textContent=free;$("of").textContent="free spots of "+s.slots.max;$("waiting").textContent=s.slots.waiting;$("used").textContent=s.slots.used;$("up").textContent=asText(s.uptimeS);
  $("fill").style.width=Math.min(100,100*s.slots.used/Math.max(1,s.slots.max))+"%";
  $("state").textContent=s.slots.waiting>0?s.slots.waiting+" "+(s.slots.waiting===1?"person is":"people are")+" waiting for a spot":free===0?"Full: nobody else fits":low?"Getting full: "+free+" left":"Plenty of room";
  const q = s.signing.quota;
  const tt = s.signing.tiktools, guest = s.signing.guest;
  const sigKeyTag = tt&&tt.configured?(tt.primary?" · TikTools ("+tt.mode+")":" · Euler + TikTools"):(s.signing.key===undefined?"":s.signing.key?" · own key":" · shared");
  $("signing").textContent=(s.signing.busy?"Busy right now":s.signing.busyRecently?"OK (busy "+s.signing.busyRecently+"x)":"OK")+sigKeyTag;
  const sigParts=[];
  const qLabels={active:"ACTIVE",reserved:"REQ RESERVED",exhausted:"REQ PAUSED",rooms_reserved:"ROOMS RESERVED",rooms_exhausted:"ROOMS FULL"};
  if(q){
    if(q.state==="active"){
      sigParts.push(q.available.toLocaleString()+"/"+q.cap.toLocaleString()+" req left");
      if(q.rooms&&q.rooms.cap>0)sigParts.push(q.rooms.used+"/"+q.rooms.cap+" rooms (24h)");
    }else{
      sigParts.push(guest?"Euler "+(qLabels[q.state]||q.state.toUpperCase())+", so new LIVEs join as a guest":tt&&tt.overflow?"Euler "+((qLabels[q.state]||q.state.toUpperCase()))+" → TikTools":"Quota paused ("+(qLabels[q.state]||q.state.toUpperCase())+")");
    }
  }else if(tt&&tt.configured){
    sigParts.push("TikTools "+tt.mode+" · "+tt.connects+" connects");
  }
  if(tt&&tt.overflow&&tt.connects>0)sigParts.push(tt.connects+" via TikTools");
  if(guest&&(guest.connects||guest.failed))sigParts.push(guest.connects+" guest joins"+(guest.failed?" ("+guest.failed+" failed)":""));
  if(s.signing.connectsDay!==undefined)sigParts.push(s.signing.connectsDay+" connects in 24 h");
  $("signingnote").textContent=sigParts.length?sigParts.join(" · "):"Euler single-account handshake";
  if(q){
    $("euler").hidden=false;
    const rm=q.rooms||null;
    const kicker=$("eulerkicker");
    if(kicker)kicker.textContent="Single Account · "+q.cap.toLocaleString()+" req/day"+(rm?(rm.cap>0?" · "+rm.cap.toLocaleString()+" distinct rooms/24h":" · unlimited rooms"):"");
    const remote=q.remote&&q.remote.ok&&q.remote.day?"Euler live: "+q.remote.day.remaining.toLocaleString()+" / "+q.remote.day.max.toLocaleString()+" day"+(q.remote.hour?" · "+q.remote.hour.remaining+"/"+q.remote.hour.max+" hr":""):"Press Sync live Euler quota to read Euler directly";
    const resParts=[];
    if(q.reserve)resParts.push(q.reserve+" req reserved");
    if(rm&&rm.reserve)resParts.push(rm.reserve+" rooms reserved for VIP");
    $("eulernote").textContent=remote+(resParts.length?" · "+resParts.join(" · "):"");
    const ep=$("euler-pill");ep.dataset.state=q.state;ep.textContent=qLabels[q.state]||q.state.toUpperCase();
    const reqPct=q.cap>0?Math.min(100,Math.round(100*(q.cap-q.available)/q.cap)):0;
    const roomPct=rm&&rm.cap>0?Math.min(100,Math.round(100*(rm.cap-(rm.available??0))/rm.cap)):0;
    const pct=Math.max(reqPct,roomPct);
    $("euler-fill").style.width=Math.max(2,pct)+"%";
    $("euler-bar").dataset.level=pct>=90||q.state!=="active"?"full":pct>=70?"low":"ok";
    const g=$("eulergrid");g.replaceChildren();
    const m=q.metrics||{};
    const roomVal=rm?(rm.cap>0?rm.used.toLocaleString()+" / "+rm.cap.toLocaleString():rm.used.toLocaleString()+" seen"):"—";
    const roomFrom=rm&&rm.source==="euler"?"Euler's count":"this relay's own count, 24h";
    const roomSub=rm?(rm.cap>0?"distinct LIVE rooms ("+roomFrom+" · "+(rm.available??0)+" free"+(rm.reserve?", "+rm.reserve+" VIP":"")+")":"distinct LIVE rooms in 24h (unlimited)"):"distinct LIVE rooms";
    const cells=[
      [q.available.toLocaleString()+" / "+q.cap.toLocaleString(),"daily requests left ("+q.used+" used)"],
      [roomVal,roomSub],
      [(m.offlineSaved||0).toLocaleString(),"offline checks saved (0 Euler)"],
      [(m.liveConnects||0)+" live · "+(m.reconnects||0)+" reconn","connects · "+(m.roomIdCacheHits||0)+" cache · "+(m.budgetBlocked||0)+" guarded"],
    ];
    for(const [val,lbl] of cells){
      const box=document.createElement("div");box.className="metric";
      const b=document.createElement("b");b.textContent=val;
      const sp=document.createElement("span");sp.textContent=lbl;
      box.append(b,sp);g.append(box);
    }
    $("eulerctl").hidden=!(s.actions||s.device);
  }else{$("euler").hidden=true}
  const ovs=ovEntries(s.overlays);
  if(s.streams){const t=s.streams;$("streams").textContent=t.open;$("streamsnote").textContent=ovs.length?"pages open · "+ovs.length+(ovs.length===1?" overlay type":" overlay types"):"pages open right now";$("away").textContent=t.turnedAway;$("awaynote").textContent="pages turned away since start"+(t.lastTurnedAwayS===null?"":" (last "+forText(t.lastTurnedAwayS)+" ago)")+" · limit "+t.limit+"/IP"+(t.replaced?" · "+t.replaced+" replaced":"")}
  if(ovs.length){const list=$("ovlist");list.replaceChildren();for(const [k,n] of ovs)list.append(makeOvTag(k,n,true));$("ovbar").hidden=false;}else{$("ovbar").hidden=true;}
  const c=s.capacity;$("cap").textContent="Best ~"+c.estimate+" spots";
  const capParts=[];
  if(c.limiter==="euler")capParts.push("Euler quota cap");
  else if(c.limiter==="ip")capParts.push("1-IP TikTok lookup pace");
  else capParts.push(c.measured?"Measured hardware load":"Initial hardware estimate");
  if(c.hardware&&c.hardware>c.estimate)capParts.push("device fits ~"+c.hardware);
  if(s.slots.max>c.estimate*1.25)capParts.push("you set "+s.slots.max+" — lower to ~"+c.estimate+" (or RELAY_SLOTS=auto)");
  else if(c.estimate>s.slots.max*1.5)capParts.push("room to raise above "+s.slots.max);
  $("capnote").textContent=capParts.join(" · ");
  const b=$("banner");b.dataset.on=String(low);b.textContent=s.slots.waiting>0?"People are waiting in line. Only "+free+" spots left.":free===0?"The relay is full.":"Only "+free+" spots left.";
  $("own").hidden=!s.ownerLogin;$("ownout").hidden=!(s.roster&&OWNER);
  $("ctl").hidden=!(s.actions||s.device);
  const ownLine=(key,text)=>{if(cardNote!==key){cardNote=key;$("ctlmsg").textContent=text}};
  if(!s.actions){
    if(!restarting){$("restart").disabled=true;ownLine(s.ownerLogin?"in":"none",s.ownerLogin?"Sign in with the owner password above to restart the relay.":"This relay has no owner password, so it cannot be restarted from this page. Set RELAY_OWNER_KEY (12 or more characters) and start the relay again.")}
  }else{
    if(restarting&&s.uptimeS<restarting){restarting=0;cardNote="";$("restart").disabled=!s.actions.restart;$("ctlmsg").textContent="Back, and restarted just now."}
    else if(!restarting){
      $("restart").disabled=!s.actions.restart;
      if(s.actions.restart){if(cardNote){cardNote="";$("ctlmsg").textContent=""}}else ownLine("alone","This relay cannot restart itself, because nothing would start it again. Start it with npm run relay (the guide has the steps).");
    }
    lastUp=s.uptimeS;
  }
  if(s.roster){drawWho(s.roster)}else{$("who").dataset.on="false"}
  drawRegulars(s.regulars);
  if(s.device){$("dev").dataset.on="true";const d=s.device;$("devtext").textContent=d.cores+(d.cores===1?" core · ":" cores · ")+d.memoryFreeMB+" / "+d.memoryTotalMB+" MB free · relay "+d.relayMemoryMB+" MB & "+d.relayCpuPercent+"% CPU · Node "+d.node}
  if(low&&last==="ok"&&!first){beep();try{if(Notification.permission==="granted")new Notification("Frills relay",{body:b.textContent})}catch{}}
  last=low?"low":"ok";first=false;document.title="Frills relay: "+free+" spots free";
}
async function tick(){try{
  const r=await fetch("/health",{headers:{accept:"application/json",...(OWNER?{authorization:"Bearer "+OWNER}:{})},cache:"no-store"});
  if(r.status===401){keep("");$("ownmsg").textContent="That is not the right password.";return tick()}
  if(r.status===429){keep("");$("ownmsg").textContent="Too many wrong tries. Wait ten minutes and try again.";return}
  draw(await r.json())}catch{$("state").textContent="Cannot reach the relay right now."}}
$("ownsave").addEventListener("click",()=>{const v=$("ownkey").value.trim();if(!v)return;keep(v);$("ownkey").value="";$("ownmsg").textContent="";tick()});
$("ownkey").addEventListener("keydown",(e)=>{if(e.key==="Enter")$("ownsave").click()});
$("ownout").addEventListener("click",()=>{keep("");tick()});
let restarting=0,lastUp=0,cardNote="";
$("restart").addEventListener("click",async()=>{
  if(!OWNER||!confirm("Restart the relay now? Everyone's chat reconnects by itself in a few seconds."))return;
  $("restart").disabled=true;$("ctlmsg").textContent="Asking the relay to restart...";
  try{
    const r=await fetch("/owner/restart",{method:"POST",headers:{authorization:"Bearer "+OWNER},cache:"no-store"});
    const j=await r.json().catch(()=>({}));
    if(r.ok){restarting=lastUp||1;$("ctlmsg").textContent="Restarting. This page finds the relay again by itself."}
    else{$("ctlmsg").textContent=({not_supervised:"It cannot restart itself, because nothing would start it again. Start it with npm run relay (the guide has the steps).",too_soon:"It was started or restarted a moment ago. Wait half a minute.",locked:"Too many wrong tries. Wait ten minutes.",wrong_key:"That is not the right password.",key_needed:"Enter the password first.",no_owner_password:"The relay has no owner password set."})[j.error]||"The relay said no ("+r.status+").";$("restart").disabled=false}
  }catch{$("ctlmsg").textContent="Cannot reach the relay right now.";$("restart").disabled=false}
});
async function eulerAction(action){
  $("eulermsg").textContent="Updating Euler quota...";
  try{
    const r=await fetch("/owner/euler",{method:"POST",headers:{"content-type":"application/json",...(OWNER?{authorization:"Bearer "+OWNER}:{})},body:JSON.stringify({action}),cache:"no-store"});
    const j=await r.json().catch(()=>({}));
    if(r.ok){$("eulermsg").textContent="Updated Euler quota ("+action+").";tick()}
    else{$("eulermsg").textContent="Action failed ("+(j.error||r.status)+")."}
  }catch{$("eulermsg").textContent="Cannot reach the relay right now."}
}
$("euler-refill").addEventListener("click",()=>eulerAction("refill"));
$("euler-sync").addEventListener("click",()=>eulerAction("sync"));
draw(${JSON.stringify(s).replace(/</g, "\\u003c")});setInterval(tick,5000);if(OWNER)tick();
</script></body></html>`;
}
