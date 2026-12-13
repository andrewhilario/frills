// TikTok chat reaches Frills through the Frills helper: a small program on the streamer's own PC that reads TikTok and also serves this
// site from the same address. A web page can't read TikTok itself, so the page asks the helper for a stream of events (Server-Sent
// Events) and turns them into the same chat messages Twitch gives. The helper is the only thing that talks to TikTok.
//
// The helper sends:  event "status" { state, detail }   event "chat" {message}   event "remove" { id }   event "clear" { user }
// Everything here is plain: no page is needed for the checks, and the connection is only made when connectTikTok is called.

const MAX_TEXT = 300;

// A chatter's profile picture comes from TikTok's own picture servers (seen: tiktokcdn.com, tiktokcdn-us.com, tiktokcdn-eu.com), and
// the page's Content-Security-Policy lists the same three. A made-up chatter (the pretend account) carries a tiny drawing inside the
// address instead. Anything else is not a picture we will show.
const PICTURE_HOST = /(^|\.)tiktokcdn(-us|-eu)?\.com$/i;
const DRAWN_PICTURE = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]{1,4000}$/;

/** True for an address a profile picture may be loaded from. */
export function isAvatarUrl(value) {
  if (typeof value !== "string" || value.length > 600) return false;
  if (DRAWN_PICTURE.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && PICTURE_HOST.test(url.hostname) && !/\.heic$/i.test(url.pathname);
  } catch {
    return false;
  }
}

/** What a person typed (a name, an @name, or a link to their LIVE) -> a TikTok name, or "" if it can't be one. */
export function cleanTikTokUser(input) {
  let text = String(input ?? "").trim();
  const link = /tiktok\.com\/@([^/?#\s]+)/i.exec(text);
  if (link) text = link[1];
  text = text.replace(/^@/, "").toLowerCase();
  return /^[a-z0-9._]{2,24}$/.test(text) && !text.endsWith(".") ? text : "";
}

/** The emote pictures of a message, checked: at most 8, each a place in the words and an address a page may load. */
function acceptPics(list, textLength) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (out.length >= 8) break;
    if (item && isAvatarUrl(item.url)) out.push({ at: Math.max(0, Math.min(textLength, Math.round(Number(item.at) || 0))), url: item.url });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** One message from the helper -> the plain object a feed draws, with every field checked. Null if there is nothing to draw. */
export function acceptMessage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = String(raw.text ?? "").slice(0, MAX_TEXT);
  const name = String(raw.name ?? "").slice(0, 60);
  const pics = acceptPics(raw.pics, Array.from(text).length);
  if ((!text.trim() && !pics.length) || !name.trim()) return null;
  return {
    id: String(raw.id ?? "").slice(0, 80),
    user: String(raw.user ?? "").slice(0, 80),
    name,
    text,
    color: null,
    mod: raw.mod === true,
    gift: raw.gift === true,
    gifter: raw.gifter === true,
    avatar: pic(raw.avatar),
    login: String(raw.login ?? "").slice(0, 40),
    host: raw.host === true,
    emotes: [],
    ...(pics.length ? { pics } : {}),
    source: "tiktok",
  };
}

const ALERT_KINDS = ["follow", "gift", "share", "like"];
const num = (value, max) => Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
const pic = (value) => (isAvatarUrl(value) ? value : ""); // an address a picture may be loaded from, or ""

/** One alert from the helper or relay -> the plain object the alerts draw, with every field checked. Null if there is nothing to draw. */
export function acceptAlert(raw) {
  if (!raw || typeof raw !== "object" || !ALERT_KINDS.includes(raw.kind)) return null;
  const name = String(raw.name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 60);
  if (!name) return null;
  const alert = {
    kind: raw.kind,
    id: String(raw.id ?? "").slice(0, 80),
    user: String(raw.user ?? "").slice(0, 80),
    name,
    avatar: pic(raw.avatar),
    hd: pic(raw.avatarHd), // the big picture (the relay sends it as avatarHd), for the alert cards that draw it large
  };
  if (raw.kind === "like") {
    alert.count = Math.max(1, num(raw.count, 100000));
    alert.total = num(raw.total, 1000000000);
  }
  if (raw.kind === "gift") {
    Object.assign(alert, {
      gift: String(raw.gift ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 40) || "a gift",
      picture: pic(raw.picture),
      diamonds: num(raw.diamonds, 1000000),
      count: Math.max(1, num(raw.count, 9999)),
    });
    alert.total = alert.diamonds * alert.count;
  }
  return alert;
}

/** The site's relay for this page: only on the website's own address, because the relay only answers the website (nowhere else would it work). */
export const relayForPage = () => (document.body.dataset.relay && document.body.dataset.site === location.origin ? document.body.dataset.relay : "");

/** Default loopback address of the optional Frills PC Helper running on the streamer's own computer. */
export const LOCAL_HELPER = "http://127.0.0.1:8765";

/** True when running on a remote host (not already served from a local loopback host). */
export const canProbeLocalHelper = () => {
  const host = globalThis.location?.hostname || "";
  return Boolean(host && host.includes(".") && !host.startsWith("127."));
};

/**
 * Where TikTok chat can come from for this page: { kind: "helper" | "relay", base, features, bridge? } or null.
 * Checks the page's own address first, then an optional local PC helper (`127.0.0.1:8765` on remote pages), then the
 * shared relay named by the site (`relayBase`, an https address).
 */
export async function findTikTokSource(relayBase = "", { timeoutMs = 8000, localBase, assumeRelay = false } = {}) {
  const ask = async (base, limit = timeoutMs) => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), limit);
    try {
      const res = await fetch(base + "/tiktok/ping", { cache: "no-store", signal: stop.signal });
      if (!res.ok) return null;
      const body = await res.json();
      if (body?.ok !== true) return null;
      const features = Array.isArray(body.features) ? body.features.map(String) : ["chat"];
      if (body.name === "frills-helper") return { kind: "helper", base, features };
      if (body.name === "frills-relay") return { kind: "relay", base, features };
    } catch { /* nothing answered there */ } finally {
      clearTimeout(timer);
    }
    return null;
  };
  const cleanRelay = relayBase ? relayBase.replace(/\/+$/, "") : "";
  const bridge = localBase ?? (cleanRelay && canProbeLocalHelper() ? LOCAL_HELPER : "");
  if (assumeRelay && cleanRelay) {
    const fallback = { kind: "relay", base: cleanRelay, features: ["chat"] };
    const local = bridge ? await ask(bridge.replace(/\/+$/, ""), Math.min(timeoutMs, 800)) : null;
    return local?.kind === "helper" ? { ...local, bridge: true } : fallback;
  }
  const [own, local, shared] = await Promise.all([
    !cleanRelay && localBase ? null : ask(""),
    bridge ? ask(bridge.replace(/\/+$/, ""), Math.min(timeoutMs, 1200)) : null,
    cleanRelay ? ask(cleanRelay) : null,
  ]);
  return own ?? (local?.kind === "helper" ? { ...local, bridge: true } : null) ?? shared;
}

/** Which Frills overlay or editor page this is, from its path: "/overlay/" -> "chat" (or "matcha"), "/overlay/jar/" -> "jar", "/jar/" -> "jar-editor". */
export function overlayFromPath(path = globalThis.location?.pathname || "", search = globalThis.location?.search || "") {
  const s = String(path).toLowerCase().replace(/\/index\.html$/, "").replace(/^\/+|\/+$/g, "");
  if (!s) return "";
  if (s === "overlay") return /(?:^|[?&])style=/.test(search) ? "matcha" : "chat";
  if (s.startsWith("overlay/")) return s.slice(8).replace(/[^a-z0-9-]/g, "").slice(0, 24);
  const k = s.replace(/\//g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 17);
  return k === "editor" ? "editor" : k ? `${k}-editor` : "";
}

/**
 * A short random name for one connection. A page that opens a new stream after its connection dropped sends the same name again, so the relay
 * can tell "this page came back" from "another page": it then lets go of the stream the page left behind (which it may think is open for many
 * minutes) instead of counting both.
 */
const makePageId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * Asks a relay why it turned a page away, by opening the same address and reading only the answer (a browser cannot say why an event stream
 * failed). A relay that refuses says why in plain words, in its answer; one that cannot be reached at all gets a plain message of ours. A stream
 * that does open is let go at once. Resolves with the text to show, or "" when there is nothing to add (an older relay, or one that would let the
 * page in now). Never rejects.
 */
export async function explainRefusal(address, fetchFn = globalThis.fetch) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const res = await fetchFn(address, { cache: "no-store", signal: stop.signal });
    const said = res.status === 429 && (await res.json().catch(() => 0)).message;
    return typeof said === "string" ? said.slice(0, 300) : "";
  } catch {
    return "Can't reach the free Frills relay right now. Check your internet. Trying again…"; // no answer a page may read
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

/**
 * Reads one TikTok account's LIVE chat through the helper. Calls back like the Twitch connection does, so the pages treat both the
 * same:  onMessage(msg)  onRemove({ id })  onClear({ user })  onStatus({ state, channel, detail, fatal, platform }).
 * `events` (a list of "follow", "gift", "share") also asks for those alerts, which arrive at onAlert(alert).
 * `diagnose(address)` (optional) is asked why a stream was turned away; the text it resolves with replaces the vague first message.
 * States: connecting, connected, offline (not live yet), reconnecting, limited, helper-lost, refused, error, stopped. Returns { stop() }.
 */
export function connectTikTok({ user, base = "", ticket = "", refreshTicket = null, onFallback = null, onMessage, onRemove, onClear, onStatus, onAlert, onInfo, events = [], overlay = "", eventSourceFactory, retryRefused = false, diagnose } = {}) {
  const name = cleanTikTokUser(user);
  const say = (state, detail, fatal = false, extra = {}) => onStatus && onStatus({ state, channel: name, detail, fatal, platform: "tiktok", ...extra });
  if (!name) {
    say("error", "TikTok names are letters, numbers, _ and . only.", true);
    return { stop() {} };
  }
  let stopped = false;
  let source = null;
  let heard = false; // something has come from this stream at least once, so it is known to be the relay or helper and worth coming back to
  let beatAt = 0; // when the last "beat" came (a relay sends one every 15 seconds; an older one never does, and is then not watched)
  let openedAt = 0; // when the stream we have now was opened
  let lastEventAt = 0; // when anything last came from it (0: nothing yet)
  let lostSince = 0; // when the browser told us it lost the stream and began trying again by itself (0: not lost)
  let tries = 0; // failed attempts in a row, which sets how long to wait before the next
  let again = 0;
  let watcher = 0;
  let baseUrl = base;
  let currentTicket = ticket;
  say("connecting");
  const wanted = events.filter((kind) => ALERT_KINDS.includes(kind));
  // A relay is told which page this is (see makePageId); the helper on this PC does not count pages, so it is not.
  const pageId = base ? makePageId() : "";
  const tag = (overlay || overlayFromPath()).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
  const editorTab = tag === "editor" || tag.endsWith("-editor");
  const buildAddress = () => `${baseUrl}/tiktok/stream?user=${encodeURIComponent(name)}${wanted.length ? `&events=${wanted.join(",")}` : ""}${pageId ? `&page=${pageId}` : ""}${tag ? `&overlay=${tag}` : ""}${currentTicket ? `&ticket=${encodeURIComponent(currentTicket)}` : ""}`;
  let refusals = 0; // how many times a stream was turned away, so only the answer about the latest one is shown
  const lost = base ? (currentTicket ? "Lost the Frills Plus relay. Reconnecting…" : "Lost the free Frills relay. This reconnects by itself.") : "";
  const turnedDown = "The free Frills relay turned the connection down. It may be busy, or too many pages are open from your address.";

  /** Opens the stream and listens. Called again to come back after the relay was restarted or went away. */
  function open() {
    const address = buildAddress();
    const mine = (eventSourceFactory ?? ((url) => new EventSource(url)))(address);
    source = mine;
    openedAt = Date.now();
    lastEventAt = 0;
    lostSince = 0;
    const listen = (event, fn) => mine.addEventListener(event, (e) => {
      if (stopped || mine !== source) return;
      heard = true;
      tries = 0;
      lastEventAt = Date.now();
      lostSince = 0;
      let data;
      try { data = JSON.parse(e.data); } catch { return; } // a damaged event is skipped, never fatal
      fn(data);
    });
    listen("status", (s) => {
      const fatal = s.fatal === true;
      const st = String(s.state ?? "");
      if (st === "connected" && editorTab) {
        try {
          const nav = globalThis.navigator;
          if (nav && nav.doNotTrack !== "1" && nav.doNotTrack !== "yes" && nav.globalPrivacyControl !== true) {
            const kind = !baseUrl || /^https?:\/\/(?:127\.0\.0\.1|localhost)\b/i.test(baseUrl) ? "helper" : currentTicket ? "plus_relay" : "relay";
            const key = "frills:transport:" + kind;
            if (!globalThis.sessionStorage?.getItem(key)) {
              globalThis.sessionStorage?.setItem(key, "1");
              const body = JSON.stringify({ e: "tiktok_transport", a: kind });
              if (!nav.sendBeacon?.("/api/e", body)) void fetch("/api/e", { method: "POST", body, keepalive: true, credentials: "omit" }).catch(() => {});
            }
          }
        } catch { /* telemetry must never affect live connections */ }
      }
      const gaveUp = s.done === true || (fatal && s.state === "offline");
      // An overlay in OBS or LIVE Studio has no Connect button, so it keeps looking by itself; the relay's "press Connect again" text is for editors.
      const looksAgain = gaveUp && !editorTab;
      say(st, looksAgain ? "Not live yet. Checking again soon." : typeof s.detail === "string" ? s.detail : "", fatal && !looksAgain, { position: Number(s.position) || 0, total: Number(s.total) || 0 });
      if (looksAgain) {
        comeBack(false, 3e5); // in about 5 minutes; closes this stream now, so EventSource does not reopen the stale room 3s later
      } else if (gaveUp) {
        // Relay stopped waiting after a long offline window: close cleanly so EventSource does not reopen the stale room 3s later.
        stopped = true;
        clearTimeout(again);
        clearInterval(watcher);
        globalThis.removeEventListener?.("online", online);
        try { source?.close(); } catch { /* already closed */ }
        source = null;
      }
    });
    listen("chat", (raw) => { const m = acceptMessage(raw); if (m && onMessage) onMessage(m); });
    listen("alert", (raw) => { const a = acceptAlert(raw); if (a && onAlert) onAlert(a); });
    // What the account itself says (LIVE or not, followers, viewers), passed on as it came: the pages that use it check it with acceptInfo (info.js).
    listen("info", (raw) => onInfo && onInfo(raw));
    listen("remove", ({ id }) => id && onRemove && onRemove({ id: String(id) }));
    listen("clear", ({ user: who }) => who && onClear && onClear({ user: String(who) }));
    listen("beat", () => { beatAt = Date.now(); });
    mine.onerror = () => {
      if (stopped || mine !== source) return;
      // readyState 2 means the browser gave up. A browser only gives up for good on an answer that is not an event stream, and that is
      // what a relay says while it is being restarted (the tunnel is up, the relay behind it is not yet). So after a stream that had
      // worked we try again ourselves, for as long as it takes; a stream that never worked is not the relay (the hosted site has no
      // such page), or the relay turned us down, and that is said once.
      if (mine.readyState === 2) {
        if (!heard) {
          if (onFallback) {
            onFallback();
            return;
          }
          if (retryRefused) {
            // The relay or helper was found a moment ago, so a stream it turns away is busy or full for this address (too many pages open from one
            // address, say), which passes. Waiting and trying again is better than giving up for good.
            say("refused", base ? turnedDown + " Trying again…" : "The Frills helper turned the connection down. Trying again…");
            if (base && diagnose) {
              // A browser cannot say why an event stream failed, so ask the relay the same question the plain way and tell the person what it answered.
              const attempt = ++refusals;
              Promise.resolve(diagnose(address)).then((text) => {
                if (text && !stopped && !heard && attempt === refusals) say("refused", text);
              }).catch(() => {});
            }
            comeBack();
            return;
          }
          say("error", base ? turnedDown : "The Frills helper isn't answering here. TikTok chat needs it running on this PC.", true);
          return;
        }
        say("helper-lost", lost);
        comeBack();
      } else {
        // the browser is trying again by itself
        lostSince ||= Date.now();
        say("helper-lost", lost);
      }
    };
  }

  /** Closes the stream we have and opens a new one after a wait that grows (2, 4, 8, 15 then 30 seconds, with a little jitter). */
  function comeBack(now = false, waitMs = 0) {
    clearTimeout(again);
    try { source?.close(); } catch { /* already closed */ }
    source = null;
    beatAt = 0;
    lastEventAt = 0;
    lostSince = 0;
    const wait = (now ? 0 : waitMs || Math.min(30000, 2000 * 2 ** Math.min(tries, 4))) * (0.8 + Math.random() * 0.4);
    tries += 1;
    again = setTimeout(() => {
      if (stopped) return;
      if (!refreshTicket) { open(); return; }
      Promise.resolve(refreshTicket()).then((fresh) => {
        if (stopped) return;
        if (fresh?.ticket) {
          currentTicket = fresh.ticket;
          if (fresh.url) baseUrl = fresh.url;
          open();
        } else if (onFallback) {
          onFallback();
        } else {
          open();
        }
      }).catch(() => {
        if (!stopped) (onFallback ? onFallback() : open());
      });
    }, wait);
  }

  // A stream can die without a word: a tunnel or a phone's connection that blinked can leave one hanging, and a new attempt can hang too, with no
  // error for the browser to report. So three things are watched, every few seconds, and each one replaces the stream with a fresh one:
  //   1. a relay says "beat" every 15 seconds; once one has been heard, 50 seconds without one means the stream is dead
  //   2. a stream that has said nothing at all, not even its first status (a relay answers at once), 30 seconds after it was opened
  //   3. a stream the browser lost and is trying to reopen by itself for 45 seconds without success
  watcher = setInterval(() => {
    if (stopped || !source) return;
    const now = Date.now();
    if (beatAt && now - beatAt > 50000) {
      say("helper-lost", lost);
      comeBack(true);
    } else if (!lastEventAt && now - openedAt > 30000) {
      say("helper-lost", lost);
      comeBack();
    } else if (lostSince && now - lostSince > 45000) {
      say("helper-lost", lost);
      comeBack(true);
    }
  }, 5000);

  // The network came back (Wi-Fi reconnected, the phone woke up): do not wait out the rest of a back-off, and do not trust a stream that was
  // open before it went away.
  const online = () => { if (!stopped && (!source || lostSince || !lastEventAt || (beatAt && Date.now() - beatAt > 20000))) comeBack(true); };
  globalThis.addEventListener?.("online", online);

  watcher?.unref?.(); // in a program (the tests) a waiting timer must not keep it from ending
  open();
  return {
    stop(silent = false) {
      stopped = true;
      clearTimeout(again);
      clearInterval(watcher);
      globalThis.removeEventListener?.("online", online);
      try { source?.close(); } catch { /* already closed */ }
      if (!silent) say("stopped");
    },
  };
}
