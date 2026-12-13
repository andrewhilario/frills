// The TikTok parts that need no browser and no network: what counts as a TikTok name, how a message from the helper is checked, how
// TikTok's own events become Frills messages, and how the links and status lines read.

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { acceptAlert, acceptMessage, cleanTikTokUser, connectTikTok, explainRefusal, isAvatarUrl, overlayFromPath } from "../src/js/tiktok.js";
import { acceptInfo } from "../src/js/info.js";
import { cleanName, statusText } from "../src/js/connect.js";
import { overlayUrl } from "../src/js/settings.js";
import { matchaOverlayUrl } from "../src/js/matcha.js";
import { classify } from "../helper/rooms.mjs";
import { avatarHdUrl, avatarUrl, mapChat, mapDelete, mapFollow, mapGift } from "../helper/map.mjs";

test("a TikTok name is letters, numbers, underscores and dots, with or without an @ or a link around it", () => {
  assert.equal(cleanTikTokUser("  @Some_Name.9 "), "some_name.9");
  assert.equal(cleanTikTokUser("tv_asahi_news"), "tv_asahi_news");
  assert.equal(cleanTikTokUser("https://www.tiktok.com/@officialgeilegisela/live"), "officialgeilegisela");
  assert.equal(cleanTikTokUser("tiktok.com/@a.b?lang=en"), "a.b");
  for (const bad of ["", "a", "x".repeat(25), "has space", "name.", "a\r\nb", "naïve", "../x", "@", null, undefined]) assert.equal(cleanTikTokUser(bad), "", String(bad));
});

test("cleanName picks the rules of the chosen platform", () => {
  assert.equal(cleanName("tiktok", "@Pond.Pal"), "pond.pal"); // a dot is fine on TikTok
  assert.equal(cleanName("twitch", "@Pond.Pal"), ""); // and not on Twitch
  assert.equal(cleanName("twitch", "#Pond_Pal"), "pond_pal");
});

test("a message from the helper is checked field by field before it is drawn", () => {
  assert.deepEqual(acceptMessage({ id: "1", user: "9", name: "Mochi", text: "hi!", mod: true, gifter: true, login: "mochi", host: true, extra: "<img>" }), {
    id: "1", user: "9", name: "Mochi", text: "hi!", color: null, mod: true, gift: false, gifter: true, avatar: "", login: "mochi", host: true, emotes: [], source: "tiktok",
  });
  assert.equal(acceptMessage({ id: "1", name: "Mochi", text: "   " }), null);
  assert.equal(acceptMessage({ id: "1", name: "", text: "hi" }), null);
  assert.equal(acceptMessage(null), null);
  assert.equal(acceptMessage("hi"), null);
  const long = acceptMessage({ name: "n".repeat(200), text: "t".repeat(2000) });
  assert.equal(long.text.length, 300);
  assert.equal(long.name.length, 60);
  const sneaky = acceptMessage({ name: "x", text: "y", mod: "yes", gift: 1, emotes: [{ id: "1", start: 0, end: 0 }], color: "#ff0000" });
  assert.equal(sneaky.mod, false, "only a real true counts");
  assert.equal(sneaky.gift, false);
  assert.deepEqual(sneaky.emotes, []);
  assert.equal(sneaky.color, null, "TikTok has no name colors");
});

// What tiktok-live-connector 2.5.0 really sends (shape taken from a live room on 2026-10-07; the words here are made up).
const chat = (over = {}) => ({
  common: { msgId: "7000000000000000001", createTime: "1790000000000" },
  user: { id: "6800000000000000001", idStr: "", displayId: "pond.pal", nickname: "Pond Pal", userRole: 0, isFollower: false },
  content: "hello from the pond",
  userIdentity: { isGiftGiverOfAnchor: false, isSubscriberOfAnchor: false, isMutualFollowingWithAnchor: false, isFollowerOfAnchor: false, isModeratorOfAnchor: false, isAnchor: false },
  emotes: [],
  ...over,
});

test("a TikTok chat event becomes a Frills message", () => {
  assert.deepEqual(mapChat(chat()), { id: "7000000000000000001", user: "6800000000000000001", name: "Pond Pal", text: "hello from the pond", mod: false, gifter: false, gift: false, avatar: "", login: "pond.pal", host: false });
  const mod = mapChat(chat({ userIdentity: { isModeratorOfAnchor: true, isGiftGiverOfAnchor: true } }));
  assert.equal(mod.mod, true);
  assert.equal(mod.gifter, true);
  assert.equal(mapChat(chat({ userIdentity: { isAnchor: true } })).host, true, "TikTok says who the streamer is");
});

test("a chat event with no text or no person is skipped, and odd text is tidied to one line", () => {
  assert.equal(mapChat(chat({ content: "" })), null);
  assert.equal(mapChat(chat({ content: "   \n  " })), null);
  assert.equal(mapChat(chat({ user: undefined })), null);
  assert.equal(mapChat(null), null);
  assert.equal(mapChat(chat({ content: "two\nlines\t and   spaces\u0007" })).text, "two lines and spaces");
  assert.equal(mapChat(chat({ content: "x".repeat(900) })).text.length, 300);
});

test("a name falls back to the @name, and older library shapes still work", () => {
  assert.equal(mapChat(chat({ user: { id: "1", displayId: "pond.pal", nickname: "" } })).name, "pond.pal");
  const old = mapChat({ comment: "old shape", msgId: "5", user: { userId: "77", uniqueId: "someone", nickname: "Someone" } });
  assert.deepEqual(old, { id: "5", user: "77", name: "Someone", text: "old shape", mod: false, gifter: false, gift: false, avatar: "", login: "someone", host: false });
});

const PICTURE = "https://p16-common-sign.tiktokcdn-us.com/tos-useast5-avt-0068-tx/abc~tplv-tiktokx-cropcenter:100:100.webp?dr=1&x-expires=1790000000&x-signature=zzz";

test("only pictures from TikTok's picture servers, or a drawing inside the address, are accepted", () => {
  assert.equal(isAvatarUrl(PICTURE), true);
  assert.equal(isAvatarUrl("https://p19-common-sign.tiktokcdn.com/a~tplv.jpeg?x=1"), true);
  assert.equal(isAvatarUrl("https://p16-common-sign.tiktokcdn-eu.com/a.webp"), true);
  assert.equal(isAvatarUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), true);
  for (const bad of [
    "http://p16.tiktokcdn.com/a.webp", // not https
    "https://evil.example/a.webp",
    "https://tiktokcdn.com.evil.example/a.webp", // a look-alike host
    "https://nottiktokcdn.com/a.webp",
    "https://user:pass@p16.tiktokcdn.com/a.webp",
    "https://p16.tiktokcdn.com/a.heic", // a browser can't draw it
    "javascript:alert(1)",
    "data:text/html;base64,PGI+",
    "data:image/svg+xml,<svg onload=alert(1)>", // not base64
    "https://p16.tiktokcdn.com/" + "a".repeat(700),
    "", null, undefined, 42, {},
  ]) assert.equal(isAvatarUrl(bad), false, String(bad).slice(0, 60));
});

test("a message from the helper keeps a good picture address and drops a bad one", () => {
  assert.equal(acceptMessage({ name: "Ann", text: "hi", avatar: PICTURE }).avatar, PICTURE);
  assert.equal(acceptMessage({ name: "Ann", text: "hi", avatar: "https://evil.example/a.webp" }).avatar, "");
  assert.equal(acceptMessage({ name: "Ann", text: "hi" }).avatar, "");
});

test("the profile picture is the first address that may be loaded, skipping ones a browser can't draw", () => {
  const user = (list) => ({ avatarThumb: { urlList: list } });
  assert.equal(avatarUrl(user([PICTURE, "https://p16-common-sign.tiktokcdn.com/b.jpeg"])), PICTURE);
  assert.equal(avatarUrl(user(["https://p16-common-sign.tiktokcdn.com/a.heic", "https://p16-common-sign.tiktokcdn.com/b.jpeg"])), "https://p16-common-sign.tiktokcdn.com/b.jpeg");
  assert.equal(avatarUrl(user(["https://evil.example/a.webp", PICTURE])), PICTURE, "a stranger's address is passed over");
  assert.equal(avatarUrl({ avatarThumb: { urlList: [] }, avatarMedium: { urlList: [PICTURE] } }), PICTURE, "the medium size is the fallback");
  assert.equal(avatarUrl(user(["https://evil.example/a.webp"])), "");
  assert.equal(avatarUrl({}), "");
  assert.equal(avatarUrl(null), "");
  assert.equal(mapChat(chat({ user: { id: "1", displayId: "pond.pal", nickname: "Pond Pal", avatarThumb: { urlList: [PICTURE] } } })).avatar, PICTURE);
  assert.equal(mapGift({ common: { msgId: "g" }, user: { id: "7", displayId: "ann", nickname: "Ann", avatarThumb: { urlList: [PICTURE] } }, gift: { name: "Rose", type: 2 }, repeatCount: 1 }).avatar, PICTURE);
});

test("a gift shows once: a streak waits for its last event, a single gift shows straight away", () => {
  const gift = (over = {}) => ({ common: { msgId: "g1" }, user: { id: "1", displayId: "a", nickname: "Ann" }, gift: { name: "Rose", type: 1 }, repeatCount: 3, repeatEnd: 0, ...over });
  assert.equal(mapGift(gift()), null, "a streak still counting");
  const done = mapGift(gift({ repeatEnd: 1 }));
  assert.equal(done.text, "sent Rose ×3");
  assert.equal(done.gift, true);
  assert.equal(done.gifter, true);
  assert.equal(mapGift(gift({ gift: { name: "Heart", type: 2 }, repeatCount: 0 })).text, "sent Heart ×1");
  assert.equal(mapGift(gift({ gift: {}, repeatEnd: 1 })).text, "sent a gift ×3");
  assert.equal(mapGift({ gift: { name: "Rose" } }), null, "nobody sent it");
  assert.equal(mapGift(gift({ gift: { name: "Rose", type: 2 }, repeatCount: 1e9 })).text, "sent Rose ×9999");
});

test("a moderator's delete event lists what to remove", () => {
  assert.deepEqual(mapDelete({ deleteMsgIds: ["1", "2"], deleteUserIds: ["9"] }), { ids: ["1", "2"], users: ["9"] });
  assert.deepEqual(mapDelete({}), { ids: [], users: [] });
  assert.deepEqual(mapDelete(null), { ids: [], users: [] });
});

test("errors from the connector are sorted into the three that need different handling", () => {
  const named = (name, message = "") => Object.assign(new Error(message), { name });
  class UserOfflineError extends Error {}
  class SignatureRateLimitError extends Error {}
  assert.equal(classify(new UserOfflineError("offline")).kind, "offline");
  assert.equal(classify(new SignatureRateLimitError("slow down")).kind, "limited");
  assert.equal(classify(named("Error", "HTTP 429 Too Many Requests")).kind, "limited");
  assert.equal(classify(named("SetupError", "run npm run tiktok:setup")).kind, "fatal");
  assert.equal(classify(named("InvalidUniqueIdError")).kind, "fatal");
  assert.equal(classify(new Error("socket hang up")).kind, "failed");
  assert.equal(classify(undefined).kind, "failed");
});

test("TikTok links carry the platform and Twitch links stay as they were", () => {
  assert.equal(overlayUrl("http://127.0.0.1:8765/overlay/", { channel: "pond.pal", platform: "tiktok" }), "http://127.0.0.1:8765/overlay/?channel=pond.pal&platform=tiktok");
  assert.equal(overlayUrl("https://x.test/overlay/", { channel: "somename" }), "https://x.test/overlay/?channel=somename");
  assert.equal(overlayUrl("https://x.test/overlay/", { channel: "", platform: "tiktok" }), "https://x.test/overlay/?", "no name, no platform part");
  assert.match(matchaOverlayUrl("http://127.0.0.1:8765/overlay/", { channel: "pond.pal", platform: "tiktok" }), /^http:\/\/127\.0\.0\.1:8765\/overlay\/\?channel=pond\.pal&platform=tiktok&style=latte/);
  assert.doesNotMatch(matchaOverlayUrl("https://x.test/overlay/", { channel: "somename" }), /platform/);
});

test("status lines read the same for both platforms and name the right kind of account", () => {
  assert.equal(statusText({ state: "connecting", channel: "pond.pal", platform: "tiktok" }), "Connecting to @pond.pal…");
  assert.equal(statusText({ state: "connecting", channel: "pondpal" }), "Connecting to #pondpal…");
  assert.match(statusText({ state: "connected", channel: "pond.pal", platform: "tiktok" }), /^Connected to TikTok\. Waiting for the first chat message\. Real chat only shows while you are LIVE\.$/, "connected does not claim to be reading");
  assert.equal(statusText({ state: "reading", channel: "pond.pal", platform: "tiktok" }), "Reading @pond.pal's LIVE chat");
  assert.match(statusText({ state: "silent", platform: "tiktok" }), /Are you LIVE\?.*press Disconnect and then Connect again/);
  assert.equal(statusText({ state: "connected", channel: "frills_demo", platform: "tiktok", detail: "Practice chat made up by Frills." }), "Practice chat made up by Frills.", "a detail from the helper wins");
  assert.match(statusText({ state: "offline", channel: "pond.pal", platform: "tiktok" }), /@pond\.pal isn't live right now/);
  assert.match(statusText({ state: "limited", platform: "tiktok" }), /busy/);
  assert.match(statusText({ state: "helper-lost", platform: "tiktok" }), /Frills helper/);
  assert.equal(statusText({ state: "error", detail: "Nope" }), "Nope");
  assert.equal(statusText({ state: "whatever" }), "");
});

// A pretend EventSource, so the page side can be checked without a page or a helper.
function fakeEventSource() {
  const handlers = {};
  const source = {
    readyState: 1,
    closed: false,
    onerror: null,
    addEventListener: (name, fn) => { (handlers[name] ??= []).push(fn); },
    close() { this.closed = true; },
    send: (name, data) => (handlers[name] ?? []).forEach((fn) => fn({ data: typeof data === "string" ? data : JSON.stringify(data) })),
  };
  return source;
}

test("the page side turns the helper's events into feed calls and status lines", () => {
  const source = fakeEventSource();
  let url = "";
  const seen = { messages: [], removed: [], cleared: [], status: [] };
  const conn = connectTikTok({
    user: "@Pond.Pal",
    eventSourceFactory: (u) => { url = u; return source; },
    onMessage: (m) => seen.messages.push(m),
    onRemove: (r) => seen.removed.push(r),
    onClear: (c) => seen.cleared.push(c),
    onStatus: (s) => seen.status.push(`${s.state}${s.fatal ? "!" : ""}`),
  });
  assert.equal(url, "/tiktok/stream?user=pond.pal");
  source.send("status", { state: "connected" });
  source.send("chat", { id: "1", user: "9", name: "Ann", text: "hi", mod: true });
  source.send("chat", { id: "2", name: "", text: "dropped: no name" });
  source.send("chat", "{ this is not json");
  source.send("remove", { id: "1" });
  source.send("clear", { user: "9" });
  source.send("status", { state: "error", detail: "TikTok doesn't know that name.", fatal: true });
  assert.deepEqual(seen.status, ["connecting", "connected", "error!"]);
  assert.deepEqual(seen.messages.map((m) => m.text), ["hi"]);
  assert.equal(seen.messages[0].mod, true);
  assert.deepEqual(seen.removed, [{ id: "1" }]);
  assert.deepEqual(seen.cleared, [{ user: "9" }]);
  // the browser retrying by itself is "lost the helper", and so is the browser giving up on a stream that had worked (see the next tests)
  source.readyState = 0;
  source.onerror();
  source.readyState = 2;
  source.onerror();
  assert.deepEqual(seen.status.slice(3), ["helper-lost", "helper-lost"], "a stream that had worked is tried again, not given up on");
  conn.stop();
  assert.equal(source.closed, true);
  source.send("chat", { id: "3", name: "Late", text: "after stop" });
  assert.equal(seen.messages.length, 1, "nothing is drawn after stop");
  assert.equal(seen.status.at(-1), "stopped");
});

test("a bad TikTok name fails at once, without opening a connection", () => {
  let opened = false;
  const status = [];
  connectTikTok({ user: "no spaces allowed", eventSourceFactory: () => { opened = true; return fakeEventSource(); }, onStatus: (s) => status.push(s) });
  assert.equal(opened, false);
  assert.equal(status[0].state, "error");
  assert.equal(status[0].fatal, true);
});

test("the page side passes the account's details on as they came, and acceptInfo keeps only what is sound", () => {
  const source = fakeEventSource();
  const infos = [];
  connectTikTok({ user: "pond.pal", eventSourceFactory: () => source, onInfo: (i) => infos.push(i) });
  source.send("info", { followers: 81371, viewers: 40 });
  source.send("info", "{ not json");
  assert.deepEqual(infos, [{ followers: 81371, viewers: 40 }], "a damaged event is skipped and the rest comes as it was sent");
  assert.deepEqual(acceptInfo({ followers: 81371 }), { live: false, followers: 81371, viewers: 0 });
  assert.deepEqual(acceptInfo({ followers: 81371, viewers: 1234.6, live: true }), { live: true, followers: 81371, viewers: 1235 });
  for (const odd of [{ followers: "lots" }, { followers: -5 }, { followers: 1e12 }, { viewers: -3 }, { viewers: 1e12 }, { viewers: "many" }, {}, null, undefined, "x"]) assert.equal(acceptInfo(odd), null, JSON.stringify(odd));
  assert.deepEqual(acceptInfo({ live: true }), { live: true, followers: 0, viewers: 0 }, "the room being LIVE is passed on on its own");
  assert.equal(acceptInfo({ live: "yes" }), null);
  // the Gift Gallery editor is also told which gifts the account can be sent: [name, diamonds] pairs, anything unsound dropped
  assert.deepEqual(acceptInfo({ gifts: [["Rose", 1], ["  Galaxy\n", 1000.4], ["", 5], ["Bad", -1], ["Huge", 1e9], "x", null, ["NoPrice"]] }), { live: false, followers: 0, viewers: 0, gifts: [["Rose", 1], ["Galaxy", 1000]] });
  assert.equal(acceptInfo({ gifts: [] }), null);
  assert.equal(acceptInfo({ gifts: "Rose" }), null);
  assert.equal(acceptInfo({ followers: 5, gifts: [["Rose", 1]] }).gifts.length, 1);
  assert.equal(acceptInfo({ followers: 5 }).gifts, undefined, "no list, no key");
  assert.equal(acceptInfo({ gifts: Array.from({ length: 900 }, (_, i) => [`G${i}`, i]) }).gifts.length, 500, "capped");
});

// ── TikTok's own emotes: pictures put in the words at the places TikTok names ───────────────────────────────────────────────────

import { emotePics, mapEmoteChat } from "../helper/map.mjs";

const EMOTE = "https://p16-webcast.tiktokcdn.com/webcast-va/emote_rose.webp";
const withEmote = (place, url = EMOTE) => ({ placeInComment: place, emote: { emoteId: "1", image: { imageUrl: url } } });
const person = { idStr: "6800000000000000001", displayId: "pond.pal", nickname: "Pond Pal" };

test("emotes in a chat message become pictures with their place in the words, in order, and only from TikTok's picture servers", () => {
  const m = mapChat({ common: { msgId: "m1" }, user: person, content: "hello world", emotes: [withEmote(11), withEmote(6, "https://p19-webcast.tiktokcdn-us.com/b.webp")] });
  assert.deepEqual(m.pics, [{ at: 6, url: "https://p19-webcast.tiktokcdn-us.com/b.webp" }, { at: 11, url: EMOTE }], "sorted by place");
  assert.equal(mapChat({ user: person, content: "plain" }).pics, undefined, "no emotes, no pics at all");
  assert.equal(mapChat({ user: person, content: "x", emotes: [withEmote(0, "https://evil.example/a.png")] }).pics, undefined, "another server is never used");
  assert.equal(mapChat({ user: person, content: "x", emotes: [withEmote(0, "http://p16-webcast.tiktokcdn.com/a.webp")] }).pics, undefined, "and not over http");
  assert.deepEqual(mapChat({ user: person, content: "abc", emotes: [withEmote(99)] }).pics, [{ at: 3, url: EMOTE }], "a place past the end goes to the end");
  assert.deepEqual(mapChat({ user: person, content: "abc", emotes: [withEmote(-4)] }).pics, [{ at: 0, url: EMOTE }]);
  assert.equal(mapChat({ user: person, content: "x", emotes: Array.from({ length: 20 }, () => withEmote(0)) }).pics.length, 8, "at most eight");
});

test("a chat message that is only emotes is a message with no words, and nothing at all is still nothing", () => {
  const only = mapChat({ common: { msgId: "m2" }, user: person, content: "", emotes: [withEmote(0)] });
  assert.equal(only.text, "");
  assert.deepEqual(only.pics, [{ at: 0, url: EMOTE }]);
  assert.equal(mapChat({ user: person, content: "", emotes: [] }), null);
  assert.equal(mapChat({ user: person, content: "", emotes: [withEmote(0, "https://evil.example/a.png")] }), null, "an emote that cannot be shown is not a message");
});

test("an emote-only event (a sticker) is read from its list, whichever way the picture's addresses are named", () => {
  const sticker = (image) => mapEmoteChat({ common: { msgId: "e1" }, user: person, emoteList: [{ emoteId: "5", image }] });
  assert.deepEqual(sticker({ url: [EMOTE] }).pics, [{ at: 0, url: EMOTE }]);
  assert.deepEqual(sticker({ urlList: ["https://evil.example/x.png", EMOTE] }).pics, [{ at: 0, url: EMOTE }], "the first address a page may use");
  assert.deepEqual(sticker({ imageUrl: EMOTE }).pics, [{ at: 0, url: EMOTE }]);
  assert.equal(sticker({}), null);
  assert.equal(mapEmoteChat({ user: person, emoteList: [] }), null);
  assert.deepEqual(emotePics("not a list"), []);
  const m = sticker({ url: [EMOTE] });
  assert.deepEqual([m.id, m.user, m.name, m.text, m.login], ["e1", "6800000000000000001", "Pond Pal", "", "pond.pal"]);
});

test("the page accepts pictures only from TikTok's servers, keeps their order, and accepts a message of only pictures", () => {
  const ok = acceptMessage({ name: "Mochi", text: "hi there", pics: [{ at: 8, url: EMOTE }, { at: 3, url: EMOTE }, { at: 1, url: "https://evil.example/a.png" }, { at: 2, url: 5 }, null] });
  assert.deepEqual(ok.pics, [{ at: 3, url: EMOTE }, { at: 8, url: EMOTE }]);
  assert.deepEqual(acceptMessage({ name: "Mochi", text: "", pics: [{ at: 0, url: EMOTE }] }).pics, [{ at: 0, url: EMOTE }]);
  assert.equal(acceptMessage({ name: "Mochi", text: "", pics: [{ at: 0, url: "https://evil.example/a.png" }] }), null);
  assert.equal(acceptMessage({ name: "Mochi", text: "hi" }).pics, undefined);
  assert.equal(acceptMessage({ name: "Mochi", text: "hi", pics: "nope" }).pics, undefined);
  assert.equal(acceptMessage({ name: "Mochi", text: "hi", pics: Array.from({ length: 30 }, () => ({ at: 0, url: EMOTE })) }).pics.length, 8);
});

// ── coming back by itself when the relay was restarted ──────────────────────────────────────────────────────────────────────────

/** Connects with pretend streams and a pretend clock. `sources` collects every stream opened, so a test can see a new one appear. */
function reconnecting(options = {}) {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const sources = [];
  const seen = { messages: [], status: [] };
  const conn = connectTikTok({
    user: "pond.pal",
    base: "https://relay.example",
    eventSourceFactory: () => { const s = fakeEventSource(); sources.push(s); return s; },
    onMessage: (m) => seen.messages.push(m.text),
    onStatus: (s) => seen.status.push(`${s.state}${s.fatal ? "!" : ""}`),
    ...options,
  });
  return { sources, seen, conn };
}
const giveUp = (source) => { source.readyState = 2; source.onerror(); }; // what a browser does when the relay answers "502" while it restarts

test("a stream that had worked is opened again after the relay restarts, with growing waits, and chat flows again", () => {
  const { sources, seen, conn } = reconnecting();
  try {
    sources[0].send("status", { state: "connected" });
    sources[0].send("chat", { id: "1", name: "Ann", text: "before" });
    giveUp(sources[0]);
    assert.equal(seen.status.at(-1), "helper-lost");
    assert.equal(sources.length, 1, "not at once: the relay is still starting");
    mock.timers.tick(2500);
    assert.equal(sources.length, 2, "the first retry comes within a couple of seconds");
    assert.equal(sources[0].closed, true, "the old stream is let go");
    giveUp(sources[1]); // still down: the answer is 502 again
    mock.timers.tick(2000);
    assert.equal(sources.length, 2, "the next wait is longer");
    mock.timers.tick(3500);
    assert.equal(sources.length, 3);
    giveUp(sources[2]);
    mock.timers.tick(5000);
    assert.equal(sources.length, 3, "and longer again");
    mock.timers.tick(5000);
    assert.equal(sources.length, 4, "it keeps trying, the wait growing each time");
    sources[3].send("status", { state: "connected" });
    sources[3].send("chat", { id: "2", name: "Ben", text: "after" });
    assert.deepEqual(seen.messages, ["before", "after"]);
    assert.equal(seen.status.at(-1), "connected");
    sources[0].send("chat", { id: "3", name: "Old", text: "from the stream we let go" });
    assert.deepEqual(seen.messages, ["before", "after"], "nothing from an old stream is drawn");
    giveUp(sources[3]);
    mock.timers.tick(2500);
    assert.equal(sources.length, 5, "once it worked again, the next loss starts from a short wait again");
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("a stream that never worked says so once and does not keep trying; stopping ends any wait", () => {
  const { sources, seen, conn } = reconnecting();
  try {
    giveUp(sources[0]);
    assert.deepEqual(seen.status, ["connecting", "error!"]);
    mock.timers.tick(60000);
    assert.equal(sources.length, 1);
  } finally {
    conn.stop();
    mock.timers.reset();
  }
  const again = reconnecting();
  try {
    again.sources[0].send("status", { state: "connected" });
    giveUp(again.sources[0]);
    again.conn.stop();
    mock.timers.tick(60000);
    assert.equal(again.sources.length, 1, "no new stream after stop");
    assert.equal(again.seen.status.at(-1), "stopped");
  } finally {
    mock.timers.reset();
  }
});

test("a relay that sends its beat and then goes silent is replaced; one that never beats is left alone", () => {
  const live = reconnecting();
  try {
    live.sources[0].send("status", { state: "connected" });
    live.sources[0].send("beat", {});
    mock.timers.tick(15000);
    live.sources[0].send("beat", {});
    mock.timers.tick(30000);
    assert.equal(live.sources.length, 1, "beating: fine, even when chat is quiet");
    mock.timers.tick(30000);
    assert.equal(live.sources.length, 2, "no beat for a minute: the connection is dead, so a new one is made at once");
    assert.equal(live.sources[0].closed, true);
    assert.equal(live.seen.status.at(-1), "helper-lost");
    live.sources[1].send("status", { state: "connected" });
    assert.equal(live.seen.status.at(-1), "connected");
  } finally {
    live.conn.stop();
    mock.timers.reset();
  }
  const old = reconnecting();
  try {
    old.sources[0].send("status", { state: "connected" });
    mock.timers.tick(10 * 60 * 1000);
    assert.equal(old.sources.length, 1, "an older relay never sends a beat, so its silence means nothing");
  } finally {
    old.conn.stop();
    mock.timers.reset();
  }
});

test("a stream the relay turned away on its first try is tried again by itself (when told it is a relay we found), with growing waits, and stopping ends it", () => {
  const { sources, seen, conn } = reconnecting({ retryRefused: true });
  try {
    giveUp(sources[0]);
    assert.deepEqual(seen.status, ["connecting", "refused"], "it says so, and it is not a fatal error");
    assert.equal(sources.length, 1);
    mock.timers.tick(2500);
    assert.equal(sources.length, 2, "a new stream after the first wait");
    giveUp(sources[1]);
    mock.timers.tick(2500);
    assert.equal(sources.length, 2, "the wait grows");
    mock.timers.tick(2500);
    assert.equal(sources.length, 3);
    sources[2].send("status", { state: "connected" });
    assert.equal(seen.status.at(-1), "connected", "and when a spot is free it is in");
    conn.stop();
    mock.timers.tick(60000);
    assert.equal(sources.length, 3, "no new stream after stop");
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

// ── a stream that dies without a word: the page notices and opens a fresh one ──────────────────────────────────────────────────

test("a stream that has said nothing at all for 30 seconds is replaced (a connection attempt can hang with no error), and again if the next hangs too", () => {
  const { sources, seen, conn } = reconnecting();
  try {
    mock.timers.tick(25000);
    assert.equal(sources.length, 1, "not yet: a slow start is not a dead stream");
    mock.timers.tick(10000);
    mock.timers.tick(3000); // the short wait before the new try
    assert.equal(sources.length, 2, "a fresh stream after 30 seconds of nothing");
    assert.equal(sources[0].closed, true, "the hung one is let go");
    assert.ok(seen.status.includes("helper-lost"));
    mock.timers.tick(35000);
    mock.timers.tick(5000);
    assert.equal(sources.length, 3, "and a third when that one hangs too");
    sources[2].send("status", { state: "connected" });
    mock.timers.tick(120000);
    assert.equal(sources.length, 3, "a stream that has said something, with a quiet chat, is left alone (an older relay sends no beat)");
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("a stream the browser lost and cannot reopen for 45 seconds is replaced at once, and the network coming back does not wait out a back-off", () => {
  const { sources, conn } = reconnecting();
  const handlers = {};
  const before = { add: globalThis.addEventListener, remove: globalThis.removeEventListener };
  globalThis.addEventListener = (name, fn) => { (handlers[name] ??= []).push(fn); };
  globalThis.removeEventListener = (name, fn) => { handlers[name] = (handlers[name] ?? []).filter((x) => x !== fn); };
  try {
    sources[0].send("status", { state: "connected" });
    sources[0].readyState = 0; // the browser lost it and is trying again by itself
    sources[0].onerror();
    mock.timers.tick(40000);
    assert.equal(sources.length, 1, "the browser has had 40 seconds");
    mock.timers.tick(10000);
    assert.equal(sources.length, 2, "after 45 seconds of nothing a fresh stream, with no wait");
    // a stream that came back, then died: it is given up, and the network coming back does not wait out the back-off
    const otherSources = [];
    const otherConn = connectTikTok({ user: "pond.pal", base: "https://relay.example", eventSourceFactory: () => { const s = fakeEventSource(); otherSources.push(s); return s; } });
    const other = { sources: otherSources, conn: otherConn };
    other.sources[0].send("status", { state: "connected" });
    other.sources[0].readyState = 2;
    other.sources[0].onerror();
    assert.equal(other.sources.length, 1, "waiting for its back-off");
    (handlers.online ?? []).forEach((fn) => fn());
    mock.timers.tick(1); // (no back-off left to wait for)
    assert.ok(other.sources.length >= 2, "the network came back: a fresh stream at once");
    other.conn.stop();
  } finally {
    conn.stop();
    globalThis.addEventListener = before.add;
    globalThis.removeEventListener = before.remove;
    mock.timers.reset();
  }
});

// ── a stream the relay turns away: which page it is, and why it was turned away ─────────────────────────────────────────────────

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }; // lets an answer that is already on its way arrive (timers are pretend here)
const pageOf = (url) => new URL(url, "https://x.test").searchParams.get("page");
const REASON = "Too many Frills pages are open from your internet address (this relay allows 60), so this one is waiting its turn. Trying again…";

test("a connection through a relay names itself, another connection has another name, and the helper on this PC is not given one", () => {
  const first = [];
  const second = [];
  const a = connectTikTok({ user: "pond.pal", base: "https://relay.example", eventSourceFactory: (url) => { first.push(url); return fakeEventSource(); } });
  const b = connectTikTok({ user: "pond.pal", base: "https://relay.example", eventSourceFactory: (url) => { second.push(url); return fakeEventSource(); } });
  assert.match(pageOf(first[0]), /^[a-z0-9]{8,30}$/, "a name the relay accepts (8 to 40 letters and numbers)");
  assert.equal(new URL(first[0]).searchParams.get("user"), "pond.pal");
  assert.notEqual(pageOf(first[0]), pageOf(second[0]), "two pages are two names");
  a.stop();
  b.stop();
  const own = [];
  connectTikTok({ user: "pond.pal", eventSourceFactory: (url) => { own.push(url); return fakeEventSource(); } }).stop();
  assert.equal(own[0], "/tiktok/stream?user=pond.pal", "the helper on this PC has no limit to keep, so it is not told");
});

test("the same page name is sent again when the stream is opened again after a drop, so the relay can tell that the page came back", () => {
  const urls = [];
  const made = [];
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const conn = connectTikTok({ user: "pond.pal", base: "https://relay.example", retryRefused: true, eventSourceFactory: (url) => { urls.push(url); const s = fakeEventSource(); made.push(s); return s; } });
  try {
    made[0].send("status", { state: "connected" });
    giveUp(made[0]);
    mock.timers.tick(2500);
    assert.equal(made.length, 2, "a new stream");
    assert.match(pageOf(urls[0]), /^[a-z0-9]{8,30}$/, "it has a name to begin with");
    assert.equal(pageOf(urls[1]), pageOf(urls[0]), "under the same page name");
    giveUp(made[1]);
    mock.timers.tick(5000);
    assert.equal(made.length, 3);
    assert.equal(pageOf(urls[2]), pageOf(urls[0]), "and again the next time");
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("a stream the relay turns away says why once the relay has been asked, in the relay's own words", async () => {
  const asked = [];
  const details = [];
  const { sources, conn } = reconnecting({ retryRefused: true, diagnose: async (address) => { asked.push(address); return REASON; }, onStatus: (s) => details.push(`${s.state}|${s.detail ?? ""}`) });
  try {
    giveUp(sources[0]);
    assert.match(details.at(-1), /^refused\|The free Frills relay turned the connection down/, "at once it says the plain thing");
    await flush();
    assert.equal(details.at(-1), `refused|${REASON}`);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /^https:\/\/relay\.example\/tiktok\/stream\?user=pond\.pal&page=[a-z0-9]{8,30}$/, "it asks about the very same address");
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("a relay that has nothing to add (an older one, or one that would let the page in now) changes nothing; the page just goes on trying", async () => {
  for (const said of ["", null, undefined]) {
    const details = [];
    const { sources, conn } = reconnecting({ retryRefused: true, diagnose: async () => said, onStatus: (s) => details.push(`${s.state}|${s.detail ?? ""}`) });
    try {
      giveUp(sources[0]);
      await flush();
      assert.equal(details.length, 2, JSON.stringify(said));
      mock.timers.tick(2500);
      assert.equal(sources.length, 2, "and it still tries again");
    } finally {
      conn.stop();
      mock.timers.reset();
    }
  }
  // asking that fails is nothing to say either
  const details = [];
  const { sources, conn } = reconnecting({ retryRefused: true, diagnose: async () => { throw new Error("no"); }, onStatus: (s) => details.push(s.state) });
  try {
    giveUp(sources[0]);
    await flush();
    assert.deepEqual(details, ["connecting", "refused"]);
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("an answer about an earlier refusal never replaces the answer about a later one, or what the page says once it is in", async () => {
  const pending = [];
  const details = [];
  const { sources, conn } = reconnecting({ retryRefused: true, diagnose: () => new Promise((resolve) => pending.push(resolve)), onStatus: (s) => details.push(`${s.state}|${s.detail ?? ""}`) });
  try {
    giveUp(sources[0]);
    mock.timers.tick(2500);
    giveUp(sources[1]);
    assert.equal(pending.length, 2);
    pending[1]("the latest answer");
    await flush();
    pending[0]("an older answer, late"); // the older answer comes late
    await flush();
    assert.equal(details.at(-1), "refused|the latest answer", "the latest refusal's answer stands");
    mock.timers.tick(5000);
    assert.equal(sources.length, 3);
    giveUp(sources[2]);
    assert.equal(pending.length, 3);
    mock.timers.tick(10000);
    assert.equal(sources.length, 4);
    sources[3].send("status", { state: "connected" });
    const connectedAt = details.length;
    pending[2]("and one more that is late: the page is in by now");
    await flush();
    assert.equal(details.length, connectedAt, "once in, a late answer says nothing");
    assert.equal(details.at(-1), "connected|");
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("a page that has stopped is not told why it was turned away", async () => {
  const pending = [];
  const details = [];
  const { sources, conn } = reconnecting({ retryRefused: true, diagnose: () => new Promise((resolve) => pending.push(resolve)), onStatus: (s) => details.push(s.state) });
  try {
    giveUp(sources[0]);
    conn.stop();
    pending[0](REASON);
    await flush();
    assert.deepEqual(details, ["connecting", "refused", "stopped"]);
  } finally {
    conn.stop();
    mock.timers.reset();
  }
});

test("explainRefusal reads the relay's own words, adds nothing of its own when a relay answers, and says plainly when none can be reached", async () => {
  const signals = [];
  const answer = (status, body) => async (url, init) => {
    signals.push(init.signal);
    return { ok: status >= 200 && status < 300, status, json: async () => { if (body === undefined) throw new Error("not json"); return body; } };
  };
  assert.equal(await explainRefusal("https://r.test/s", answer(429, { error: "too_many_pages", open: 60, limit: 60, message: REASON })), REASON);
  assert.equal(await explainRefusal("https://r.test/s", answer(429, { error: "too_many_pages", open: 8, limit: 8 })), "", "an older relay says nothing more than 'no'");
  assert.equal(await explainRefusal("https://r.test/s", answer(429, undefined)), "", "or says it in words that are not data");
  assert.equal(await explainRefusal("https://r.test/s", answer(429, { message: { html: "<b>x</b>" } })), "", "only plain text is ever shown");
  assert.equal((await explainRefusal("https://r.test/s", answer(429, { message: "x".repeat(2000) }))).length, 300, "and never a long one");
  assert.equal(await explainRefusal("https://r.test/s", answer(200)), "", "a relay that would let the page in has nothing to explain");
  assert.equal(await explainRefusal("https://r.test/s", answer(403, { message: "ignored" })), "", "only a refusal for too many pages speaks");
  assert.equal(await explainRefusal("https://r.test/s", answer(502)), "");
  assert.match(await explainRefusal("https://r.test/s", async () => { throw new TypeError("Failed to fetch"); }), /^Can't reach the free Frills relay right now\./);
  assert.equal(await explainRefusal("https://r.test/s", "not a function"), "Can't reach the free Frills relay right now. Check your internet. Trying again…", "nothing usable to ask with is the same as no answer");
  assert.ok(signals.length === 8 && signals.every((s) => s.aborted), "whatever answered, the request is let go afterwards (a stream that opened must not stay open)");
});

test("alerts carry the big picture too: the medium one, else the large one, only from TikTok's own picture servers, and chat keeps just the small one", () => {
  const SMALL = "https://p16-sign.tiktokcdn.com/obj/small~tplv-100x100.webp";
  const MEDIUM = "https://p16-sign.tiktokcdn.com/obj/medium~tplv-720x720.webp";
  const LARGE = "https://p16-sign.tiktokcdn.com/obj/large~tplv-1080x1080.webp";
  const user = (over = {}) => ({ id: "1", uniqueId: "pond.pal", nickname: "Pond Pal", avatarThumb: { urlList: [SMALL] }, avatarMedium: { urlList: [MEDIUM] }, avatarLarge: { urlList: [LARGE] }, ...over });
  assert.equal(avatarUrl(user()), SMALL, "the small picture is still what a chat bubble gets");
  assert.equal(avatarHdUrl(user()), MEDIUM, "the medium one: sharp enough, and a lot lighter than the large one");
  assert.equal(avatarHdUrl(user({ avatarMedium: undefined })), LARGE, "the large one when there is no medium one");
  assert.equal(avatarHdUrl(user({ avatarMedium: { urlList: ["https://evil.example/m.webp"] }, avatarLarge: undefined })), "", "an address that is not TikTok's is never used");
  assert.equal(avatarHdUrl({ avatarThumb: { urlList: [SMALL] } }), "", "nothing when TikTok sent only the small one");
  const follow = mapFollow({ common: { msgId: "f1" }, user: user() });
  assert.deepEqual([follow.avatar, follow.avatarHd], [SMALL, MEDIUM]);
  assert.equal("avatarHd" in mapFollow({ common: { msgId: "f2" }, user: { id: "2", uniqueId: "x", nickname: "X", avatarThumb: { urlList: [SMALL] } } }), false, "no key when there is no big picture");
  assert.equal("avatarHd" in mapChat({ common: { msgId: "c1" }, user: user(), content: "hi" }), false, "chat does not carry it");
  const accepted = acceptAlert({ kind: "follow", name: "Pond Pal", avatar: SMALL, avatarHd: MEDIUM });
  assert.deepEqual([accepted.avatar, accepted.hd], [SMALL, MEDIUM], "the page keeps the big picture as hd");
  assert.equal(acceptAlert({ kind: "follow", name: "Pond Pal", avatar: SMALL, avatarHd: "https://evil.example/x.webp" }).hd, "", "the page drops one it may not load");
});

test("overlayFromPath tags live overlays and editors cleanly and connectTikTok sends overlay on the stream URL", () => {
  assert.equal(overlayFromPath(""), "");
  assert.equal(overlayFromPath("/"), "");
  assert.equal(overlayFromPath("/overlay/"), "chat");
  assert.equal(overlayFromPath("/overlay/index.html"), "chat");
  assert.equal(overlayFromPath("/overlay/", "?channel=pond.pal&style=latte"), "matcha");
  assert.equal(overlayFromPath("/overlay/jar/"), "jar");
  assert.equal(overlayFromPath("/overlay/alerts/"), "alerts");
  assert.equal(overlayFromPath("/overlay/tts/index.html"), "tts");
  assert.equal(overlayFromPath("/editor/"), "editor");
  assert.equal(overlayFromPath("/jar/"), "jar-editor");
  assert.equal(overlayFromPath("/matcha/"), "matcha-editor");
  assert.equal(overlayFromPath("/matcha/alerts/"), "matcha-alerts-editor");
  const urls = [];
  const conn = connectTikTok({
    user: "pond.pal",
    base: "https://relay.example",
    events: ["gift"],
    overlay: "Jar!!",
    eventSourceFactory: (u) => { urls.push(u); return fakeEventSource(); },
  });
  conn.stop();
  const parsed = new URL(urls[0]);
  assert.equal(parsed.searchParams.get("overlay"), "jar");
  assert.equal(parsed.searchParams.get("events"), "gift");
});

test("an editor tab closes its EventSource and stops reconnecting when the relay stops looking (offline fatal/done)", () => {
  const opened = [];
  const statuses = [];
  connectTikTok({
    user: "pond.pal",
    base: "https://relay.example",
    overlay: "jar-editor",
    eventSourceFactory: () => {
      const s = fakeEventSource();
      opened.push(s);
      return s;
    },
    onStatus: (s) => statuses.push(s),
  });
  assert.equal(opened.length, 1);
  opened[0].send("status", { state: "offline", detail: "Still not live after a long wait.", fatal: true, done: true });
  assert.equal(opened[0].closed, true, "EventSource is closed immediately when relay gives up");
  assert.equal(statuses.at(-1).state, "offline");
  assert.equal(statuses.at(-1).fatal, true);
  // Subsequent onerror after server closes the stream must NOT reopen a new EventSource
  opened[0].readyState = 2;
  opened[0].onerror?.();
  assert.equal(opened.length, 1, "no reconnect attempt after offline give-up");
});

test("an overlay with no Connect button keeps looking by itself after the relay stops looking, and says so briefly", () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  try {
    const opened = [];
    const statuses = [];
    const conn = connectTikTok({
      user: "pond.pal",
      base: "https://relay.example",
      overlay: "chat",
      eventSourceFactory: () => {
        const s = fakeEventSource();
        opened.push(s);
        return s;
      },
      onStatus: (s) => statuses.push(s),
    });
    opened[0].send("status", { state: "offline", detail: "Still not live after a long wait, so Frills stopped looking. Reload this link or press Connect again when you go LIVE.", fatal: true, done: true });
    assert.equal(opened[0].closed, true, "the old stream is closed at once");
    assert.equal(statuses.at(-1).state, "offline");
    assert.equal(statuses.at(-1).fatal, false, "not a dead end");
    assert.ok(statuses.at(-1).detail.length < 60 && !/Connect/.test(statuses.at(-1).detail), "short, and no button to press");
    assert.equal(opened.length, 1);
    mock.timers.tick(200000);
    assert.equal(opened.length, 1, "not before a few minutes");
    mock.timers.tick(200000);
    assert.equal(opened.length, 2, "it asks again by itself");
    conn.stop();
  } finally {
    mock.timers.reset();
  }
});
