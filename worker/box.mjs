// The small pieces the "post box" Workers share (worker/nowplaying.mjs and worker/spotify.mjs): the answers they give, the check that a write comes
// from the site itself, and the code and key every box is made of.

/** The code (in the overlay link: anyone with it may read) and the key (kept only in the streamer's browser: needed to change anything). */
export const CODE = /^[A-Za-z0-9_-]{16}$/;
export const KEY = /^[A-Za-z0-9_-]{16,64}$/;

export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });

export const sha256 = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * A change must come from a page of the site itself: a page elsewhere cannot ask the visitor's browser to make one.
 *
 * Normally the browser says so in `Origin`. TikTok LIVE Studio's built-in browser (Electron) leaves `Origin` and every `Sec-Fetch-*` header off its
 * requests, so every call its overlays made was refused, and with it Spotify's song requests and the AI voices. It does still say which page asked,
 * in `Referer`, so with no `Origin` a `Referer` on this site is enough. That opens nothing: a browser always sends `Origin` on another site's POST (so
 * it is judged by that), a page that hides its `Referer` sends neither and is still refused, and anything that is not a browser could write any
 * `Origin` it liked anyway. If the browser did say it was a cross-site request, that is believed.
 */
export const sameOrigin = (request) => {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin) return origin === own;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  try { return new URL(request.headers.get("referer") ?? "").origin === own; } catch { return false; }
};

/** Short plain text: no control characters, one space between words, cut at `max`. */
export const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
