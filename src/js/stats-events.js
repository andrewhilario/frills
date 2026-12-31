// Everything Frills is allowed to count, and nothing else. An event is a name plus up to two short labels, each picked from a fixed list below: there is no free text and
// no number anyone typed, so a count cannot carry a name, a key or an address. The same lists guard both ends: the browser refuses to send anything outside them
// (stats.js) and the Worker refuses to store anything outside them (worker/stats.mjs). It is the same idea as valwidgets.live's counter (and the same event names
// where the meaning is the same: visit, link_copied, overlay_load), so the two sites can be read side by side on the stats page.

/** Where a visit started, in coarse groups. */
export const PAGES = ["home", "editor", "overlays", "alerts", "gifts", "jar", "goal", "likers", "gifters", "labels", "counter", "timer", "tts", "songs", "outline", "matcha", "start", "actions", "gallery", "wheel", "giveaway", "poll", "throne", "battle", "hearts", "tools", "guides", "other"];
/** Where a visit came from, in coarse groups. The address itself is never kept. "bio" and "ad1" to "ad3" are for links we put in a profile or an ad (?ref=bio, ?ref=ad1). */
export const REFS = ["direct", "tiktok", "reddit", "discord", "youtube", "search", "bio", "ad1", "ad2", "ad3", "other"];
/** The editor a link was copied from. */
export const OVERLAYS = ["chat", "alerts", "gifts", "jar", "goal", "likers", "gifters", "labels", "counter", "timer", "tts", "songs", "outline", "matcha", "actions", "gallery", "wheel", "giveaway", "poll", "throne", "battle", "hearts"];
/** The overlay pages that count when they open. */
export const LOADS = ["chat", "alerts", "gifts", "jar", "goal", "likers", "gifters", "labels", "counter", "timer", "tts", "songs", "outline", "actions", "gallery", "wheel", "giveaway", "poll", "throne", "battle", "hearts"];
/** Whether an overlay ran on a real account, or on practice events. */
export const MODES = ["live", "demo"];
/** The streaming platforms a link or overlay can be for ("both" when a chat overlay reads TikTok and Twitch together). */
export const PLATFORMS = ["tiktok", "twitch", "both"];
/** The Frills Plus ideas a streamer can click to express interest in. */
export const PLUS_FEATURES = ["remote_link", "custom_upload", "scene_link", "plus_pack"];
/** The moments a Frills Plus prompt can show up in. */
export const PLUS_MOMENTS = ["action_limit", "vts_locked", "editor_tip", "copy_nudge", "outline_plus", "tts_voice", "jar_color", "mascot_color", "checkout"];
/** What happened to a prompt: it was seen, or it was clicked. */
export const PLUS_STEPS = ["shown", "clicked"];
/** Which PC Helper download or link was requested: the Windows .exe, its SHA-256 checksum, Microsoft Store, or the GitHub source. */
export const HELPER_FILES = ["win_exe", "sha256", "ms_store", "source_repo"];
/** Where a PC Helper download or link click came from: this site's own pages, direct, or a coarse external group. */
export const HELPER_SOURCES = ["site", ...REFS];
/** How a TikTok editor connected: the local PC Helper, the free shared relay, or the relay with a Frills Plus ticket. */
export const TRANSPORTS = ["helper", "relay", "plus_relay"];

export const EVENTS = {
  /** A new visit to the site, once per browser tab session: the page it started on, and where it came from. */
  visit: { first: PAGES, second: REFS },
  /** The overlay link was copied: from which editor, and optionally for which platform. */
  link_copied: { first: OVERLAYS, second: PLATFORMS, optionalSecond: true },
  /** An overlay page opened (OBS, a streaming app, a browser tab): which one, and whether on a real account. Counted by the Worker, with a scrambled code (see scramble). */
  overlay_load: { first: LOADS, second: MODES },
  /** Someone clicked a Frills Plus feature preview or button: which feature, and optionally on which page. */
  plus_interest: { first: PLUS_FEATURES, second: PAGES, optionalSecond: true },
  /** A Frills Plus prompt was seen or clicked: which moment, and which of the two. Together they say how often a limit is reached and how often the offer beside it is taken up. */
  plus_prompt: { first: PLUS_MOMENTS, second: PLUS_STEPS },
  /** A PC Helper download (counted by the Worker for .exe / .sha256) or outbound Store/GitHub click: which target, and optionally where it came from. */
  helper_download: { first: HELPER_FILES, second: HELPER_SOURCES, optionalSecond: true },
  /** Which TikTok transport an editor connected over, once per tab session (never carries a username or address). */
  tiktok_transport: { first: TRANSPORTS, second: PAGES, optionalSecond: true },
};

const isEventName = (event) => Object.prototype.hasOwnProperty.call(EVENTS, event);

/** Whether `first` and `second` are exactly the labels this event allows. `second` is "" for events that have only one (or where the second is optional and omitted). */
export function labelsValid(event, first, second = "") {
  if (!isEventName(event)) return false;
  const spec = EVENTS[event];
  if (!spec.first.includes(first)) return false;
  if (!spec.second) return second === "";
  if (spec.optionalSecond && second === "") return true;
  return spec.second.includes(second);
}

/** What goes over the wire, for example {"e":"visit","a":"home","b":"tiktok"}. `b` is left out when there is no second label. */
export const encodeEvent = (event, first, second = "") => JSON.stringify(second ? { e: event, a: first, b: second } : { e: event, a: first });

/** Reads a request body. Anything that is not exactly one allowed event, with exactly its allowed labels, is null. */
export function parseEvent(text) {
  let body;
  try { body = JSON.parse(text); } catch { return null; }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  if (Object.keys(body).some((key) => key !== "e" && key !== "a" && key !== "b")) return null;
  const { e, a, b } = body;
  if (typeof e !== "string" || typeof a !== "string") return null;
  if (b !== undefined && typeof b !== "string") return null;
  const second = b ?? "";
  return labelsValid(e, a, second) ? { event: e, first: a, second } : null;
}

/** What is written to Workers Analytics Engine: the event, its labels, and (for an overlay opened on a real account) the scrambled code, counted as one. */
export const toDataPoint = ({ event, first, second }, id = "") => ({ indexes: [event], blobs: [event, first, second, id], doubles: [1] });

/** Which platform ("tiktok", "twitch", "both", or "") an overlay link or query string is for. */
export function platformOf(link = "") {
  const text = String(link || "");
  const q = text.indexOf("?");
  const params = new URLSearchParams(q >= 0 ? text.slice(q + 1) : text);
  const tiktok = (params.get("tiktok") ?? "").trim();
  const twitch = (params.get("twitch") ?? "").trim();
  const channel = (params.get("channel") ?? "").trim();
  if (tiktok && twitch) return "both";
  if (tiktok) return "tiktok";
  if (twitch && !channel) return "twitch";
  if (!channel) return "";
  return params.get("platform") === "twitch" ? "twitch" : "tiktok";
}

/** The page group of an address on the site. */
export function pageOf(pathname) {
  const path = String(pathname || "/");
  if (path === "/") return "home";
  if (path.startsWith("/editor")) return "editor";
  if (path.startsWith("/overlays")) return "overlays";
  for (const name of ["alerts", "gifts", "jar", "goal", "likers", "gifters", "labels", "counter", "timer", "tts", "songs", "outline", "matcha", "start", "actions", "gallery", "wheel", "giveaway", "poll", "throne", "battle", "hearts", "tools"]) if (path.startsWith("/" + name)) return name;
  if (path.startsWith("/guides") || path.startsWith("/looks")) return "guides";
  return "other";
}

/** The editor an address is, for "the link was copied", or "" for a page that has no link to copy. */
export function overlayOf(pathname) {
  const path = String(pathname || "/");
  if (path.startsWith("/matcha/alerts")) return "alerts";
  if (path.startsWith("/editor")) return "chat";
  for (const name of ["alerts", "gifts", "jar", "goal", "likers", "gifters", "labels", "counter", "timer", "tts", "songs", "outline", "matcha", "actions", "gallery", "wheel", "giveaway", "poll", "throne", "battle", "hearts"]) if (path.startsWith("/" + name)) return name;
  return "";
}

/** Which overlay page an address is, for the Worker's count ("" for anything else). */
export function loadOf(pathname) {
  const path = String(pathname || "").replace(/\/+$/, "");
  if (path === "/overlay") return "chat";
  const name = /^\/overlay\/([a-z]+)$/.exec(path)?.[1];
  return LOADS.includes(name) ? name : "";
}

/** A ?ref= label as one of REFS, or "" when it is not ours. Exact labels count as they are; a label that only starts like one of our channels counts as
 * that channel ("yt1", "ytshorts", "youtube-desc" are YouTube; "tt", "tiktokbio" are TikTok), so a tag made up for one video is still not lost. */
export function refParam(param = "") {
  const tag = String(param || "").trim().toLowerCase().slice(0, 40);
  if (!tag || tag === "other") return "";
  if (REFS.includes(tag)) return tag;
  if (/^(yt|youtube|shorts)/.test(tag)) return "youtube";
  if (/^(tt|tiktok)/.test(tag)) return "tiktok";
  if (/^(dc|discord)/.test(tag)) return "discord";
  if (/^(rd|reddit)/.test(tag)) return "reddit";
  return "";
}

/** Where a visit came from: a ?ref= label we put in a link wins, then the page it came from, in coarse groups. */
export function refOf(referrer, host = "", param = "") {
  const tagged = refParam(param);
  if (tagged) return tagged;
  let from = "";
  try { from = new URL(referrer).hostname.toLowerCase(); } catch { /* no referrer */ }
  if (!from || from === String(host).toLowerCase()) return "direct";
  const is = (...names) => names.some((n) => from === n || from.endsWith("." + n));
  if (is("tiktok.com")) return "tiktok";
  if (is("reddit.com", "redd.it")) return "reddit";
  if (is("discord.com", "discordapp.com")) return "discord";
  if (is("youtube.com", "youtu.be")) return "youtube";
  if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave|startpage)\./.test(from)) return "search";
  return "other";
}

/** Where a PC Helper download came from: ?ref= wins, same-site referrer is "site", otherwise the same coarse group as refOf. */
export function downloadSourceOf(referrer, host = "", param = "") {
  const tagged = refParam(param);
  if (tagged) return tagged;
  let from = "";
  try { from = new URL(referrer).hostname.toLowerCase(); } catch { /* no referrer */ }
  const own = String(host).toLowerCase().replace(/:\d+$/, "");
  if (from && own && from === own) return "site";
  return refOf(referrer, own, param);
}

/** The account an overlay link names ("tiktok:name" or "twitch:name"), whichever way the link says it, or "" for none. The Worker scrambles it; the editor's "check my setup" sends it. */
export function accountOf(params) {
  const tiktok = (params.get("tiktok") ?? "").trim().toLowerCase();
  const twitch = (params.get("twitch") ?? "").trim().toLowerCase();
  const channel = (params.get("channel") ?? "").trim().toLowerCase();
  const platform = params.get("platform") === "twitch" ? "twitch" : "tiktok";
  if (tiktok) return `tiktok:${tiktok.slice(0, 60)}`;
  if (twitch && !channel) return `twitch:${twitch.slice(0, 60)}`;
  return channel ? `${platform}:${channel.slice(0, 60)}` : "";
}
