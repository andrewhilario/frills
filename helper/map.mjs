// TikTok's events -> the chat messages Frills draws. Pure functions: no network and no TikTok library needed, so they can be tested alone.
// The shapes below are what tiktok-live-connector 2.5.0 really delivers (checked against a live room on 2026-10-07): the text is in
// `content`, the person is `user` (`displayId` is their @name, `id` their number, `nickname` what is shown), and what they are to the
// streamer is in `userIdentity`. Older versions used `comment` and `uniqueId`, so those are read too.

import { isAvatarUrl } from "../src/js/tiktok.js";

/** One line of plain text: no control characters, no runs of spaces, at most `max` characters. */
const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The address of a chatter's profile picture, or "". TikTok lists several addresses per picture (the same image on other servers, as
 * WebP and as JPEG); the first one the page may load is used. HEIC is skipped because browsers can't draw it.
 */
export function avatarUrl(user) {
  for (const image of [user?.avatarThumb, user?.avatarMedium, user?.avatarLarge]) {
    for (const address of Array.isArray(image?.urlList) ? image.urlList : []) if (isAvatarUrl(address)) return address;
  }
  return "";
}

/**
 * The big picture of a chatter, or "": TikTok lists three sizes (the small one is only about 100 px wide, the medium one 720, the large one 1080). An alert card
 * draws the picture large, where the small one looks blurry, so alerts carry this one too. The medium one is enough (and a lot lighter than the large one).
 */
export function avatarHdUrl(user) {
  for (const image of [user?.avatarMedium, user?.avatarLarge, user?.avatarLarger]) {
    for (const address of Array.isArray(image?.urlList) ? image.urlList : []) if (isAvatarUrl(address)) return address;
  }
  return "";
}

/**
 * The pictures of TikTok emotes in a chat message: [{ at, url }], where `at` is the place in the text the picture goes (TikTok sends the
 * words without the emotes and says where each one belongs). Only addresses a page may load are kept, at most 8, in order.
 */
export function emotePics(list, textLength = 0) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (out.length >= 8) break;
    const emote = item?.emote ?? item; // a chat line wraps each emote with its place; an emote-only message lists them bare
    const image = emote?.image;
    const url = [image?.imageUrl, emote?.emoteImageUrl, ...(Array.isArray(image?.url) ? image.url : []), ...(Array.isArray(image?.urlList) ? image.urlList : []), ...(Array.isArray(image?.mUrls) ? image.mUrls : [])].find((u) => isAvatarUrl(u));
    if (!url) continue;
    const at = Math.max(0, Math.min(textLength, Math.round(Number(item?.placeInComment) || 0)));
    out.push({ at, url });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** A chat event -> a message, or null when there is nothing to draw. */
export function mapChat(d) {
  const text = clean(d?.content ?? d?.comment, 300);
  const u = d?.user;
  const pics = emotePics(d?.emotes ?? d?.emotesList, Array.from(text).length);
  if ((!text && !pics.length) || !u) return null;
  const handle = clean(u.displayId ?? u.uniqueId, 40);
  const who = d.userIdentity ?? {};
  return {
    id: clean(d.common?.msgId ?? d.msgId, 60),
    user: clean(u.idStr || u.id || u.userId || handle, 40),
    name: clean(u.nickname, 40) || handle || "viewer",
    text,
    mod: who.isModeratorOfAnchor === true,
    gifter: who.isGiftGiverOfAnchor === true,
    gift: false,
    avatar: avatarUrl(u),
    // Who it is: their @name, and whether TikTok says they are the streamer. Song requests use these so "!next" can be the streamer's.
    login: handle,
    host: who.isAnchor === true,
    ...(pics.length ? { pics } : {}),
  };
}

/** A message that is only emotes (a subscriber's sticker) -> a message with no words, or null when none of the pictures can be shown. */
export function mapEmoteChat(d) {
  const u = d?.user;
  const pics = emotePics(d?.emoteList ?? d?.emotes ?? [], 0);
  if (!u || !pics.length) return null;
  const handle = clean(u.displayId ?? u.uniqueId, 40);
  const who = d.userIdentity ?? {};
  return {
    id: clean(d.common?.msgId ?? d.msgId, 60),
    user: clean(u.idStr || u.id || u.userId || handle, 40),
    name: clean(u.nickname, 40) || handle || "viewer",
    text: "",
    mod: who.isModeratorOfAnchor === true,
    gifter: who.isGiftGiverOfAnchor === true,
    gift: false,
    avatar: avatarUrl(u),
    login: handle,
    host: who.isAnchor === true,
    pics,
  };
}

/**
 * A gift event -> a message like "sent Rose ×3", or null. Some gifts come as a streak that counts up: those arrive again and again,
 * and only the last one (repeatEnd) carries the final count, so that is the only one shown.
 */
export function mapGift(d) {
  const u = d?.user;
  if (!u) return null;
  const gift = d.gift ?? d.giftDetails ?? {};
  const streak = Number(gift.type ?? gift.giftType) === 1;
  if (streak && !d.repeatEnd) return null;
  const name = clean(gift.name ?? gift.giftName ?? d.giftName, 40) || "a gift";
  const count = Math.max(1, Math.min(9999, Math.round(Number(d.repeatCount) || Number(d.groupCount) || 1)));
  const handle = clean(u.displayId ?? u.uniqueId, 40);
  return {
    id: clean(d.common?.msgId ?? d.msgId, 60),
    user: clean(u.idStr || u.id || u.userId || handle, 40),
    name: clean(u.nickname, 40) || handle || "viewer",
    text: `sent ${name} ×${count}`,
    mod: false,
    gifter: true,
    gift: true,
    avatar: avatarUrl(u),
  };
}

/** A moderator's delete event -> the message ids and the person ids whose messages go. */
export function mapDelete(d) {
  const list = (v) => (Array.isArray(v) ? v.map((x) => clean(x, 60)).filter(Boolean) : []);
  return { ids: list(d?.deleteMsgIds), users: list(d?.deleteUserIds) };
}

// ── Alerts: the events a page asks for with ?events=follow,gift,share ────────────────────────────────────────────────────────────
// One SSE event named "alert", whose data says what it is (`kind`). Pages only get the kinds they asked for.

export const ALERT_KINDS = ["follow", "gift", "share", "like", "battle", "box"];

const person = (d) => {
  const u = d?.user;
  if (!u) return null;
  const handle = clean(u.displayId ?? u.uniqueId, 40);
  const hd = avatarHdUrl(u);
  return {
    id: clean(d.common?.msgId ?? d.msgId, 60),
    user: clean(u.idStr || u.id || u.userId || handle, 40),
    name: clean(u.nickname, 40) || handle || "viewer",
    avatar: avatarUrl(u),
    ...(hd ? { avatarHd: hd } : {}), // (only when TikTok sent one: an older relay, or a chatter with no big picture, sends just the small one)
  };
};

/** Someone followed -> { kind: "follow", id, user, name, avatar }, or null. */
export function mapFollow(d) {
  const p = person(d);
  return p && { kind: "follow", ...p };
}

/** Someone shared the LIVE -> { kind: "share", ... }, or null. */
export function mapShare(d) {
  const p = person(d);
  return p && { kind: "share", ...p };
}

/**
 * A viewer's treasure box -> { kind: "box", id, user, name, avatar, diamonds }, or null. TikTok names each box twice: when it appears (display 1, with who sent it) and when it
 * goes (display 2, without). Only a box a person paid for (business 1) counts: the others are TikTok's own. `diamonds` is TikTok's number for what is inside.
 */
export function mapBox(d) {
  const box = d?.envelopeInfo;
  const name = clean(box?.sendUserName, 40);
  if (Number(d?.display) !== 1 || Number(box?.businessType) !== 1 || !name) return null;
  return { kind: "box", id: clean(box.envelopeId, 60), user: clean(box.sendUserId, 40), name, avatar: avatarUrl({ avatarThumb: box.sendUserAvatar }), diamonds: whole(box.diamondCount, 1000000) };
}

/** The first picture address of a gift that a page may load (TikTok's own picture servers), or "". */
function giftPicture(gift) {
  for (const image of [gift?.image, gift?.giftImage, gift?.icon]) {
    for (const address of Array.isArray(image?.urlList) ? image.urlList : []) if (isAvatarUrl(address)) return address;
  }
  return "";
}

/**
 * A gift -> { kind: "gift", ..., gift: name, picture, diamonds (each), count, total (diamonds x count) }, or null. A streak that is
 * still counting up is skipped, like mapGift: only its last event, with the final count, is an alert.
 */
export function mapGiftAlert(d) {
  const p = person(d);
  if (!p) return null;
  const gift = d.gift ?? d.giftDetails ?? {};
  const streak = Number(gift.type ?? gift.giftType) === 1;
  if (streak && !d.repeatEnd) return null;
  const count = Math.max(1, Math.min(9999, Math.round(Number(d.repeatCount) || Number(d.groupCount) || 1)));
  const diamonds = Math.max(0, Math.min(1000000, Math.round(Number(gift.diamondCount ?? gift.diamond_count ?? d.diamondCount) || 0)));
  return { kind: "gift", ...p, gift: clean(gift.name ?? gift.giftName ?? d.giftName, 40) || "a gift", picture: giftPicture(gift), diamonds, count, total: diamonds * count };
}

/**
 * A like event -> { kind: "like", id, user, name, avatar, count, total }, or null. `count` is how many taps this one event carries (TikTok
 * batches them) and `total` is the room's running total. The Room adds them up per person before they leave the relay.
 */
export function mapLike(d) {
  const p = person(d);
  if (!p) return null;
  const count = Math.max(0, Math.min(100000, Math.round(Number(d.likeCount ?? d.count) || 0)));
  if (!count) return null;
  return { kind: "like", ...p, count, total: Math.max(0, Math.round(Number(d.totalLikeCount ?? d.total) || 0)) };
}

const whole = (value, max) => Math.max(0, Math.min(max, Math.round(Number(value) || 0)));

/**
 * A battle between two hosts -> { id, state, endsAt, sides: [the streamer, the other host] }, each side { id, name, avatar, score }, or null when the event says nothing new.
 * Two events make one battle: the start and the end (LinkMicBattle) carry the names and pictures, the scores in between (LinkMicArmies) carry only ids, so what `before` (the last
 * answer) knew is kept. `user` is the account's @name and `host` its number ("" when not known), to tell which side is the streamer. Only one against one (battleType 1).
 * `state` is "on", "done" (the time is up, the scores are final) or "off" (called off).
 */
export function mapBattle(d, { user, host = "", before = null, now = Date.now() }) {
  const set = d?.battleSettings ?? {};
  const id = clean(d?.battleId ?? set.battleId, 40);
  if (!id || Number(set.battleType) !== 1) return null;
  const same = before?.id === id ? before : null;
  if (same && same.state !== "on") return null; // a late score after the end changes nothing
  const state = d.action === undefined ? (Number(set.status) === 1 ? "on" : "") : { 3: "off", 4: "on", 5: "done", 6: Object.keys(d.battleResult ?? {}).length ? "done" : "off" }[d.action]; // (6: cut short; 1, 2 and 7: asked, refused, accepted)
  if (!state) return null;

  const people = new Map((Array.isArray(d.anchorsInfo) ? d.anchorsInfo : []).map((a) => [String(a?.key ?? ""), a?.value?.user]));
  const scores = new Map();
  for (const [key, side] of Object.entries(d.armies ?? {})) if (side?.hostscore !== undefined) scores.set(key, side.hostscore);
  for (const [key, side] of Object.entries(d.battleResult ?? {})) scores.set(key, side?.score); // the final word
  const ids = same ? same.sides.map((s) => s.id) : people.size ? [...people.keys()] : [...scores.keys()];
  if (ids.length !== 2) return null;
  const own = same?.sides[0].id ?? ids.find((key) => clean(people.get(key)?.displayId, 40).toLowerCase() === user) ?? ids.find((key) => key === host);
  if (!own) return null; // nothing says which side is the streamer

  const sides = [own, ids.find((key) => key !== own)].map((key, i) => {
    const old = same?.sides[i];
    const u = people.get(key);
    return { id: key, name: clean(u?.nickName ?? u?.nickname, 40) || old?.name || (i ? "Opponent" : user), avatar: avatarUrl(u) || old?.avatar || "", score: whole(scores.get(key) ?? old?.score, 1e9) };
  });
  // What is left is read from TikTok's own two times, so a wrong clock here does not matter. A small difference is only how long the event was on its way.
  const left = whole(Number(set.startTimeMs) + (Number(set.duration) + (Number(set.extraDurationSecond) || 0)) * 1000 - (Number(d.common?.createTime) || now), 3600000);
  const endsAt = same && Math.abs(same.endsAt - now - left) < 2000 ? same.endsAt : now + left;
  return { id, state, endsAt: state === "on" ? endsAt : now, sides };
}

/** The name one of the rarely seen events is counted under (see Hub.seeRare), so we learn which alerts are worth making. A box counts once, when it appears: a viewer's, TikTok's own (business 20 and 21), or its number for the kinds we have not met; 19 is a Super Fan box, which has its own event. */
export function rareKind(event, d) {
  if (event !== "envelope") return { subNotify: "sub", superFan: "superFan", superFanJoin: "superFanJoin", superFanBox: "superFanBox" }[event];
  const business = Number(d?.envelopeInfo?.businessType);
  if (Number(d?.display) !== 1 || business === 19) return "";
  return mapBox(d) ? "viewerBox" : business === 20 || business === 21 ? "tiktokBox" : `box${whole(business, 99)}`;
}
