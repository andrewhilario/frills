// Client-side Twitch profile picture lookup & DOM hydration for chat, alerts and widgets.
// Talks only to Frills' own same-origin endpoint (/api/twitch/avatars?logins=...), batches rapid chatters,
// caches hits and misses in memory with bounded size, and validates returned URLs strictly against Twitch's CDN.

const LOGIN = /^[a-z0-9_]{1,25}$/;
const SKIP_LOGIN = /^(?:ananonymousgifter|justinfan\d+)$/;
const DRAWN_PICTURE = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]{1,4000}$/;
const HIT_TTL_MS = 6 * 3600 * 1000;
const MISS_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE = 500;

/** Extracts a valid Twitch login from a raw username or a scoped "twitch:name" key, or "" if unusable. */
export function cleanTwitchLogin(raw) {
  const value = String(raw ?? "").trim().replace(/^twitch:/i, "").toLowerCase();
  if (!LOGIN.test(value) || SKIP_LOGIN.test(value)) return "";
  return value;
}

/** True only for Twitch's own image CDN (or a tiny inline SVG used in offline browser tests). */
export function isTwitchAvatarUrl(value) {
  if (typeof value !== "string") return false;
  if (DRAWN_PICTURE.test(value)) return true;
  if (value.length > 500) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname === "static-cdn.jtvnw.net";
  } catch {
    return false;
  }
}

/**
 * Batched, deduplicated Twitch avatar resolver backed by GET /api/twitch/avatars.
 * `peek(raw)` returns: string URL (cached hit), "" (cached miss), or undefined (not cached / expired).
 * `lookup(raw, { immediate })` returns a Promise<string> (URL or "").
 */
export function createTwitchAvatarClient({
  endpoint = "/api/twitch/avatars",
  fetchImpl = (...args) => globalThis.fetch?.(...args),
  batchMs = 60,
  maxBatch = 40,
  now = () => Date.now(),
} = {}) {
  const cache = new Map(); // login -> { url, exp }
  const inflight = new Map(); // login -> { promise, resolve }
  const queued = new Set();
  let timer = 0;

  function put(login, url) {
    const exp = now() + (url ? HIT_TTL_MS : MISS_TTL_MS);
    if (cache.has(login)) cache.delete(login);
    cache.set(login, { url, exp });
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  }

  function peek(raw) {
    const login = cleanTwitchLogin(raw);
    if (!login) return "";
    const entry = cache.get(login);
    if (!entry) return undefined;
    if (entry.exp <= now()) {
      cache.delete(login);
      return undefined;
    }
    return entry.url;
  }

  async function flush() {
    timer = 0;
    if (!queued.size) return;
    const batch = [...queued].slice(0, maxBatch);
    for (const login of batch) queued.delete(login);
    if (queued.size) schedule(0);

    let map = null;
    try {
      const res = await fetchImpl(`${endpoint}?logins=${encodeURIComponent(batch.join(","))}`);
      if (res?.ok) {
        const data = await res.json();
        if (data && typeof data.avatars === "object" && data.avatars) map = data.avatars;
      }
    } catch {
      map = null;
    }

    for (const login of batch) {
      const entry = inflight.get(login);
      inflight.delete(login);
      const rawUrl = map ? map[login] : "";
      const url = isTwitchAvatarUrl(rawUrl) ? rawUrl : "";
      if (map) put(login, url); // only cache misses when the endpoint answered cleanly
      entry?.resolve(url);
    }
  }

  function schedule(delay) {
    if (timer) {
      if (delay > 0) return;
      clearTimeout(timer);
      timer = 0;
    }
    timer = setTimeout(flush, delay);
  }

  function lookup(raw, { immediate = false } = {}) {
    const login = cleanTwitchLogin(raw);
    if (!login) return Promise.resolve("");
    const cached = peek(login);
    if (cached !== undefined) return Promise.resolve(cached);
    const existing = inflight.get(login);
    if (existing) {
      if (immediate && queued.has(login)) schedule(0);
      return existing.promise;
    }
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    inflight.set(login, { promise, resolve });
    queued.add(login);
    schedule(immediate || queued.size >= maxBatch ? 0 : batchMs);
    return promise;
  }

  function clear() {
    clearTimeout(timer);
    timer = 0;
    queued.clear();
    cache.clear();
    for (const entry of inflight.values()) entry.resolve("");
    inflight.clear();
  }

  return { peek, lookup, clear };
}

export const twitchAvatars = createTwitchAvatarClient();

/** Fades a Twitch profile photo into any currently visible chat bubble belonging to `userKey`. */
function hydrateChatUser(host, userKey, url) {
  if (!host || !userKey || !isTwitchAvatarUrl(url)) return;
  for (const m of host.children) {
    if (m.dataset.user !== userKey) continue;
    const av = m.querySelector(".av");
    if (!av || av.querySelector(".av__img")) continue;
    const img = document.createElement("img");
    img.className = "av__img";
    img.alt = "";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("load", () => av.classList.add("has-img"), { once: true });
    img.addEventListener("error", () => img.remove(), { once: true });
    img.src = url;
    av.append(img);
  }
}

/**
 * Hooks a Feed so Twitch chat messages show the chatter's profile picture whenever `feed.pictures` is on.
 * Messages still render with zero added latency; cached chatters render with their photo on frame 1,
 * and first-time chatters smoothly fade their photo in as soon as the lookup resolves.
 */
export function attachTwitchChatAvatars(feed, { client = twitchAvatars, hydrateExisting = false } = {}) {
  if (!feed || feed._twitchAvatars) return feed;
  feed._twitchAvatars = true;

  const origShow = feed.show.bind(feed);
  feed.show = (msg) => {
    if (!msg || !feed.pictures || msg.avatar || (msg.source !== "twitch" && msg.platform !== "twitch")) {
      return origShow(msg);
    }
    const login = cleanTwitchLogin(msg.user);
    if (!login) return origShow(msg);
    const cached = client.peek(login);
    if (cached) return origShow({ ...msg, avatar: cached });
    origShow(msg);
    if (cached === undefined) {
      const userKey = msg.user;
      client.lookup(login).then((url) => {
        if (url && feed.pictures) hydrateChatUser(feed.host, userKey, url);
      });
    }
    return undefined;
  };

  if (hydrateExisting && feed.pictures && feed.host) {
    for (const m of feed.host.children) {
      if (m.dataset.platform === "tiktok") continue;
      const userKey = m.dataset.user;
      const av = m.querySelector(".av");
      if (!userKey || !av || av.querySelector(".av__img")) continue;
      const login = cleanTwitchLogin(userKey);
      if (!login) continue;
      client.lookup(login).then((url) => {
        if (url && feed.pictures) hydrateChatUser(feed.host, userKey, url);
      });
    }
  }
  return feed;
}

/**
 * Resolves a Twitch profile picture for an alert/widget event before display (waiting at most `waitMs`).
 * If cached or answered quickly, the returned event already carries `avatar` so Trading Card / Profile Card /
 * Polaroid alerts enter with the sharp photo on frame 1. If slower than `waitMs`, returns the event on time
 * and invokes `onLate(url)` if the photo arrives shortly after.
 */
export function resolveTwitchEventAvatar(event, { client = twitchAvatars, waitMs = 450, onLate } = {}) {
  if (!event || event.avatar || String(event.id ?? "").startsWith("practice-")) return Promise.resolve(event);
  const login = cleanTwitchLogin(event.user);
  if (!login) return Promise.resolve(event);
  const cached = client.peek(login);
  if (cached !== undefined) return Promise.resolve(cached ? { ...event, avatar: cached } : event);

  const req = client.lookup(login, { immediate: true });
  if (!(waitMs > 0)) {
    req.then((url) => { if (url) onLate?.(url); });
    return Promise.resolve(event);
  }
  return new Promise((resolve) => {
    let settled = false;
    const tid = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(event);
      req.then((url) => { if (url) onLate?.(url); });
    }, waitMs);
    req.then((url) => {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      resolve(url ? { ...event, avatar: url } : event);
    });
  });
}
