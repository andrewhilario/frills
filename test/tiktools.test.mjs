// Tests for the TikTools (@tiktool/live, MIT) adapter and Euler-to-TikTools automatic overflow in the relay.
// Runs completely offline using a scripted pretend TikTokLive client: zero network calls and zero real API keys.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import {
  TIKTOOLS_DEFAULT_URL,
  TikToolsConnection,
  adaptChat,
  adaptEmoteChat,
  adaptGift,
  adaptLike,
  adaptRoomUser,
  adaptSocial,
  normalizeTikToolsError,
  parseTikToolsConfig,
} from "../helper/tiktools.mjs";
import { mapChat, mapEmoteChat, mapFollow, mapGift, mapGiftAlert, mapLike, mapShare } from "../helper/map.mjs";
import { createHelper, guestFactory } from "../helper/server.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SITE = "https://site.test";
const everyHelper = [];
after(async () => { for (const h of everyHelper) await h.close(); });

test("parseTikToolsConfig reads key, mode, URL, and provider cleanly", () => {
  assert.deepEqual(parseTikToolsConfig({}), {
    apiKey: "",
    mode: "direct",
    signServerUrl: TIKTOOLS_DEFAULT_URL,
    provider: "auto",
  });
  assert.deepEqual(
    parseTikToolsConfig({
      TIKTOOLS_API_KEY: " tt_live_test ",
      TIKTOOLS_MODE: "relayed",
      TIKTOOLS_URL: "https://direct.tik.tools/",
      TIKTOK_PROVIDER: "tiktools",
    }),
    {
      apiKey: "tt_live_test",
      mode: "relayed",
      signServerUrl: "https://direct.tik.tools",
      provider: "tiktools",
    },
  );
  assert.equal(parseTikToolsConfig({ TIKTOOLS_MODE: "weird", TIKTOK_PROVIDER: "unknown" }).mode, "direct");
  assert.equal(parseTikToolsConfig({ TIKTOOLS_MODE: "weird", TIKTOK_PROVIDER: "unknown" }).provider, "auto");
});

test("TikTools event adapters produce exact payloads consumed by helper/map.mjs (chat, emotes, gifts, likes, follows, shares, viewers)", () => {
  const avatar = "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/avatar.webp";
  const avatarHd = "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/avatar_hd.webp";
  const emoteUrl = "https://p16-webcast.tiktokcdn.com/webcast-va/emote1.webp";
  const giftPic = "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/rose.png";
  const user = {
    id: "7001",
    uniqueId: "mochi_mod",
    nickname: "Mochi Mod",
    profilePicture: avatar,
    avatarLargeUrl: avatarHd,
    badges: ["Moderator", "Top Gifter"],
  };

  // 1. Chat with emotes + moderator + gifter badges
  const chat = mapChat(
    adaptChat(
      {
        msgId: "c1",
        user,
        comment: "hello pond",
        emotes: [{ emoteId: "e1", imageUrl: emoteUrl, placeInComment: 5 }],
      },
      "host_streamer",
    ),
  );
  assert.deepEqual(chat, {
    id: "c1",
    user: "7001",
    name: "Mochi Mod",
    text: "hello pond",
    mod: true,
    gifter: true,
    gift: false,
    avatar,
    login: "mochi_mod",
    host: false,
    pics: [{ at: 5, url: emoteUrl }],
  });

  // 1b. Host detection matches streamer handle case-insensitively
  const hostChat = mapChat(adaptChat({ msgId: "c2", user: { ...user, uniqueId: "Host_Streamer", badges: [] }, comment: "!next" }, "host_streamer"));
  assert.equal(hostChat.host, true);
  assert.equal(hostChat.mod, false);

  // 2. Emote-only sticker message
  const emoteOnly = mapEmoteChat(adaptEmoteChat({ msgId: "em1", user, emoteId: "e2", emoteUrl }, "host_streamer"));
  assert.equal(emoteOnly.text, "");
  assert.deepEqual(emoteOnly.pics, [{ at: 0, url: emoteUrl }]);

  // 3. Gift streak (skip mid-streak repeatEnd=false, emit final repeatEnd=true with picture & diamonds)
  const midStreak = adaptGift({ msgId: "g1", user, giftName: "Rose", diamondCount: 1, repeatCount: 2, repeatEnd: false, giftType: 1, giftPictureUrl: giftPic });
  assert.equal(mapGift(midStreak), null);
  assert.equal(mapGiftAlert(midStreak), null);

  const endStreak = adaptGift({ msgId: "g2", user, giftName: "Rose", diamondCount: 1, repeatCount: 5, repeatEnd: true, giftType: 1, giftPictureUrl: giftPic });
  assert.equal(mapGift(endStreak).text, "sent Rose ×5");
  assert.deepEqual(mapGiftAlert(endStreak), {
    kind: "gift",
    id: "g2",
    user: "7001",
    name: "Mochi Mod",
    avatar,
    avatarHd,
    gift: "Rose",
    picture: giftPic,
    diamonds: 1,
    count: 5,
    total: 5,
  });

  // 4. Likes, follows, shares, and viewer count
  assert.deepEqual(mapLike(adaptLike({ msgId: "l1", user, likeCount: 15, totalLikes: 900 })), {
    kind: "like",
    id: "l1",
    user: "7001",
    name: "Mochi Mod",
    avatar,
    avatarHd,
    count: 15,
    total: 900,
  });
  const follow = adaptSocial({ msgId: "f1", user, action: "follow" });
  assert.equal(follow.kind, "follow");
  assert.equal(mapFollow(follow.payload).kind, "follow");
  const share = adaptSocial({ msgId: "s1", user, action: "share" });
  assert.equal(share.kind, "share");
  assert.equal(mapShare(share.payload).kind, "share");
  assert.deepEqual(adaptRoomUser({ viewerCount: 142 }), { viewerCount: 142 });
});

test("normalizeTikToolsError converts offline, rate-limit (seconds -> ms), and bad-user errors cleanly", () => {
  const rl = normalizeTikToolsError(Object.assign(new Error("Rate limited on /webcast/ws_credentials"), { name: "RateLimitError", retryAfter: 30 }));
  assert.equal(rl.name, "SignatureRateLimitError");
  assert.equal(rl.retryAfter, 30000);

  const off = normalizeTikToolsError(new Error("User @pond.pal is not currently live"));
  assert.equal(off.name, "UserOfflineError");

  const bad = normalizeTikToolsError(new Error("user_not_found"));
  assert.equal(bad.name, "InvalidUniqueIdError");

  // Plain-object error payloads emitted by TikTools relayed mode
  const objRl = normalizeTikToolsError({ code: "rate_limited", error: "Slow down", retry_after: 15 });
  assert.equal(objRl.name, "SignatureRateLimitError");
  assert.equal(objRl.retryAfter, 15000);
  assert.equal(normalizeTikToolsError({ code: "creator_offline" }).name, "UserOfflineError");
  assert.equal(normalizeTikToolsError({ code: "user_not_found" }).name, "InvalidUniqueIdError");
});

test("TikTools adapters skip relayed isHistory replays and handle object badges / explicit role flags", () => {
  const u = { id: "1", uniqueId: "mod_pal", nickname: "Mod Pal", avatarUrl: "https://p16-common-sign.tiktokcdn-us.com/a.webp", badges: [{ name: "Moderator" }], isGifter: true };
  assert.equal(adaptChat({ msgId: "h1", user: u, comment: "old", isHistory: true }, "host"), null);
  assert.equal(adaptEmoteChat({ msgId: "h2", user: u, emoteUrl: "https://p16-webcast.tiktokcdn.com/e.webp", isHistory: true }, "host"), null);
  assert.equal(adaptGift({ msgId: "h3", user: u, giftName: "Rose", diamondCount: 1, repeatCount: 1, repeatEnd: true, isHistory: true }), null);
  assert.equal(adaptLike({ msgId: "h4", user: u, likeCount: 5, totalLikes: 10, isHistory: true }), null);
  assert.equal(adaptSocial({ msgId: "h5", user: u, action: "follow", isHistory: true }), null);

  const live = mapChat(adaptChat({ msgId: "live1", user: u, comment: "fresh!", isHistory: false }, "host"));
  assert.equal(live.mod, true);
  assert.equal(live.gifter, true);
  assert.equal(live.avatar, "https://p16-common-sign.tiktokcdn-us.com/a.webp");
});

test("TikToolsConnection wraps a TikTokLive client, passes preset roomId in direct mode, forwards events, and tears down cleanly", async () => {
  const created = [];
  class FakeTikTokLive extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.roomId = opts.roomId || "90001234";
      this.destroyed = false;
      created.push(this);
    }
    async connect() {
      this.emit("roomInfo", { roomId: this.roomId });
    }
    destroy() {
      this.destroyed = true;
    }
  }

  const conn = new TikToolsConnection("@pond.pal", {
    apiKey: "tt_key",
    mode: "direct",
    signServerUrl: "https://direct.tik.tools",
    ClientClass: FakeTikTokLive,
  });
  const seen = [];
  conn.on("chat", (m) => seen.push(["chat", m.content]));
  conn.on("follow", (f) => seen.push(["follow", f.user.uniqueId]));
  conn.on("roomUser", (r) => seen.push(["viewers", r.viewerCount]));
  conn.on("streamEnd", () => seen.push(["end"]));

  await conn.connect("77778888");
  assert.equal(created.length, 1);
  assert.equal(created[0].opts.uniqueId, "pond.pal");
  assert.equal(created[0].opts.roomId, "77778888");
  assert.equal(created[0].opts.autoReconnect, false);
  assert.equal(conn.roomId, "77778888");

  created[0].emit("chat", { msgId: "1", user: { id: "1", uniqueId: "ann", nickname: "Ann" }, comment: "hi!" });
  created[0].emit("social", { msgId: "2", user: { id: "2", uniqueId: "bob", nickname: "Bob" }, action: "follow" });
  created[0].emit("roomUserSeq", { viewerCount: 55 });
  created[0].emit("streamEnd", { type: "streamEnd", uniqueId: "pond.pal", reason: "creator_offline" });
  assert.deepEqual(seen, [["chat", "hi!"], ["follow", "bob"], ["viewers", 55], ["end"]]);

  conn.disconnect();
  assert.equal(created[0].destroyed, true);
});

function listen(port, user, overlay = "chat") {
  const events = [];
  const req = http.get({ host: "127.0.0.1", port, path: `/tiktok/stream?user=${encodeURIComponent(user)}&overlay=${encodeURIComponent(overlay)}`, headers: { Host: "relay.example.test", Origin: SITE } });
  const done = new Promise((resolve) => {
    req.on("response", (res) => {
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk;
        let cut;
        while ((cut = buf.indexOf("\n\n")) !== -1) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const name = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (name && data) events.push({ name, data: JSON.parse(data) });
        }
      });
      res.on("close", resolve);
    });
    req.on("error", resolve);
  });
  return {
    events,
    states: () => events.filter((e) => e.name === "status").map((e) => e.data.state),
    async until(fn, ms = 2000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (fn()) return;
        await sleep(10);
      }
      throw new Error("Timed out. Saw: " + JSON.stringify(events));
    },
    close: () => { req.destroy(); return done; },
  };
}

test("relay supports TikTools as primary (when only TIKTOOLS_API_KEY is set) and as automatic overflow when Euler hits 100-room cap or 429", async () => {
  const eulerCalls = [];
  const tiktoolsCalls = [];
  let failEulerWith429 = false;

  const eulerFactory = async (user) => {
    const c = new EventEmitter();
    c.provider = "euler";
    c.roomId = `1000${user.length}`;
    c.checkLiveDirect = async () => ({ live: true, roomId: c.roomId, followers: 100, viewers: 5 });
    c.connect = async (rid) => {
      eulerCalls.push({ user, rid });
      if (failEulerWith429) {
        const err = new Error("Rate Limited: Distinct LIVE rooms per day exceeded");
        err.name = "SignatureRateLimitError";
        throw err;
      }
    };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };

  const ttFactory = async (user, opts) => {
    const c = new EventEmitter();
    c.provider = "tiktools";
    c.roomId = `2000${user.length}`;
    c.checkLiveDirect = async () => ({ live: true, roomId: c.roomId, followers: 200, viewers: 12 });
    c.connect = async (rid) => {
      tiktoolsCalls.push({ user, rid, apiKey: opts.apiKey, mode: opts.mode });
    };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };

  // 1. Auto-overflow: Euler cap=1 room; 1st room uses Euler, 2nd room automatically overflows to TikTools (0 pauses!)
  const dual = createHelper({
    relay: { origins: [SITE], slots: 10 },
    apiKey: "euler_key",
    eulerRoomCap: 1,
    tikToolsKey: "tt_live_key",
    tikToolsMode: "direct",
    provider: "auto",
    factory: eulerFactory,
    tikToolsFactory: ttFactory,
    directGapMs: 0,
    tiktokWaitMs: 250,
    idleStopMs: 80,
  });
  everyHelper.push(dual);
  const p1Port = await dual.listen(0);

  const a = listen(p1Port, "one");
  await a.until(() => a.states().includes("connected"));
  assert.equal(eulerCalls.length, 1);
  assert.equal(tiktoolsCalls.length, 0);
  assert.equal(dual.signing.distinctRoomsUsed(), 1);

  // 2nd room exceeds Euler's 1-room cap -> seamlessly overflows to TikTools without touching Euler!
  const b = listen(p1Port, "second");
  await b.until(() => b.states().includes("connected"));
  assert.equal(eulerCalls.length, 1, "Euler not called past its room cap");
  assert.equal(tiktoolsCalls.length, 1, "TikTools handled overflow seamlessly");
  assert.equal(tiktoolsCalls[0].user, "second");
  assert.equal(tiktoolsCalls[0].apiKey, "tt_live_key");
  assert.equal(dual.signing.distinctRoomsUsed(), 1, "TikTools connects do not decrement Euler distinct-room count");

  // Health reports TikTools overflow telemetry cleanly without leaking the key
  const hRes = await fetch(`http://127.0.0.1:${p1Port}/health`, { headers: { Accept: "application/json", Host: "relay.example.test" } });
  const hJson = await hRes.json();
  assert.deepEqual(hJson.signing.tiktools, { configured: true, mode: "direct", primary: false, overflow: true, connects: 1, rateLimited: 0 });
  assert.ok(!JSON.stringify(hJson).includes("tt_live_key"), "never leaks TIKTOOLS_API_KEY in /health");

  await Promise.all([a.close(), b.close()]);
  await dual.close();

  // 2. Runtime Euler 429 failover: when Euler unexpectedly throws 429 on connect(), Room immediately retries via TikTools in the same attempt!
  failEulerWith429 = true;
  const failover = createHelper({
    relay: { origins: [SITE], slots: 10 },
    apiKey: "euler_key",
    eulerRoomCap: 100,
    tikToolsKey: "tt_live_key",
    provider: "auto",
    factory: eulerFactory,
    tikToolsFactory: ttFactory,
    directGapMs: 0,
    tiktokWaitMs: 250,
    idleStopMs: 80,
  });
  everyHelper.push(failover);
  const p2Port = await failover.listen(0);
  const c = listen(p2Port, "burstuser");
  await c.until(() => c.states().includes("connected"));
  assert.equal(tiktoolsCalls.at(-1).user, "burstuser", "runtime Euler 429 immediately failed over to TikTools");
  await c.close();
  await failover.close();

  // 3. TikTools-only primary mode (no Euler key configured -> 100% TikTools!)
  const ttOnly = createHelper({
    relay: { origins: [SITE], slots: 10 },
    tikToolsKey: "tt_only_key",
    tikToolsMode: "relayed",
    factory: eulerFactory,
    tikToolsFactory: ttFactory,
    directGapMs: 0,
    tiktokWaitMs: 250,
    idleStopMs: 80,
  });
  everyHelper.push(ttOnly);
  const p3Port = await ttOnly.listen(0);
  const d = listen(p3Port, "solouser");
  await d.until(() => d.states().includes("connected"));
  assert.equal(tiktoolsCalls.at(-1).apiKey, "tt_only_key");
  assert.equal(tiktoolsCalls.at(-1).mode, "relayed");
  const h3 = await (await fetch(`http://127.0.0.1:${p3Port}/health`, { headers: { Accept: "application/json", Host: "relay.example.test" } })).json();
  assert.equal(h3.signing.tiktools.primary, true);
  assert.equal(h3.signing.key, true);
  await d.close();
  await ttOnly.close();
});

test("TikTools survives TikTok direct /api-live HTTP 403 by falling through to TikTools room_id resolution", async () => {
  const connects = [];
  const makeBlockedTikTools = async (user) => {
    const c = new EventEmitter();
    c.provider = "tiktools";
    c.roomId = "999888";
    c.checkLiveDirect = async () => {
      throw Object.assign(new Error("TikTok /api-live/user/room/ returned HTTP 403"), { status: 403 });
    };
    c.connect = async (rid) => {
      connects.push({ user, rid: rid || "" });
    };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };
  const makeBlockedEuler = async (user) => {
    const c = new EventEmitter();
    c.provider = "euler";
    c.checkLiveDirect = async () => {
      throw Object.assign(new Error("TikTok /api-live/user/room/ returned HTTP 403"), { status: 403 });
    };
    c.connect = async () => { throw new Error("Euler should not be called on 403 overflow"); };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };

  // 1. TikTools primary falls through when direct probe gets HTTP 403
  const ttHelper = createHelper({
    relay: { origins: [SITE], slots: 5 },
    tikToolsKey: "tt_403_test",
    provider: "tiktools",
    tikToolsFactory: makeBlockedTikTools,
    directGapMs: 0,
    idleStopMs: 80,
  });
  everyHelper.push(ttHelper);
  const p1 = await ttHelper.listen(0);
  const s1 = listen(p1, "blocked_primary");
  await s1.until(() => s1.states().includes("connected"));
  assert.equal(connects.length, 1);
  assert.equal(connects[0].user, "blocked_primary");
  assert.equal(connects[0].rid, "", "connects without preset roomId so TikTools resolves /webcast/room_id");
  await s1.close();
  await ttHelper.close();

  // 2. Euler primary + TikTools overflow also fails over to TikTools on TikTok direct HTTP 403
  const dualHelper = createHelper({
    relay: { origins: [SITE], slots: 5 },
    apiKey: "euler_key",
    tikToolsKey: "tt_403_overflow",
    provider: "auto",
    factory: makeBlockedEuler,
    tikToolsFactory: makeBlockedTikTools,
    directGapMs: 0,
    idleStopMs: 80,
  });
  everyHelper.push(dualHelper);
  const p2 = await dualHelper.listen(0);
  const s2 = listen(p2, "blocked_overflow");
  await s2.until(() => s2.states().includes("connected"));
  assert.equal(connects.length, 2);
  assert.equal(connects[1].user, "blocked_overflow");
  await s2.close();
  await dualHelper.close();
});

test("editor-only preview tabs never spill over into TikTools on editor_room_guard or HTTP 403, and double-exhausted overflow explains the daily room limit", async () => {
  const eulerCalls = [];
  const tiktoolsCalls = [];
  let probe403 = false;
  let failTikToolsLimit = false;
  let roomSeq = 30000;

  const eulerFactory = async (user) => {
    const c = new EventEmitter();
    c.provider = "euler";
    c.roomId = String(++roomSeq);
    c.checkLiveDirect = async () => {
      if (probe403) throw Object.assign(new Error("TikTok /api-live/user/room/ returned HTTP 403"), { status: 403 });
      return { live: true, roomId: c.roomId, followers: 100, viewers: 5 };
    };
    c.connect = async () => { eulerCalls.push(user); };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };

  const ttFactory = async (user) => {
    const c = new EventEmitter();
    c.provider = "tiktools";
    c.roomId = `4000${user.length}`;
    c.checkLiveDirect = async () => ({ live: true, roomId: c.roomId, followers: 100, viewers: 5 });
    c.connect = async () => {
      tiktoolsCalls.push(user);
      if (failTikToolsLimit) {
        const err = new Error("Rate limited on /webcast/ws_credentials (50/day)");
        err.name = "SignatureRateLimitError";
        throw err;
      }
    };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };

  const h = createHelper({
    relay: { origins: [SITE], slots: 10 },
    apiKey: "euler_key",
    eulerRoomCap: 1,
    eulerEditorRoomCutoff: 1, // block all unseen editor previews (default on capped tiers)
    tikToolsKey: "tt_sandbox_key",
    provider: "auto",
    factory: eulerFactory,
    tikToolsFactory: ttFactory,
    directGapMs: 0,
    tiktokWaitMs: 250,
    idleStopMs: 80,
  });
  everyHelper.push(h);
  const p = await h.listen(0);

  // 1. Editor-only preview tab is blocked by editor_room_guard and NEVER spills into TikTools!
  const ed = listen(p, "editor_tab", "editor");
  await ed.until(() => ed.events.some((e) => e.name === "status" && e.data.state === "limited" && /Editor live preview is paused/.test(e.data.detail)));
  assert.equal(eulerCalls.length, 0);
  assert.equal(tiktoolsCalls.length, 0, "editor_room_guard must NOT spill into TikTools");
  await ed.close();

  // 2. Editor-only preview tab hitting TikTok direct 403 does NOT spill into TikTools either!
  probe403 = true;
  const ed403 = listen(p, "editor_403", "jar-editor");
  await ed403.until(() => ed403.events.some((e) => e.name === "status" && e.data.state === "limited" && /HTTP 403/.test(e.data.detail)));
  assert.equal(tiktoolsCalls.length, 0, "editor-only 403 must NOT spill into TikTools");
  await ed403.close();
  probe403 = false;

  // 3. Real OBS overlay consumes the 1 Euler room; 2nd real OBS overlay spills to TikTools, which is ALSO rate-limited -> clear daily room limit status!
  const obs1 = listen(p, "obs_one", "chat");
  await obs1.until(() => obs1.states().includes("connected"));
  assert.equal(eulerCalls.length, 1);

  failTikToolsLimit = true;
  const obs2 = listen(p, "obs_two", "chat");
  await obs2.until(() => obs2.events.some((e) => e.name === "status" && e.data.state === "limited" && /free TikTok LIVE room limit is full/i.test(e.data.detail)));
  assert.equal(tiktoolsCalls.length, 1);
  await Promise.all([obs1.close(), obs2.close()]);
  await h.close();
});

test("a backup that refuses the key says why, in the log and on /health, instead of looking unused", async (t) => {
  // a bad key is 401 (seen live); the ended-trial status is not published, so one answer here is matched by its words alone
  const tikTools = http.createServer((req, res) => {
    const [status, error] = req.url.endsWith("/room_id") ? [401, "Invalid API key"] : [429, "Evaluation period ended"];
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status_code: -1, error }));
  });
  await new Promise((resolve) => tikTools.listen(0, "127.0.0.1", resolve));
  t.after(() => tikTools.close());
  class Refused extends EventEmitter {
    constructor(opts) { super(); this.roomId = opts.roomId; }
    // all the real library says, with and without a room id
    async connect() { throw new Error(this.roomId ? "Failed to obtain connection credentials" : "User @x is not currently live"); }
    destroy() {}
  }
  const logs = [];
  const h = createHelper({
    relay: { origins: [SITE], slots: 10 },
    apiKey: "euler_key",
    eulerRoomCap: 1,
    tikToolsKey: "tt_secret_key",
    factory: async (user) => Object.assign(new EventEmitter(), { provider: "euler", roomId: `1000${user.length}`, async checkLiveDirect() { if (user === "blocked") throw Object.assign(new Error("Forbidden"), { status: 403 }); return { live: true, roomId: this.roomId }; }, async connect() {}, disconnect() {} }),
    tikToolsFactory: async (user) => new TikToolsConnection(user, { apiKey: "tt_secret_key", signServerUrl: `http://127.0.0.1:${tikTools.address().port}`, ClientClass: Refused }),
    directGapMs: 0,
    tiktokWaitMs: 250,
    idleStopMs: 80,
    log: (line) => logs.push(line),
  });
  everyHelper.push(h);
  const port = await h.listen(0);
  const a = listen(port, "one");
  await a.until(() => a.states().includes("connected"));
  const b = listen(port, "second");
  await b.until(() => b.states().includes("limited"));
  assert.ok(logs.some((l) => l.includes("TikTools refused: Evaluation period ended")), logs.join("\n"));
  const health = await (await fetch(`http://127.0.0.1:${port}/health`, { headers: { Accept: "application/json", Host: "relay.example.test" } })).json();
  assert.equal(health.signing.tiktools.failed, 1);
  assert.match(health.signing.tiktools.lastError, /Evaluation period ended/);
  assert.ok(!JSON.stringify(health).includes("tt_secret_key"), "never leaks the key");

  // TikTok blocked the relay's own check, so there is no room id: a refused key must not read as "this account is not live"
  const c = listen(port, "blocked");
  await c.until(() => c.states().includes("error"));
  assert.ok(!c.states().includes("offline"), c.states().join(", "));
  await Promise.all([a.close(), b.close(), c.close()]);
});

test("with a key TikTools accepts, an account that is not live still reads as offline", async (t) => {
  const tikTools = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ status_code: 0, data: {} })); });
  await new Promise((resolve) => tikTools.listen(0, "127.0.0.1", resolve));
  t.after(() => tikTools.close());
  class Offline extends EventEmitter {
    async connect() { throw new Error("User @x is not currently live"); }
    destroy() {}
  }
  const conn = new TikToolsConnection("x", { apiKey: "k", signServerUrl: `http://127.0.0.1:${tikTools.address().port}`, ClientClass: Offline });
  await assert.rejects(conn.connect(), { name: "UserOfflineError" });
});

test("when Euler's rooms are used up, a new LIVE joins TikTok as a guest; a TikTok pause on room checks is still waited out", async () => {
  const calls = { euler: [], guest: [] };
  let blocked = false;
  const pretend = (provider, list) => async (user, options) => {
    const c = new EventEmitter();
    c.provider = provider;
    c.roomId = `${provider}-${user}`;
    c.checkLiveDirect = async () => {
      if (blocked) throw Object.assign(new Error("HTTP 403"), { status: 403 });
      return { live: true, roomId: c.roomId, followers: 1, viewers: 1 };
    };
    c.connect = async () => { list.push({ user, key: options?.apiKey }); };
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };
  const helper = createHelper({ relay: { origins: [SITE], slots: 10 }, apiKey: "euler_key", eulerRoomCap: 1, factory: pretend("euler", calls.euler), guestFactory: pretend("guest", calls.guest), directGapMs: 0, tiktokWaitMs: 250, idleStopMs: 80 });
  everyHelper.push(helper);
  const port = await helper.listen(0);
  const a = listen(port, "first");
  await a.until(() => a.states().includes("connected"));
  const b = listen(port, "second");
  await b.until(() => b.states().includes("connected"));
  assert.deepEqual(calls.euler.map((c) => c.user), ["first"], "Euler is not asked past its limit");
  assert.deepEqual(calls.guest, [{ user: "second", key: "euler_key" }], "the guest is handed the relay's key, so it does not clear the connector's shared one");
  assert.equal(helper.signing.distinctRoomsUsed(), 1, "a guest does not count as an Euler room");
  const health = await (await fetch(`http://127.0.0.1:${port}/health`, { headers: { Accept: "application/json", Host: "relay.example.test" } })).json();
  assert.deepEqual(health.signing.guest, { connects: 1, rateLimited: 0 });
  blocked = true;
  const c = listen(port, "third");
  await c.until(() => c.states().includes("waiting") || c.states().length > 1);
  assert.equal(calls.guest.length, 1, "TikTok paused room checks: no guest goes around it");
  await Promise.all([a.close(), b.close(), c.close()]);
});

test("a guest connection asks TikTok's LIVE page for a visitor cookie and never asks Euler", async () => {
  const conn = await guestFactory("someone");
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(String(url)); return new Response("page", { headers: { "Set-Cookie": "ttwid=visitor-1; Path=/; HttpOnly" } }); };
  let joined = null;
  conn.fetchRoomInfo = async () => null;
  conn.setupWebsocket = async (url, params, room) => {
    joined = { url, params, room, cookie: await conn.webClient.cookieJar.getAnonymousCookieString() };
    setImmediate(() => conn.emit("websocketData"));
  };
  const closed = await guestFactory("closed_to_guests");
  closed.fetchRoomInfo = async () => null;
  closed.setupWebsocket = async () => { setImmediate(() => closed.emit("disconnected", { code: 1000 })); };
  try {
    await conn.connect("7001");
    await assert.rejects(closed.connect("7002"), /does not let a guest/, "opened and shut at once is a refusal, not a connection");
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(asked, ["https://www.tiktok.com/live"], "one visitor cookie serves both");
  assert.equal(joined.room, "7001");
  assert.equal(joined.params.ws_direct, "1");
  assert.match(joined.url, /^wss:\/\/webcast-ws\.tiktok\.com\//);
  assert.match(joined.cookie, /ttwid=visitor-1/);
});
