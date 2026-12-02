// Public Twitch profile picture lookup for Frills chat, alerts and widgets (GET /api/twitch/avatars?logins=a,b,c).
// Twitch's public chat (IRC) sends usernames and emotes, never profile picture URLs. This endpoint asks Twitch's official
// Helix /users API using an App Access Token (client_credentials, so streamers never need to log in) and caches each user's
// public profile_image_url at Cloudflare's edge. Only public Twitch logins are sent; nothing is stored in D1.

const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const HELIX_USERS = "https://api.twitch.tv/helix/users";
const LOGIN = /^[a-z0-9_]{1,25}$/;
const SKIP_LOGIN = /^(?:ananonymousgifter|justinfan\d+)$/;
export const SAFE_TWITCH_AVATAR = /^https:\/\/static-cdn\.jtvnw\.net\/[^\s"'<>]{1,400}$/;
export const MAX_LOGINS = 50;
const HIT_TTL_S = 21600; // 6 hours for a found avatar
const MISS_TTL_S = 900; // 15 minutes for a missing/unknown login so typos do not hammer Twitch
const TOKEN_BUFFER_MS = 5 * 60 * 1000;

const json = (status, body, cache = "no-store", extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache,
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });

/** Accepts only Twitch's own image CDN URLs, with no control characters or HTML-breaking chars. */
export const safeTwitchAvatar = (url) => (typeof url === "string" && SAFE_TWITCH_AVATAR.test(url) ? url : "");

/** Normalizes, validates, deduplicates and caps requested Twitch logins. */
export function parseLogins(searchParams, max = MAX_LOGINS) {
  const seen = new Set();
  const raw = [];
  for (const chunk of searchParams.getAll("logins")) raw.push(...String(chunk).split(","));
  for (const one of searchParams.getAll("login")) raw.push(String(one));
  for (const item of raw) {
    const login = item.trim().toLowerCase();
    if (!LOGIN.test(login) || SKIP_LOGIN.test(login)) continue;
    seen.add(login);
    if (seen.size >= max) break;
  }
  return [...seen].sort();
}

const cacheKeyFor = (login) => new Request(`https://twitch-avatars.cache.invalid/v1/${login}`);

// Warm-isolate App Access Token cache (cleared automatically on expiry or 401 from Helix).
const defaultTokenState = { clientId: "", token: "", expiresAt: 0, pending: null };

async function getAppToken({ clientId, clientSecret, fetchImpl, now, tokenState }) {
  if (tokenState.clientId === clientId && tokenState.token && tokenState.expiresAt > now() + TOKEN_BUFFER_MS) {
    return tokenState.token;
  }
  if (tokenState.pending && tokenState.clientId === clientId) return tokenState.pending;
  tokenState.clientId = clientId;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "client_credentials",
  });
  const req = (async () => {
    try {
      const res = await fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body,
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return "";
      const data = await res.json();
      const token = typeof data?.access_token === "string" ? data.access_token.trim() : "";
      if (!token) return "";
      const ttlSec = Math.max(60, Math.round(Number(data?.expires_in) || 3600));
      tokenState.token = token;
      tokenState.expiresAt = now() + ttlSec * 1000;
      return token;
    } catch {
      return "";
    } finally {
      tokenState.pending = null;
    }
  })();
  tokenState.pending = req;
  return req;
}

async function fetchHelixUsers({ logins, clientId, clientSecret, fetchImpl, now, tokenState }) {
  const query = logins.map((l) => `login=${encodeURIComponent(l)}`).join("&");
  const call = async (token) =>
    fetchImpl(`${HELIX_USERS}?${query}`, {
      headers: { Authorization: `Bearer ${token}`, "Client-Id": clientId, accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    });

  let token = await getAppToken({ clientId, clientSecret, fetchImpl, now, tokenState });
  if (!token) return { ok: false, map: {} };
  let res;
  try {
    res = await call(token);
  } catch {
    return { ok: false, map: {} };
  }
  if (res.status === 401) {
    tokenState.token = "";
    tokenState.expiresAt = 0;
    token = await getAppToken({ clientId, clientSecret, fetchImpl, now, tokenState });
    if (!token) return { ok: false, map: {} };
    try {
      res = await call(token);
    } catch {
      return { ok: false, map: {} };
    }
  }
  if (!res.ok) return { ok: false, map: {} };
  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, map: {} };
  }
  const map = {};
  for (const user of Array.isArray(data?.data) ? data.data : []) {
    const login = String(user?.login ?? "").trim().toLowerCase();
    const url = safeTwitchAvatar(user?.profile_image_url);
    if (LOGIN.test(login) && url) map[login] = url;
  }
  return { ok: true, map };
}

/**
 * GET /api/twitch/avatars?logins=a,b,c -> { ok: true, avatars: { a: "https://static-cdn.jtvnw.net/..." } }.
 * Always returns 200 with whatever could be resolved (never breaks chat or alerts if Twitch is slow or unconfigured).
 */
export async function handleTwitchAvatars(
  request,
  env,
  { fetchImpl = fetch, cache = globalThis.caches?.default, ctx, now = () => Date.now(), tokenState = defaultTokenState } = {},
) {
  if (request.method !== "GET") return json(405, { ok: false, error: "method" }, "no-store", { allow: "GET" });
  const logins = parseLogins(new URL(request.url).searchParams);
  if (!logins.length) return json(200, { ok: true, avatars: {} }, "no-store");

  const clientId = String(env?.TWITCH_CLIENT_ID ?? "").trim();
  const clientSecret = String(env?.TWITCH_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) return json(200, { ok: true, avatars: {} }, "no-store");

  const avatars = {};
  const misses = [];

  if (cache) {
    const hits = await Promise.all(
      logins.map(async (login) => {
        try {
          const hit = await cache.match(cacheKeyFor(login));
          if (!hit) return { login, hit: false, url: "" };
          const body = await hit.json();
          return { login, hit: true, url: safeTwitchAvatar(body?.u) };
        } catch {
          return { login, hit: false, url: "" };
        }
      }),
    );
    for (const h of hits) {
      if (!h.hit) misses.push(h.login);
      else if (h.url) avatars[h.login] = h.url;
    }
  } else {
    misses.push(...logins);
  }

  let complete = true;
  if (misses.length) {
    const fetched = await fetchHelixUsers({ logins: misses, clientId, clientSecret, fetchImpl, now, tokenState });
    complete = fetched.ok;
    if (fetched.ok) {
      const puts = [];
      for (const login of misses) {
        const url = fetched.map[login] || "";
        if (url) avatars[login] = url;
        if (cache) {
          const ttl = url ? HIT_TTL_S : MISS_TTL_S;
          puts.push(
            cache.put(
              cacheKeyFor(login),
              new Response(JSON.stringify({ u: url }), {
                headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${ttl}` },
              }),
            ),
          );
        }
      }
      if (puts.length) ctx?.waitUntil?.(Promise.allSettled(puts));
    }
  }

  const cacheHeader = complete
    ? (Object.keys(avatars).length ? "public, max-age=1800" : "public, max-age=300")
    : "no-store";
  return json(200, { ok: true, avatars }, cacheHeader);
}
