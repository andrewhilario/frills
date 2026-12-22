// Adapter that wraps TikTools (@tiktool/live, MIT license) behind the exact same EventEmitter
// interface as `tiktok-live-connector`, so Room/Hub/map.mjs work identically with zero changes to
// overlay code. Supports both:
//   - mode: "direct"  (default) -> 1 REST call (/webcast/ws_credentials) -> direct TikTok WebSocket
//   - mode: "relayed"           -> managed pre-decoded JSON WebSocket (wss://api.tik.tools)
//
// Combined with `probeTikTokLiveDirect()`, offline channels cost 0 TikTools requests and 0 account checks.

import { EventEmitter } from "node:events";

export const TIKTOOLS_DEFAULT_URL = "https://api.tik.tools";

/** Reads TikTools + provider selection settings from environment variables. */
export function parseTikToolsConfig(env = process.env) {
  const apiKey = String(env.TIKTOOLS_API_KEY ?? "").trim();
  const rawMode = String(env.TIKTOOLS_MODE ?? "").trim().toLowerCase();
  const mode = rawMode === "relayed" ? "relayed" : "direct";
  const signServerUrl = String(env.TIKTOOLS_URL ?? "").trim().replace(/\/+$/, "") || TIKTOOLS_DEFAULT_URL;
  const rawProvider = String(env.TIKTOK_PROVIDER ?? "").trim().toLowerCase();
  const provider = ["tiktools", "euler", "auto"].includes(rawProvider) ? rawProvider : "auto";
  return { apiKey, mode, signServerUrl, provider };
}

/** Converts a TikTools `TikTokUser` object into the shape `helper/map.mjs` reads. */
export function adaptUser(u) {
  if (!u || typeof u !== "object") return null;
  const thumb = u.profilePicture || u.avatarUrl || "";
  const large = u.avatarLargeUrl || thumb;
  return {
    id: String(u.id ?? u.userId ?? ""),
    idStr: String(u.id ?? u.userId ?? ""),
    displayId: String(u.uniqueId ?? u.displayId ?? ""),
    uniqueId: String(u.uniqueId ?? u.displayId ?? ""),
    nickname: String(u.nickname ?? ""),
    ...(thumb ? { avatarThumb: { urlList: [thumb] } } : {}),
    ...(large ? { avatarMedium: { urlList: [large] } } : {}),
  };
}

/** Derives Frills's `userIdentity` role flags from TikTools user badges + streamer handle. */
export function adaptIdentity(u, channel = "") {
  const badges = Array.isArray(u?.badges)
    ? u.badges.map((b) => String(typeof b === "string" ? b : (b?.name ?? b?.label ?? b?.type ?? "")).toLowerCase())
    : [];
  const handle = String(u?.uniqueId ?? u?.displayId ?? "").trim().toLowerCase();
  const owner = String(channel ?? "").trim().replace(/^@+/, "").toLowerCase();
  return {
    isAnchor: u?.isHost === true || u?.isAnchor === true || Boolean(owner && handle && handle === owner),
    isModeratorOfAnchor: u?.isModerator === true || badges.some((b) => /\bmod(?:erator)?\b/.test(b)),
    isGiftGiverOfAnchor: u?.isGifter === true || Number(u?.gifterLevel) > 0 || badges.some((b) => /\b(?:gifter|gift|top\s*gifter)\b/.test(b)),
  };
}

export function adaptChat(e, channel = "") {
  if (e?.isHistory === true) return null;
  const user = adaptUser(e?.user);
  if (!user) return null;
  const emotes = Array.isArray(e?.emotes)
    ? e.emotes
        .filter((em) => em && (em.imageUrl || em.emoteImageUrl))
        .map((em) => ({
          placeInComment: Math.max(0, Math.round(Number(em.placeInComment) || 0)),
          emote: {
            emoteId: String(em.emoteId ?? ""),
            image: { imageUrl: String(em.imageUrl ?? em.emoteImageUrl ?? "") },
          },
        }))
    : [];
  return {
    common: { msgId: String(e?.msgId ?? "") },
    user,
    content: String(e?.comment ?? e?.content ?? ""),
    userIdentity: adaptIdentity(e?.user, channel),
    emotes,
  };
}

export function adaptEmoteChat(e, channel = "") {
  if (e?.isHistory === true) return null;
  const user = adaptUser(e?.user);
  if (!user) return null;
  const emoteUrl = String(e?.emoteUrl ?? "");
  return {
    common: { msgId: String(e?.msgId ?? "") },
    user,
    userIdentity: adaptIdentity(e?.user, channel),
    emoteList: emoteUrl ? [{ emoteId: String(e?.emoteId ?? ""), image: { imageUrl: emoteUrl } }] : [],
  };
}

export function adaptGift(e) {
  if (e?.isHistory === true) return null;
  const user = adaptUser(e?.user);
  if (!user) return null;
  const pic = String(e?.giftPictureUrl ?? e?.giftImageUrl ?? e?.gift?.pictureUrl ?? (typeof e?.gift?.image === "string" ? e.gift.image : "") ?? "");
  const type = Number(e?.giftType ?? (e?.combo ? 1 : 0)) || 0;
  return {
    common: { msgId: String(e?.msgId ?? "") },
    user,
    repeatCount: Math.max(1, Math.round(Number(e?.repeatCount) || 1)),
    repeatEnd: e?.repeatEnd === true,
    gift: {
      name: String(e?.giftName ?? ""),
      type,
      diamondCount: Math.max(0, Math.round(Number(e?.diamondCount) || 0)),
      ...(pic ? { image: { urlList: [pic] } } : {}),
    },
  };
}

export function adaptLike(e) {
  if (e?.isHistory === true) return null;
  const user = adaptUser(e?.user);
  if (!user) return null;
  return {
    common: { msgId: String(e?.msgId ?? "") },
    user,
    likeCount: Math.max(0, Math.round(Number(e?.likeCount ?? e?.count) || 0)),
    totalLikeCount: Math.max(0, Math.round(Number(e?.totalLikes ?? e?.totalLikeCount ?? e?.total) || 0)),
  };
}

export function adaptSocial(e) {
  if (e?.isHistory === true) return null;
  const user = adaptUser(e?.user);
  if (!user) return null;
  const action = String(e?.action ?? "").toLowerCase();
  const kind = action.includes("share") ? "share" : action.includes("follow") ? "follow" : "";
  if (!kind) return null;
  return { kind, payload: { common: { msgId: String(e?.msgId ?? "") }, user } };
}

export function adaptRoomUser(e) {
  return { viewerCount: Math.max(0, Math.round(Number(e?.viewerCount ?? e?.total) || 0)) };
}

/** Normalizes TikTools errors into the named error types `helper/rooms.mjs#classify()` understands. */
export function normalizeTikToolsError(err) {
  const code = String(err?.code ?? "");
  const msg = String(err?.message ?? err?.error ?? err?.reason ?? (typeof err === "string" ? err : "") ?? "");
  const combined = `${code} ${msg}`.trim();
  if (err?.name === "RateLimitError" || /\b429\b|rate.?limit/i.test(combined)) {
    const out = new Error(msg || "TikTools rate limit exceeded");
    out.name = "SignatureRateLimitError";
    const retrySec = Number(err?.retryAfter ?? err?.retry_after) || 0;
    // @tiktool/live reports retryAfter in seconds (from HTTP Retry-After header)
    out.retryAfter = retrySec > 0 ? (retrySec < 1000 ? retrySec * 1000 : retrySec) : 0;
    return out;
  }
  if (/not currently live|creator_offline|ended room|not live/i.test(combined)) {
    const out = new Error(msg || "User is offline");
    out.name = "UserOfflineError";
    return out;
  }
  if (/user_not_found|invalid.*uniqueId|doesn't exist/i.test(combined)) {
    const out = new Error("TikTok doesn't know that name. Check the spelling.");
    out.name = "InvalidUniqueIdError";
    return out;
  }
  return err instanceof Error ? err : new Error(msg || code || "TikTools connection error");
}

/** Why TikTools turns this key away (401/402/403 or an ended trial), or "" when it does not or cannot be asked. Never contains the key. */
async function refusalReason(url, apiKey, body) {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": apiKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.status_code === 0) return "";
    const why = String(data?.error || data?.message || `HTTP ${res.status}`);
    // their pricing page gives the ended-trial words but not the status they come with
    return [401, 402, 403].includes(res.status) || /evaluation period/i.test(why) ? why.replaceAll(apiKey, "<key>").slice(0, 120) : "";
  } catch {
    return "";
  }
}

/**
 * Drop-in connection wrapper over `@tiktool/live` (`TikTokLive`) implementing the interface
 * `helper/rooms.mjs` expects (`connect(roomId?)`, `disconnect()`, `roomId`, `roomInfo`, and events:
 * `chat`, `emote`, `gift`, `like`, `follow`, `share`, `roomUser`, `streamEnd`, `disconnected`, `websocketData`, `error`).
 */
export class TikToolsConnection extends EventEmitter {
  constructor(uniqueId, { apiKey, mode = "direct", signServerUrl = TIKTOOLS_DEFAULT_URL, ClientClass = null } = {}) {
    super();
    this.uniqueId = String(uniqueId ?? "").trim().replace(/^@+/, "");
    this.apiKey = String(apiKey ?? "").trim();
    this.mode = mode === "relayed" ? "relayed" : "direct";
    this.signServerUrl = String(signServerUrl ?? TIKTOOLS_DEFAULT_URL).trim().replace(/\/+$/, "") || TIKTOOLS_DEFAULT_URL;
    this.ClientClass = ClientClass;
    this.client = null;
    this.roomId = "";
    this.roomInfo = null;
    this.provider = "tiktools";
    this.closed = false;
  }

  async connect(presetRoomId = "") {
    if (!this.apiKey) {
      const err = new Error("TIKTOOLS_API_KEY is not set.");
      err.name = "SetupError";
      throw err;
    }
    let Client = this.ClientClass;
    if (!Client) {
      try {
        const mod = await import("@tiktool/live");
        Client = mod.TikTokLive;
      } catch {
        const err = new Error("The TikTools connector (@tiktool/live) isn't installed yet. Run: npm run tiktok:setup");
        err.name = "SetupError";
        throw err;
      }
    }
    const cleanRoomId = String(presetRoomId ?? "").trim();
    const client = new Client({
      uniqueId: this.uniqueId,
      apiKey: this.apiKey,
      signServerUrl: this.signServerUrl,
      mode: this.mode,
      autoReconnect: false,
      ...(cleanRoomId && this.mode === "direct" ? { roomId: cleanRoomId } : {}),
    });
    this.client = client;
    this.wire(client);
    try {
      await client.connect();
    } catch (err) {
      this.teardown(client);
      const out = normalizeTikToolsError(err);
      // The library throws TikTools' answer away: an ended trial or a bad key reads as "no credentials", or with no room id as "not live"
      // (which would tell a streamer who is LIVE that they are not). So ask once more for the reason.
      const path = /connection credentials/i.test(out.message) ? "ws_credentials" : !cleanRoomId && out.name === "UserOfflineError" ? "room_id" : "";
      const why = path && (await refusalReason(`${this.signServerUrl}/webcast/${path}`, this.apiKey, { unique_id: this.uniqueId, ...(cleanRoomId && { room_id: cleanRoomId }) }));
      if (why) throw new Error(`TikTools refused: ${why}`);
      throw out;
    }
    if (this.closed) {
      this.teardown(client);
      return;
    }
    this.roomId = String(client.roomId || cleanRoomId || "");
    this.roomInfo = { data: { status: 2 } };
  }

  wire(client) {
    const alive = () => this.emit("websocketData");
    client.on("roomInfo", (info) => {
      alive();
      if (info?.roomId) this.roomId = String(info.roomId);
      this.roomInfo = { data: { status: 2 } };
    });
    client.on("chat", (e) => {
      alive();
      const mapped = adaptChat(e, this.uniqueId);
      if (mapped) this.emit("chat", mapped);
    });
    client.on("emoteChat", (e) => {
      alive();
      const mapped = adaptEmoteChat(e, this.uniqueId);
      if (mapped) this.emit("emote", mapped);
    });
    client.on("gift", (e) => {
      alive();
      const mapped = adaptGift(e);
      if (mapped) this.emit("gift", mapped);
    });
    client.on("like", (e) => {
      alive();
      const mapped = adaptLike(e);
      if (mapped) this.emit("like", mapped);
    });
    client.on("social", (e) => {
      alive();
      const res = adaptSocial(e);
      if (res) this.emit(res.kind, res.payload);
    });
    client.on("roomUserSeq", (e) => {
      alive();
      this.emit("roomUser", adaptRoomUser(e));
    });
    client.on("member", alive);
    client.on("event", alive);
    client.on("streamEnd", () => {
      this.emit("streamEnd");
    });
    client.on("disconnected", () => {
      if (!this.closed) this.emit("disconnected");
    });
    client.on("error", (err) => {
      this.emit("error", normalizeTikToolsError(err));
    });
  }

  teardown(client) {
    if (!client) return;
    try {
      if (typeof client.destroy === "function") client.destroy();
      else if (typeof client.disconnect === "function") client.disconnect();
    } catch { /* already closed */ }
    if (this.client === client) this.client = null;
  }

  disconnect() {
    if (this.closed) return;
    this.closed = true;
    const c = this.client;
    this.teardown(c);
    this.emit("disconnected");
  }
}
