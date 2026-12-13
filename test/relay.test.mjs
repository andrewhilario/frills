// The shared relay (the helper run for many people): which websites may use it, the line for spots when it is full, and the limit on how
// many streams one visitor address can hold open. Run for real on a spare port with a pretend TikTok behind it.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { createHelper } from "../helper/server.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SITE = "https://site.test";

class FakeConnection extends EventEmitter {
  constructor() { super(); this.gone = false; }
  async connect() { await sleep(5); }
  disconnect() { if (!this.gone) { this.gone = true; this.emit("disconnected"); } }
}

const everyHelper = [];
let helper;
let port;
/** A relay with a few spots. Short waits, so the line moves quickly in a test. */
async function start({ relay = {}, ...tuning } = {}) {
  const made = [];
  helper = createHelper({ relay: { origins: [SITE], slots: 2, maxPerIp: 20, trustProxy: false, ...relay }, factory: async (user) => { const c = new FakeConnection(); made.push({ user, c }); return c; }, queueGraceMs: 80, idleStopMs: 60, ...tuning });
  everyHelper.push(helper);
  port = await helper.listen(0);
  return made;
}
after(async () => { for (const h of everyHelper) await h.close(); });

const raw = (path, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path, method, headers: { Host: "relay.example.test", ...headers } }, (res) => {
    let body = "";
    res.on("data", (c) => { body += c; });
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on("error", reject);
  req.setTimeout(3000, () => req.destroy(new Error("the relay did not finish its answer (a stream was opened where an answer was expected?)")));
  req.end();
});

/** Listens to a stream like a page on the website would. */
function listen(user, headers = {}, kinds = "", page = "", overlay = "") {
  const events = [];
  const req = http.get({ host: "127.0.0.1", port, path: `/tiktok/stream?user=${encodeURIComponent(user)}${kinds ? `&events=${kinds}` : ""}${page ? `&page=${page}` : ""}${overlay ? `&overlay=${encodeURIComponent(overlay)}` : ""}`, headers: { Host: "relay.example.test", Origin: SITE, ...headers } });
  let status = 0;
  const done = new Promise((resolve) => {
    req.on("response", (res) => {
      status = res.statusCode;
      res.setEncoding("utf8");
      let buffer = "";
      res.on("data", (chunk) => {
        buffer += chunk;
        let cut;
        while ((cut = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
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
    get status() { return status; },
    last: () => events.filter((e) => e.name === "status").at(-1)?.data,
    states: () => events.filter((e) => e.name === "status").map((e) => e.data.state),
    async until(test, ms = 2000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (test()) return;
        await sleep(10);
      }
      throw new Error("Timed out. Saw: " + JSON.stringify(events.map((e) => e.data.state + (e.data.position ? ":" + e.data.position : ""))));
    },
    ended: done, // settles when the stream is over, whoever ended it
    close: () => { req.destroy(); return done; },
  };
}

test("a relay says what it is and how full it is, and only the website's own pages may use it from a browser", async () => {
  await start();
  const ping = await raw("/tiktok/ping");
  assert.equal(ping.status, 200);
  const body = JSON.parse(ping.body);
  assert.equal(body.name, "frills-relay");
  assert.deepEqual(body.slots, { used: 0, max: 2, waiting: 0 });
  assert.deepEqual(JSON.parse((await raw("/health")).body).slots, { used: 0, max: 2, waiting: 0 });

  const fromSite = await raw("/tiktok/ping", { headers: { Origin: SITE } });
  assert.equal(fromSite.headers["access-control-allow-origin"], SITE);
  assert.equal(fromSite.headers.vary, "Origin");
  assert.equal((await raw("/tiktok/ping", { headers: { Origin: "https://evil.example" } })).status, 403);
  const preflight = await raw("/tiktok/stream?user=a.b", { method: "OPTIONS", headers: { Origin: SITE } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], SITE);
  assert.equal((await raw("/tiktok/stream?user=a.b", { method: "OPTIONS", headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await raw("/editor/")).status, 404, "a relay serves no site of its own");
  assert.equal((await raw("/tiktok/stream?user=no%20spaces", { headers: { Origin: SITE } })).status, 400);
  await helper.close();
});

test("when every spot is taken the next accounts wait in line, are told their place, and get a spot as people finish", async () => {
  const made = await start();
  const a = listen("acct.a");
  const b = listen("acct.b");
  await Promise.all([a.until(() => a.states().includes("connected")), b.until(() => b.states().includes("connected"))]);
  const c = listen("acct.c");
  await c.until(() => c.last()?.state === "queued");
  assert.deepEqual([c.last().position, c.last().total], [1, 1]);
  const d = listen("acct.d");
  await d.until(() => d.last()?.state === "queued");
  await c.until(() => c.last().total === 2);
  assert.deepEqual([c.last().position, d.last().position, d.last().total], [1, 2, 2]);
  assert.deepEqual(helper.hub.stats(), { used: 2, max: 2, waiting: 2 });
  assert.equal(made.length, 2, "nothing is connected to TikTok for someone who is waiting");

  await a.close(); // a leaves; its spot is let go a moment later and the first in line gets it
  await c.until(() => c.states().includes("connected"));
  await d.until(() => d.last()?.position === 1 && d.last()?.total === 1);
  assert.equal(made.length, 3);
  assert.deepEqual(helper.hub.stats(), { used: 2, max: 2, waiting: 1 });
  c.events.at(-1); // c is now an ordinary page
  made.find((m) => m.user === "acct.c").c.emit("chat", { common: { msgId: "1" }, user: { id: "9", displayId: "x", nickname: "Ann" }, content: "from the line", userIdentity: {} });
  await c.until(() => c.events.some((e) => e.name === "chat"));

  await c.close(); // the moved page leaving still frees its spot
  await d.until(() => d.states().includes("connected"));
  await Promise.all([b.close(), d.close()]);
  await helper.close();
});

test("two pages for the same waiting account share one place, and a page that reloads in time keeps its turn", async () => {
  // (a longer grace than the other tests: nothing here waits for it to run out, and 80 ms was not always enough for a reload on a busy computer)
  await start({ relay: { slots: 1 }, queueGraceMs: 1500 });
  const a = listen("acct.a");
  await a.until(() => a.states().includes("connected"));
  const c1 = listen("acct.c");
  const c2 = listen("acct.c");
  const d = listen("acct.d");
  await Promise.all([c1.until(() => c1.last()?.state === "queued"), c2.until(() => c2.last()?.state === "queued"), d.until(() => d.last()?.state === "queued")]);
  assert.equal(helper.hub.stats().waiting, 2, "c is one place, not two");
  await d.until(() => d.last().position === 2);
  await Promise.all([c1.close(), c2.close()]);
  const back = listen("acct.c"); // reloaded within the grace time
  await back.until(() => back.last()?.state === "queued");
  assert.equal(back.last().position, 1, "it is still first in line");
  await Promise.all([a.close(), back.close(), d.close()]);
  await helper.close();
});

test("a place nobody is listening to is given up after a short while, and the line closes up", async () => {
  await start({ relay: { slots: 1 } });
  const a = listen("acct.a");
  await a.until(() => a.states().includes("connected"));
  const c = listen("acct.c");
  const d = listen("acct.d");
  await d.until(() => d.last()?.position === 2);
  await c.close();
  await d.until(() => d.last().position === 1, 1500);
  assert.equal(helper.hub.stats().waiting, 1);
  await Promise.all([a.close(), d.close()]);
  await helper.close();
});

test("one visitor address can only hold a few streams open at once, and the limit follows the real address behind a tunnel", async () => {
  await start({ relay: { slots: 10, maxPerIp: 2, trustProxy: true } });
  const ip = (address) => ({ "cf-connecting-ip": address });
  const one = listen("acct.a", ip("1.1.1.1"));
  const two = listen("acct.b", ip("1.1.1.1"));
  await Promise.all([one.until(() => one.states().includes("connected")), two.until(() => two.states().includes("connected"))]);
  const refused = await raw("/tiktok/stream?user=acct.c", { headers: { Origin: SITE, ...ip("1.1.1.1") } });
  assert.equal(refused.status, 429);
  const other = listen("acct.c", ip("2.2.2.2"));
  await other.until(() => other.states().includes("connected"));
  await one.close();
  await sleep(60);
  const again = listen("acct.d", ip("1.1.1.1"));
  await again.until(() => again.states().includes("connected"));
  await Promise.all([two.close(), other.close(), again.close()]);
  await helper.close();
});

test("the pretend account works through a relay too, and still never touches TikTok", async () => {
  const made = await start({ demoPace: [10, 20] });
  const page = listen("frills_demo");
  await page.until(() => page.events.filter((e) => e.name === "chat").length >= 3, 3000);
  assert.equal(made.length, 0);
  await page.close();
  await helper.close();
});

test("the relay says when a page connects, leaves or is turned away, by kind and with counts only, never an address", async () => {
  const lines = [];
  await start({ relay: { slots: 10, maxPerIp: 2, trustProxy: false }, log: (line) => lines.push(line) });
  const chat = listen("acct.a");
  await chat.until(() => chat.states().includes("connected"));
  const alerts = listen("acct.a", {}, "follow,gift");
  await alerts.until(() => alerts.states().includes("connected"));
  const refused = await raw("/tiktok/stream?user=acct.a", { headers: { Origin: SITE } });
  assert.equal(refused.status, 429);
  await alerts.close();
  await sleep(80);
  assert.ok(lines.some((l) => l === "@acct.a: a page connected (chat), 1 open"), lines.join(" | "));
  assert.ok(lines.some((l) => l === "@acct.a: a page connected (follow+gift), 2 open"), lines.join(" | "));
  assert.ok(lines.some((l) => /^@acct\.a: a page was turned away \(2 pages are already open from its address\)$/.test(l)), lines.join(" | "));
  assert.ok(lines.some((l) => l === "@acct.a: a page left (follow+gift), 1 open"), lines.join(" | "));
  assert.ok(!lines.some((l) => /127\.0\.0\.1|::1|\d+\.\d+\.\d+\.\d+/.test(l)), "no address in any line");
  await chat.close();
  await helper.close();
});

// ── how many pages one address may keep open (a streamer's own set of pages, a stream that died without a word, and shared addresses) ────

const connected = (page) => page.until(() => page.states().includes("connected"));
const health = async () => JSON.parse((await raw("/health")).body);

test("a streamer's whole set of pages fits by default: a dozen streams from one address are all let in", async () => {
  await start({ relay: { slots: 10, maxPerIp: undefined, trustProxy: true } });
  const ip = { "cf-connecting-ip": "3.3.3.3" };
  const pages = Array.from({ length: 12 }, () => listen("acct.a", ip));
  await Promise.all(pages.map(connected));
  assert.ok(pages.every((p) => p.status === 200), "none is turned away");
  assert.equal((await health()).streams.open, 12);
  assert.ok((await health()).streams.limit >= 40, "the limit is there to stop a runaway address, not to count one streamer's pages");
  await Promise.all(pages.map((p) => p.close()));
  await helper.close();
});

test("a page that comes back replaces its own earlier stream at once, so a stream the relay still thinks is open never counts against it", async () => {
  const lines = [];
  await start({ relay: { slots: 10, maxPerIp: 1, trustProxy: true }, log: (line) => lines.push(line) });
  const ip = (address) => ({ "cf-connecting-ip": address });
  const before = listen("acct.a", ip("1.1.1.1"), "", "pageone-abc");
  await connected(before);
  // the page's connection died without a word, so this stream still looks open here, and the page opens a new one under the same name
  const after = listen("acct.a", ip("1.1.1.1"), "", "pageone-abc");
  await connected(after);
  await before.ended; // the relay ended the old one
  assert.equal(after.status, 200);
  assert.equal((await health()).streams.open, 1, "one page, one stream");
  assert.ok(lines.includes("@acct.a: a page came back; its earlier stream was replaced"), lines.join(" | "));
  // a different page from the same address is still held to the limit, and so is a name that is not one
  assert.equal((await raw("/tiktok/stream?user=acct.a&page=pagetwo-xyz", { headers: { Origin: SITE, ...ip("1.1.1.1") } })).status, 429);
  assert.equal((await raw("/tiktok/stream?user=acct.a&page=x", { headers: { Origin: SITE, ...ip("1.1.1.1") } })).status, 429, "a name that is too short names nobody");
  assert.equal((await raw("/tiktok/stream?user=acct.a&page=pageone-abc%20", { headers: { Origin: SITE, ...ip("1.1.1.1") } })).status, 429, "and neither does one with odd characters");
  // the same name from another address is another page: it replaces nothing of the first address's
  const stranger = listen("acct.a", ip("2.2.2.2"), "", "pageone-abc");
  await connected(stranger);
  assert.equal((await health()).streams.open, 2);
  const numbers = (await health()).streams;
  assert.deepEqual([numbers.replaced, numbers.turnedAway], [1, 3]);
  await Promise.all([after.close(), stranger.close()]);
  await sleep(60);
  assert.equal((await health()).streams.open, 0, "closing lets go of every one");
  await helper.close();
});

test("one address can watch only so many different accounts, but more pages for an account it already watches are fine", async () => {
  await start({ relay: { slots: 10, maxPerIp: 20, maxAccountsPerIp: 2, trustProxy: false } });
  const a = listen("acct.a");
  const b = listen("acct.b");
  await Promise.all([connected(a), connected(b)]);
  const refused = await raw("/tiktok/stream?user=acct.c", { headers: { Origin: SITE } });
  assert.equal(refused.status, 429);
  const said = JSON.parse(refused.body);
  assert.deepEqual([said.error, said.open, said.limit], ["too_many_accounts", 2, 2]);
  assert.match(said.message, /^This relay is already watching 2 different TikTok accounts from your internet address, so this one is waiting its turn\. Trying again…$/);
  const more = listen("acct.a", {}, "follow,gift");
  const again = listen("acct.b");
  await Promise.all([connected(more), connected(again)]);
  assert.equal((await health()).streams.open, 4);
  await Promise.all([a.close(), b.close(), more.close(), again.close()]);
  await helper.close();
});

test("a refusal says how many pages are open and the most allowed, in a way the website's page may read, and when to try again", async () => {
  await start({ relay: { slots: 10, maxPerIp: 1, trustProxy: false } });
  const one = listen("acct.a");
  await connected(one);
  const refused = await raw("/tiktok/stream?user=acct.a", { headers: { Origin: SITE } });
  assert.equal(refused.status, 429);
  assert.match(refused.headers["content-type"], /application\/json/);
  assert.equal(refused.headers["access-control-allow-origin"], SITE, "the page is allowed to read the answer");
  assert.equal(refused.headers["retry-after"], "30");
  const said = JSON.parse(refused.body);
  assert.deepEqual([said.error, said.open, said.limit], ["too_many_pages", 1, 1]);
  assert.equal(said.message, "Too many Frills pages are open from your internet address (this relay allows 1), so this one is waiting its turn. Close Frills tabs you are not using, or wait: pages left behind by a dropped connection clear by themselves. Trying again…", "it says why in plain words, for the page to show as it is");
  await one.close();
  await helper.close();
});

test("the status numbers say how many pages are open, the limit, and how often pages were turned away or came back: counts only", async () => {
  await start({ relay: { slots: 10, maxPerIp: 1, trustProxy: false } });
  let numbers = (await health()).streams;
  assert.deepEqual(numbers, { open: 0, limit: 1, turnedAway: 0, replaced: 0, lastTurnedAwayS: null });
  const one = listen("acct.a");
  await connected(one);
  await raw("/tiktok/stream?user=acct.a", { headers: { Origin: SITE } });
  numbers = (await health()).streams;
  assert.deepEqual([numbers.open, numbers.limit, numbers.turnedAway, numbers.replaced], [1, 1, 1, 0]);
  assert.ok(numbers.lastTurnedAwayS >= 0 && numbers.lastTurnedAwayS < 5);
  assert.doesNotMatch(JSON.stringify(await health()), /127\.0\.0\.1|::1|\d+\.\d+\.\d+\.\d+/, "no address in the numbers");
  assert.match((await raw("/health", { headers: { Accept: "text/html" } })).body, /pages turned away/, "the readable page has the numbers too");
  await one.close();
  await helper.close();
});

test("smart eviction: idle offline rooms yield smoothly to the queue so live streamers never wait behind idle OBS tabs", async () => {
  const made = [];
  class ScriptedConn extends EventEmitter {
    constructor(user) { super(); this.user = user; this.gone = false; }
    async checkLiveDirect() {
      if (this.user === "idle.off") return { live: false, roomId: "", followers: 0, viewers: 0 };
      return { live: true, roomId: "999999", followers: 100, viewers: 5 };
    }
    async connect() { await sleep(5); }
    disconnect() { if (!this.gone) { this.gone = true; this.emit("disconnected"); } }
  }
  helper = createHelper({
    relay: { origins: [SITE], slots: 1, maxPerIp: 20, trustProxy: false },
    factory: async (user) => { const c = new ScriptedConn(user); made.push({ user, c }); return c; },
    directGapMs: 0,
    offlineWaitMs: 5000,
    offlineEvictAfterMs: 25,
    queueGraceMs: 80,
    idleStopMs: 60,
  });
  everyHelper.push(helper);
  port = await helper.listen(0);

  const off = listen("idle.off");
  await off.until(() => off.last()?.state === "offline");
  await sleep(40); // past offlineEvictAfterMs

  // New live streamer arrives while the 1 slot is held by the offline room -> offline room yields smoothly into Waiting
  const live = listen("live.now");
  await live.until(() => live.states().includes("connected"));
  await off.until(() => off.last()?.state === "queued");
  assert.equal(helper.hub.stats().used, 1);
  assert.equal(helper.hub.stats().waiting, 1);
  assert.ok(helper.hub.evictions >= 1);

  // Closing the yielded SSE stream cleans up the Waiting entry cleanly (no leak!)
  await off.close();
  await sleep(120);
  assert.equal(helper.hub.stats().waiting, 0, "demoted client cleanup releases Waiting entry");
  await live.close();
  await helper.close();
});

test("priority users never wait in line and are never evicted even when the relay is full", async () => {
  await start({ relay: { slots: 1, priorityUsers: ["owner.vip"] } });
  const regular = listen("acct.a");
  await connected(regular);

  // Relay is 1/1 full with a connected room; owner VIP still connects immediately without queuing
  const vip = listen("owner.vip");
  await connected(vip);
  assert.equal(vip.states().includes("queued"), false, "priority account never queued");
  const ownerHealth = await health();
  const vipRow = ownerHealth.roster.accounts.find((a) => a.user === "owner.vip");
  assert.equal(vipRow?.priority, true, "tagged priority in owner roster");

  // Regular third account still queues and never evicts the VIP
  const third = listen("acct.b");
  await third.until(() => third.last()?.state === "queued");
  assert.equal(helper.hub.rooms.has("owner.vip"), true);

  await Promise.all([regular.close(), vip.close(), third.close()]);
  await helper.close();
});

test("10-minute disk roomId restart cache persists live roomIds on close and skips direct probe after restart", async () => {
  const dir = mkdtempSync(join(os.tmpdir(), "frills-cache-test-"));
  const cacheFile = join(dir, "rooms.json");
  try {
    let directCalls = 0;
    const connectedRoomIds = [];
    const makeFactory = () => async () => {
      const c = new EventEmitter();
      c.roomId = "7788990011";
      c.checkLiveDirect = async () => { directCalls += 1; return { live: true, roomId: "7788990011", followers: 250, viewers: 12 }; };
      c.connect = async (rid) => { connectedRoomIds.push(rid || ""); await sleep(5); };
      c.disconnect = () => { c.emit("disconnected"); };
      return c;
    };

    // First relay run: looks up roomId directly, caches it, and flushes to disk on close()
    const first = createHelper({ relay: { origins: [SITE], slots: 5, roomCachePath: cacheFile }, factory: makeFactory(), directGapMs: 0, idleStopMs: 500 });
    everyHelper.push(first);
    port = await first.listen(0);
    const p1 = listen("streamer.one");
    await connected(p1);
    assert.equal(directCalls, 1);
    await first.close();
    await p1.close();

    // Second relay run (simulating restart): reloads disk cache and reconnects straight with cached roomId (0 direct probes!)
    const second = createHelper({ relay: { origins: [SITE], slots: 5, roomCachePath: cacheFile }, factory: makeFactory(), directGapMs: 0, idleStopMs: 500 });
    everyHelper.push(second);
    port = await second.listen(0);
    const p2 = listen("streamer.one");
    await connected(p2);
    assert.equal(directCalls, 1, "restart skipped direct /api-live lookup using disk cache");
    assert.equal(connectedRoomIds.at(-1), "7788990011", "passed persisted roomId directly into connect()");
    assert.equal(second.signing.metrics.roomIdCacheHits, 1);
    await p2.close();
    await second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Euler per-minute burst pacer spaces signed connects beyond the burst size", async () => {
  const times = [];
  const h = createHelper({
    relay: { origins: [SITE], slots: 10 },
    factory: async () => {
      const c = new EventEmitter();
      c.connect = async () => { times.push(Date.now()); };
      c.disconnect = () => {};
      return c;
    },
    directGapMs: 0,
    signBurst: 2,
    signPerMinute: 600, // 100 ms spacing after 2-item burst
    idleStopMs: 60,
  });
  everyHelper.push(h);
  port = await h.listen(0);
  const pages = ["p.1", "p.2", "p.3", "p.4"].map((u) => listen(u));
  await Promise.all(pages.map(connected));
  assert.equal(times.length, 4);
  assert.ok(times[3] - times[0] >= 160, `4 connects with burst 2 at 100ms spacing should take >=160ms, got ${times[3] - times[0]}ms`);
  await Promise.all(pages.map((p) => p.close()));
  await h.close();
});

test("overlay tags are logged on connect/leave and tracked per room and globally until disconnect", async () => {
  const lines = [];
  await start({ relay: { slots: 10, maxPerIp: 10, trustProxy: false }, log: (line) => lines.push(line) });
  const jar = listen("acct.a", {}, "gift", "", "jar");
  const songs = listen("acct.a", {}, "", "", "songs");
  await Promise.all([connected(jar), connected(songs)]);
  const mid = await health();
  assert.deepEqual(mid.overlays, { jar: 1, songs: 1 });
  assert.deepEqual(mid.roster.accounts[0].overlays, { jar: 1, songs: 1 });
  await jar.close();
  await sleep(60);
  const afterClose = await health();
  assert.deepEqual(afterClose.overlays, { songs: 1 });
  assert.deepEqual(afterClose.roster.accounts[0].overlays, { songs: 1 });
  assert.ok(lines.includes("@acct.a: a page connected (jar · gift), 1 open"), lines.join(" | "));
  assert.ok(lines.includes("@acct.a: a page connected (songs), 2 open"), lines.join(" | "));
  assert.ok(lines.includes("@acct.a: a page left (jar · gift), 1 open"), lines.join(" | "));
  await songs.close();
  await helper.close();
});

test("distinct room guard: seen rooms reconnect past cap, VIP uses reserved room with API key intact, and OBS wakes editor-guarded rooms", async () => {
  const dir = mkdtempSync(join(os.tmpdir(), "frills-seen-rooms-test-"));
  const cacheFile = join(dir, "rooms.json");
  try {
    const keysUsed = [];
    const conns = new Map();
    const roomIds = { "first.live": "11111111", "ed.only": "22222222", "vip.live": "33333333", "free.two": "44444444" };
    const makeFactory = () => async (user, { apiKey }) => {
      const c = new EventEmitter();
      c.roomId = roomIds[user] || "55555555";
      c.checkLiveDirect = async () => ({ live: true, roomId: c.roomId, followers: 100, viewers: 5 });
      c.connect = async () => {
        keysUsed.push({ user, apiKey, roomId: c.roomId });
        await sleep(5);
      };
      c.disconnect = () => { c.emit("disconnected"); };
      conns.set(user, c);
      return c;
    };

    // roomCap=3, roomReserve=1, editorRoomCutoff=2:
    //  - 1st room (first.live) -> 1/3 used (2 remaining)
    //  - editor-only tab (ed.only) sees 2 remaining <= editorRoomCutoff(2) -> held back until real OBS overlay opens!
    //  - once real OBS overlay opens for ed.only -> connects immediately -> 2/3 used (1 remaining = reserve)
    //  - new free room (free.two) -> blocked by room_reserve (without pausing Hub!)
    //  - first.live drops & reconnects with SAME roomId -> reconnects IMMEDIATELY!
    //  - vip.live opens brand-new room using reserved slot with real API key intact!
    helper = createHelper({
      relay: { origins: [SITE], slots: 10, priorityUsers: ["vip.live"], roomCachePath: cacheFile },
      apiKey: "euler_real_key",
      eulerCap: 1500,
      eulerRoomCap: 3,
      eulerRoomReserve: 1,
      eulerEditorRoomCutoff: 2,
      factory: makeFactory(),
      directGapMs: 0,
      idleStopMs: 300,
      backoffMs: [20, 20],
    });
    everyHelper.push(helper);
    port = await helper.listen(0);

    const p1 = listen("first.live", {}, "", "", "chat");
    await connected(p1);
    assert.equal(helper.signing.distinctRoomsUsed(), 1);

    const edTab = listen("ed.only", {}, "", "", "jar-editor");
    await edTab.until(() => edTab.last()?.state === "limited" && /frills_demo/.test(edTab.last()?.detail ?? ""));
    assert.equal(helper.signing.distinctRoomsUsed(), 1, "editor-only preview did not burn a room slot");

    // Opening a real OBS overlay on ed.only wakes it immediately and connects
    const obsTab = listen("ed.only", {}, "gift", "", "jar");
    await connected(obsTab);
    assert.equal(helper.signing.distinctRoomsUsed(), 2);
    assert.equal(obsTab.states()[0], "connecting", "a real overlay is never shown the editor's 'paused' text");
    assert.ok(obsTab.events.every((e) => !/frills_demo/.test(JSON.stringify(e.data))), "the editor message stays in the editor");

    // Non-priority unseen room hits roomReserve=1 without freezing the Hub
    const pFree = listen("free.two", {}, "", "", "chat");
    await pFree.until(() => pFree.last()?.state === "limited");
    assert.equal(helper.hub.cooldownLeft(), 0, "room-only reserve guard does not pause the global Hub");

    // Already-seen first.live drops and reconnects immediately with the same roomId
    const beforeReconn = keysUsed.filter((k) => k.user === "first.live").length;
    conns.get("first.live").emit("disconnected");
    await p1.until(() => keysUsed.filter((k) => k.user === "first.live").length > beforeReconn, 2000);
    assert.equal(keysUsed.filter((k) => k.user === "first.live").at(-1).apiKey, "euler_real_key");

    // Priority VIP opens brand-new room using reserved slot and still gets the real API key
    const pVip = listen("vip.live", {}, "", "", "chat");
    await connected(pVip);
    assert.equal(keysUsed.find((k) => k.user === "vip.live")?.apiKey, "euler_real_key", "VIP keeps real Euler key");
    assert.equal(helper.signing.distinctRoomsUsed(), 3);

    await Promise.all([p1.close(), edTab.close(), obsTab.close(), pFree.close(), pVip.close()]);
    await helper.close();

    // Restart preserves the 3 seenRooms in disk cache so 24h count does not reset to 0 on reboot
    const restarted = createHelper({
      relay: { origins: [SITE], slots: 10, roomCachePath: cacheFile },
      apiKey: "euler_real_key",
      eulerRoomCap: 3,
      factory: makeFactory(),
    });
    everyHelper.push(restarted);
    assert.equal(restarted.signing.distinctRoomsUsed(), 3, "24h seen rooms restored from disk cache on restart");
    assert.equal(restarted.signing.hasSeenRoom("11111111"), true);
    await restarted.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
