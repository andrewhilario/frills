// The Frills helper, run for real on a spare port with a pretend TikTok connection: what a page sees when it listens, what the helper
// refuses, and how it keeps one connection per account and tries again by itself. No TikTok and no browser needed.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildWorkerArgs, createHelper, VERSION } from "../helper/server.mjs";
import { checkHelperUpdate, compareSemver, formatDiagnostics } from "../helper/local-bridge.mjs";
import { giftPairs } from "../helper/rooms.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "index.html"))) throw new Error("dist/ is empty. Run `npm run build` first (`npm test` does that for you).");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAST = { idleStopMs: 80, offlineWaitMs: 40, limitedWaitMs: 40, backoffMs: [30, 30] };

/** A pretend TikTok connection. `script` says what connect() does. */
class FakeConnection extends EventEmitter {
  constructor(script = {}) {
    super();
    this.script = script;
    this.gone = false;
    if (script.roomInfo) this.roomInfo = script.roomInfo; // what TikTok says about the room once connected (status 2 is "LIVE")
  }
  async connect() {
    await sleep(5);
    if (this.script.failWith) throw this.script.failWith;
  }
  async fetchAvailableGifts() { // the room's gift list (the real connection asks TikTok); `script.gifts` is what it answers
    this.giftAsks = (this.giftAsks ?? 0) + 1;
    if (this.script.giftsFail) throw new Error("gift list refused");
    return this.script.gifts;
  }
  disconnect() {
    if (this.gone) return;
    this.gone = true;
    this.emit("disconnected");
  }
}

/** A factory that hands out the scripted connections one by one (then plain working ones) and remembers them. */
function scripted(...scripts) {
  const made = [];
  const factory = async (user) => {
    const conn = new FakeConnection(scripts.shift() ?? {});
    made.push({ user, conn });
    return conn;
  };
  return { factory, made };
}

let helper;
let port;
const everyHelper = [];
const start = async (factory, tuning = {}) => {
  helper = createHelper({ distDir: dist, factory, ...FAST, ...tuning });
  everyHelper.push(helper);
  port = await helper.listen(0);
};
// A test that fails halfway must not leave a server running, or the whole run never ends.
after(async () => { for (const h of everyHelper) await h.close(); });

/** Listens to a stream like a page would, and collects its events. */
function listen(user, overlay = "") {
  const events = [];
  const req = http.get({ host: "127.0.0.1", port, path: `/tiktok/stream?user=${encodeURIComponent(user)}${overlay ? `&overlay=${overlay}` : ""}`, headers: { Host: `127.0.0.1:${port}` } });
  const done = new Promise((resolve) => {
    req.on("response", (res) => {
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
    states: () => events.filter((e) => e.name === "status").map((e) => e.data.state),
    chats: () => events.filter((e) => e.name === "chat").map((e) => e.data),
    async until(test, ms = 2000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (test()) return;
        await sleep(10);
      }
      throw new Error("Timed out. Saw: " + JSON.stringify(events.map((e) => e.name + ":" + (e.data.state ?? e.data.text ?? ""))));
    },
    close: () => { req.destroy(); return done; },
  };
}

/** A plain request with whatever Host and Origin we choose (a browser won't let a page forge these, a program will). */
const raw = (path, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
    let body = "";
    res.on("data", (c) => { body += c; });
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on("error", reject);
  req.end();
});

const chat = (id, text, over = {}) => ({ common: { msgId: id }, user: { id: "42", displayId: "pond.pal", nickname: "Pond Pal" }, content: text, userIdentity: {}, ...over });

test("it answers a ping, serves the built site with its security headers, and says no to a bad name", async () => {
  await start(scripted().factory);
  const ping = await raw("/tiktok/ping");
  assert.equal(ping.status, 200);
  assert.deepEqual(JSON.parse(ping.body), { ok: true, name: "frills-helper", version: "0.7.9", features: ["chat", "alerts", "info", "roles", "status", "viewers", "battle", "box"] });
  const editor = await raw("/editor/");
  assert.equal(editor.status, 200);
  assert.match(editor.body, /Connect your chat/);
  assert.match(editor.headers["content-security-policy"], /default-src 'self'/);
  assert.equal((await raw("/no-such-page/")).status, 404);
  assert.equal((await raw("/tiktok/stream?user=no%20spaces")).status, 400);
  assert.equal((await raw("/tiktok/stream")).status, 400);
  await helper.close();
});

test("a page from somewhere else is refused: wrong Host (DNS tricks) and wrong Origin (another website)", async () => {
  await start(scripted().factory);
  assert.equal((await raw("/tiktok/ping", { Host: "evil.example" })).status, 421);
  assert.equal((await raw("/editor/", { Host: `evil.example:${port}` })).status, 421);
  assert.equal((await raw("/tiktok/ping", { Origin: "https://evil.example" })).status, 403);
  assert.equal((await raw("/tiktok/ping", { Origin: `http://127.0.0.1:${port}` })).status, 200, "its own pages are fine");
  assert.equal((await raw("/tiktok/ping", { Host: `localhost:${port}` })).status, 200, "and so is the name localhost");
  const ping = await raw("/tiktok/ping");
  assert.equal(ping.headers["access-control-allow-origin"], undefined, "no CORS: other sites can't read answers");
  await helper.close();
});

test("a page hears the status, then each chat message once, then gifts and deletes", async () => {
  const { factory, made } = scripted();
  await start(factory);
  const page = listen("Pond.Pal");
  await page.until(() => page.states().includes("connected"));
  assert.deepEqual(page.states(), ["connecting", "connected"]);
  assert.equal(made[0].user, "pond.pal", "the name is tidied before it reaches TikTok");
  const conn = made[0].conn;
  conn.emit("chat", chat("m1", "hello pond"));
  conn.emit("chat", chat("m1", "hello pond")); // the same message arriving twice
  conn.emit("chat", chat("m2", "second", { userIdentity: { isModeratorOfAnchor: true } }));
  conn.emit("chat", chat("m3", ""));
  conn.emit("gift", { common: { msgId: "g1" }, user: { id: "7", displayId: "ann", nickname: "Ann" }, gift: { name: "Rose", type: 1 }, repeatCount: 2, repeatEnd: 0 });
  conn.emit("gift", { common: { msgId: "g2" }, user: { id: "7", displayId: "ann", nickname: "Ann" }, gift: { name: "Rose", type: 1 }, repeatCount: 5, repeatEnd: 1 });
  conn.emit("imDelete", { deleteMsgIds: ["m1"], deleteUserIds: ["99"] });
  await page.until(() => page.events.some((e) => e.name === "clear"));
  assert.deepEqual(page.chats().map((m) => [m.text, m.mod, m.gift]), [["hello pond", false, false], ["second", true, false], ["sent Rose ×5", false, true]]);
  assert.deepEqual(page.events.filter((e) => e.name === "remove").map((e) => e.data), [{ id: "m1" }]);
  assert.deepEqual(page.events.filter((e) => e.name === "clear").map((e) => e.data), [{ user: "99" }]);
  await page.close();
  await helper.close();
});

test("two pages watching the same account share one connection to TikTok", async () => {
  const { factory, made } = scripted();
  await start(factory);
  const editor = listen("pond.pal");
  const obs = listen("pond.pal");
  await Promise.all([editor.until(() => editor.states().includes("connected")), obs.until(() => obs.states().includes("connected"))]);
  assert.equal(made.length, 1);
  made[0].conn.emit("chat", chat("a1", "to both"));
  await Promise.all([editor.until(() => editor.chats().length === 1), obs.until(() => obs.chats().length === 1)]);
  await editor.close();
  await sleep(150);
  assert.equal(made[0].conn.gone, false, "one page left, so TikTok stays connected");
  made[0].conn.emit("chat", chat("a2", "still here"));
  await obs.until(() => obs.chats().length === 2);
  await obs.close();
  await helper.close();
});

test("an account that isn't live yet is waited for, and picked up when it goes live", async () => {
  class UserOfflineError extends Error {}
  const { factory, made } = scripted({ failWith: new UserOfflineError("not live") }, {});
  await start(factory);
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("offline"));
  await page.until(() => page.states().includes("connected"));
  assert.deepEqual(page.states(), ["connecting", "offline", "connected"], "no flicker back to connecting while waiting");
  assert.equal(made.length, 2);
  await page.close();
  await helper.close();
});

test("when TikTok's free connection is busy it says so and tries again", async () => {
  class SignatureRateLimitError extends Error {}
  const { factory } = scripted({ failWith: new SignatureRateLimitError("slow down") }, {});
  await start(factory);
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  assert.deepEqual(page.states(), ["connecting", "limited", "connected"]);
  await page.close();
  await helper.close();
});

test("when the signing service says busy, the account waits a pause that doubles each time in a row, and a good connection starts it over", async () => {
  class SignatureRateLimitError extends Error {}
  const busy = () => ({ failWith: new SignatureRateLimitError("slow down") });
  const calls = [];
  const scripts = [busy(), busy(), {}];
  await start(async () => { calls.push(Date.now()); return new FakeConnection(scripts.shift() ?? {}); }, { limitedWaitMs: 150, limitedMaxMs: 1000, offlineWaitMs: 5000 });
  const page = listen("first.pal");
  await page.until(() => page.states().includes("connected"), 4000);
  assert.equal(calls.length, 3, "three attempts");
  assert.ok(calls[1] - calls[0] >= 140, "it waited out the first pause (about 150 ms): " + (calls[1] - calls[0]));
  assert.ok(calls[2] - calls[1] >= 280, "the second pause was about twice the first: " + (calls[2] - calls[1]));
  assert.equal(helper.hub.strikes, 0, "a good connection started the pauses over");
  await page.close();
  await helper.close();
});

test("after a busy, the rooms do not all try again at the same moment: one goes first, and the others follow once it went through", async () => {
  class SignatureRateLimitError extends Error {}
  let inFlight = 0;
  const seen = []; // for each attempt: the busy count in a row when it began, and how many attempts were under way then (itself included)
  let failures = 4; // all four accounts hear "busy" together the first time
  const factory = async () => {
    const conn = new FakeConnection();
    conn.connect = async () => {
      inFlight += 1;
      seen.push([helper.hub.strikes, inFlight]);
      await sleep(60);
      inFlight -= 1;
      if (failures > 0) { failures -= 1; throw new SignatureRateLimitError("slow down"); }
    };
    return conn;
  };
  await start(factory, { maxRooms: 10, limitedWaitMs: 200, offlineWaitMs: 5000 });
  const pages = ["a.pal", "b.pal", "c.pal", "d.pal"].map((name) => listen(name));
  await Promise.all(pages.map((page) => page.until(() => page.states().includes("connected"), 6000)));
  const during = seen.filter(([strikes]) => strikes > 0);
  assert.ok(during.length >= 1, "something was tried while the pause counted");
  assert.ok(during.every(([, active]) => active === 1), "while it counted, only one attempt at a time: " + JSON.stringify(seen));
  assert.equal(helper.hub.strikes, 0);
  await Promise.all(pages.map((page) => page.close()));
  await helper.close();
});

test("only a few attempts to connect are under way at once, so a restart does not send every account to the signing service together", async () => {
  let now = 0;
  let most = 0;
  const factory = async () => {
    const conn = new FakeConnection();
    conn.connect = async () => {
      now += 1;
      most = Math.max(most, now);
      await sleep(120);
      now -= 1;
    };
    return conn;
  };
  await start(factory, { maxRooms: 10, connectAtOnce: 2, offlineWaitMs: 5000 });
  const pages = ["a.pal", "b.pal", "c.pal", "d.pal", "e.pal"].map((name) => listen(name));
  await Promise.all(pages.map((page) => page.until(() => page.states().includes("connected"), 5000)));
  assert.equal(most, 2, "two at a time, never more");
  await Promise.all(pages.map((page) => page.close()));
  await helper.close();
});

test("a dropped connection is retried by itself", async () => {
  const { factory, made } = scripted();
  await start(factory);
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  made[0].conn.emit("disconnected");
  await page.until(() => page.states().filter((s) => s === "connected").length === 2);
  assert.deepEqual(page.states(), ["connecting", "connected", "reconnecting", "connected"]);
  assert.equal(made.length, 2);
  await page.close();
  await helper.close();
});

test("the LIVE ending is announced, and the next LIVE is picked up", async () => {
  const { factory, made } = scripted();
  await start(factory);
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  made[0].conn.emit("streamEnd");
  await page.until(() => page.states().includes("offline"));
  await page.until(() => page.states().filter((s) => s === "connected").length === 2);
  await page.close();
  await helper.close();
});

test("the owner's list: a LIVE that ended is no longer LIVE, and a room with no page says when it leaves", async () => {
  const live = { roomInfo: { data: { status: 2, owner: { follow_info: { follower_count: 500 } } } } };
  const offline = { failWith: Object.assign(new Error("offline"), { name: "UserOfflineError" }) };
  const { factory, made } = scripted(live, ...Array(30).fill(offline));
  await start(factory, { idleStopMs: 400 });
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  const row = () => helper.hub.roster().accounts[0];
  assert.deepEqual([row().live, row().endedS, row().leavesInS, row().lastS], [true, null, null, null], "LIVE, a page open, nothing seen yet");
  made[0].conn.emit("chat", chat("m1", "hello pond"));
  assert.ok(row().lastS <= 1, "a chat line is the last thing seen");
  made[0].conn.emit("streamEnd");
  await page.until(() => page.states().includes("offline"));
  assert.equal(row().live, false, "the flag does not stay on after the LIVE ended");
  assert.ok(row().endedS >= 0 && row().endedS <= 1, "and the list says how long ago");
  assert.equal(row().leavesInS, null, "a page is still open, so it is not about to leave");
  await page.close();
  await sleep(60);
  assert.equal(row().pages, 0);
  assert.ok(row().leavesInS >= 0 && row().leavesInS <= 1, "no page: it says it is about to leave");
  await sleep(450);
  assert.equal(helper.hub.roster().accounts.length, 0, "and it is gone from the list once the wait is over");
  await helper.close();
});

test("the room asks TikTok for its gift list only when the Gift Gallery editor is open, keeps it, and tells only that editor", async () => {
  const gifts = { data: { gifts: [{ name: "Galaxy", diamond_count: 1000 }, { name: "Rose", diamond_count: 1 }, { name: "rose", diamond_count: 9 }, { name: "", diamond_count: 5 }, { name: "NoPrice" }] } };
  const { factory, made } = scripted({ gifts });
  await start(factory);
  const plain = listen("pond.pal"); // a chat overlay: not told, and nothing is asked on its account
  await plain.until(() => plain.states().includes("connected"));
  await sleep(60);
  assert.equal(made[0].conn.giftAsks ?? 0, 0, "nobody who needs the list is there, so TikTok is not asked");
  const editor = listen("pond.pal", "gallery-editor");
  await editor.until(() => editor.events.some((e) => e.name === "info" && e.data.gifts));
  assert.deepEqual(editor.events.find((e) => e.name === "info" && e.data.gifts).data.gifts, [["Rose", 1], ["Galaxy", 1000]], "cheapest first, one per name, anything without a name and a price left out");
  assert.equal(made[0].conn.giftAsks, 1);
  assert.ok(!plain.events.some((e) => e.name === "info" && e.data.gifts), "the other page is not sent the long list");
  const matcha = listen("pond.pal", "matcha-gallery-editor"); // the Matcha twin of the editor is told at once, from what the room kept
  await matcha.until(() => matcha.events.some((e) => e.name === "info" && e.data.gifts?.length === 2));
  assert.equal(made[0].conn.giftAsks, 1, "kept, not asked again");
  for (const p of [plain, editor, matcha]) await p.close();
  await helper.close();
});

test("a refused gift list leaves the editor with its own list, and is not asked again within a minute", async () => {
  const { factory, made } = scripted({ giftsFail: true });
  await start(factory);
  const editor = listen("pond.pal", "gallery-editor");
  await editor.until(() => editor.states().includes("connected"));
  await editor.until(() => made[0].conn.giftAsks === 1);
  const second = listen("pond.pal", "gallery-editor");
  await second.until(() => second.states().includes("connected"));
  await sleep(60);
  assert.equal(made[0].conn.giftAsks, 1, "one try per minute");
  assert.ok(!editor.events.some((e) => e.data.gifts) && !second.events.some((e) => e.data.gifts));
  for (const p of [editor, second]) await p.close();
  await helper.close();
});

test("giftPairs reads a list, or { data: { gifts } }, and nothing else", () => {
  assert.deepEqual(giftPairs([{ name: "Rose", diamondCount: 1 }]), [["Rose", 1]]);
  assert.deepEqual(giftPairs({ gifts: [{ name: "Rose", diamond_count: 1 }] }), [["Rose", 1]]);
  for (const odd of [null, undefined, "x", 5, {}, { data: {} }, { data: { gifts: "x" } }, [null, 3, {}]]) assert.deepEqual(giftPairs(odd), [], JSON.stringify(odd));
  assert.equal(giftPairs(Array.from({ length: 800 }, (_, i) => ({ name: "G" + i, diamond_count: i }))).length, 500);
  assert.equal(giftPairs([{ name: "x".repeat(80), diamond_count: 1 }])[0][0].length, 36);
});

test("when the last page leaves, the connection to TikTok is let go", async () => {
  const { factory, made } = scripted();
  await start(factory);
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  await page.close();
  await sleep(250);
  assert.equal(made[0].conn.gone, true);
  assert.equal(helper.hub.rooms.size, 0);
  await helper.close();
});

test("a name TikTok doesn't accept ends the attempt with a plain message, and there is a limit on accounts at once", async () => {
  class InvalidUniqueIdError extends Error {}
  const { factory } = scripted({ failWith: new InvalidUniqueIdError("bad") });
  await start(factory, { maxRooms: 1 });
  const bad = listen("pond.pal");
  await bad.until(() => bad.events.some((e) => e.data.fatal));
  assert.equal(bad.events.at(-1).data.state, "error");
  assert.match(bad.events.at(-1).data.detail, /doesn't know that name/);
  const second = listen("other.pal");
  await second.until(() => second.events.some((e) => e.data.fatal));
  assert.match(second.events.at(-1).data.detail, /already watching 1 TikTok account/);
  await bad.close();
  await second.close();
  await helper.close();
});

test("the built-in frills_demo account makes up chat through the real path and never touches TikTok", async () => {
  const { factory, made } = scripted();
  await start(factory, { demoPace: [10, 25] });
  const page = listen("Frills_Demo");
  await page.until(() => page.chats().length >= 4, 4000);
  const connected = page.events.find((e) => e.name === "status" && e.data.state === "connected");
  assert.match(connected.data.detail, /Practice chat made up by Frills/, "the page is told it is pretend");
  for (const m of page.chats()) {
    assert.ok(m.id && m.name && m.text, "every made-up message has what a real one has");
    assert.equal(typeof m.mod, "boolean");
    assert.ok(m.avatar.startsWith("data:image/svg+xml;base64,"), "every made-up chatter has a drawn picture");
  }
  assert.equal(made.length, 0, "the pretend TikTok was never asked for");
  await page.close();
  await helper.close();
});

test("it only ever listens on this computer", async () => {
  await start(scripted().factory);
  assert.equal(helper.server.address().address, "127.0.0.1");
  await helper.close();
});

test("an account that never goes live is looked for only so long, and a new connection starts the wait again", async () => {
  class UserOfflineError extends Error {}
  const never = Array.from({ length: 40 }, () => ({ failWith: new UserOfflineError("not live") }));
  const { factory, made } = scripted(...never);
  await start(factory, { offlineWaitMs: 20, offlineGiveUpMs: 150 });
  const page = listen("pond.pal");
  await page.until(() => helper.hub.rooms.get("pond.pal")?.status.detail.startsWith("Still not live"), 3000);
  const room = helper.hub.rooms.get("pond.pal");
  const looks = made.length;
  assert.ok(looks >= 2 && looks < 20, "it looked several times, then stopped: " + looks);
  await sleep(150);
  assert.equal(made.length, looks, "no more requests to TikTok once it gave up");
  assert.equal(room.running, false);
  await page.close();
  const again = listen("pond.pal");
  await again.until(() => made.length > looks, 3000);
  await again.close();
  await helper.close();
});

test("an account that stays offline is looked at less and less often, never given up on while a page listens, and found by itself when it goes LIVE", async () => {
  class UserOfflineError extends Error {}
  const offline = Array.from({ length: 12 }, () => ({ failWith: new UserOfflineError("not live") }));
  const { factory, made } = scripted(...offline);
  // 20 ms between looks, then 120 ms once 150 ms have passed (the real relay: 3 minutes, then 10 after half an hour, then 30 after 3 hours)
  await start(factory, { offlineWaitMs: 20, offlineGiveUpMs: 0, offlineSlowSteps: [[150, 120]], wakeGapMs: 1e9 });
  const page = listen("pond.pal");
  await page.until(() => /Looking again every/.test(helper.hub.rooms.get("pond.pal")?.status.detail ?? ""), 3000);
  const room = helper.hub.rooms.get("pond.pal");
  assert.match(room.status.detail, /^Not live yet. Looking again every (second|d+ seconds). Opening this link again looks right away.$/);
  assert.equal(room.running, true, "it is still looking");
  const before = made.length;
  await sleep(300);
  assert.ok(made.length - before <= 4, "at the slow pace there are only a few looks in 300 ms: " + (made.length - before));
  // the twelve offline answers run out, so a later look finds the LIVE with nobody pressing anything
  await page.until(() => room.status.state === "connected", 4000);
  assert.ok(!page.events.some((e) => e.name === "status" && /stopped looking/.test(e.data.detail ?? "")), "it never said it had stopped looking");
  await page.close();
  await helper.close();
});

test("a page that opens while the account is offline makes the relay look right away, but not again within the gap", async () => {
  class UserOfflineError extends Error {}
  const offline = Array.from({ length: 30 }, () => ({ failWith: new UserOfflineError("not live") }));
  const { factory, made } = scripted(...offline);
  await start(factory, { offlineWaitMs: 100000, offlineGiveUpMs: 0, wakeGapMs: 300 });
  const first = listen("pond.pal");
  await first.until(() => made.length === 1 && helper.hub.rooms.get("pond.pal")?.status.state === "offline", 3000);
  await sleep(350); // past the gap
  const second = listen("pond.pal");
  await second.until(() => made.length === 2, 3000); // it did not wait out its 100 seconds
  const third = listen("pond.pal"); // straight after a look: inside the gap
  await sleep(150);
  assert.equal(made.length, 2, "a page opened right after a look does not make another one");
  await Promise.all([first.close(), second.close(), third.close()]);
  await helper.close();
});

test("the relay writes how long each connection to TikTok took", async () => {
  const lines = [];
  const { factory } = scripted();
  await start(factory, { log: (line) => lines.push(line) });
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  assert.ok(lines.some((line) => /^@pond\.pal: connected in \d+\.\d s$/.test(line)), "a line says how long it took: " + JSON.stringify(lines));
  await page.close();
  await helper.close();
});

test("the shared relay enforces leak-shield and scale defaults: slower offline backoff, 2h offline cap, 30m editor-only cap, auto-drop on give-up, smart eviction, and 5m silence threshold", () => {
  const relay = createHelper({ relay: { origins: ["https://site.test"], slots: 3, maxPerIp: 5, trustProxy: false }, factory: async () => ({}) });
  const { offlineWaitMs, offlineGiveUpMs, editorOfflineGiveUpMs, dropOnGiveUp, offlineSlowSteps, idleStopMs, offlineIdleStopMs, silentMs, wakeGapMs, smartEvict, offlineEvictAfterMs, signBurst } = relay.hub.opts;
  assert.equal(offlineWaitMs, 45000, "every 45 seconds at first to save quota while still catching Go LIVE quickly");
  assert.deepEqual(offlineSlowSteps, [[600000, 120000], [1800000, 300000], [3600000, 600000]], "2m after 10m, 5m after 30m, 10m after 1h");
  assert.equal(offlineGiveUpMs, 7200000, "stops polling after 2 hours continuously offline until reopened");
  assert.equal(editorOfflineGiveUpMs, 1800000, "drops abandoned editor-only tabs after 30 minutes offline");
  assert.equal(dropOnGiveUp, true, "shared relay removes timed-out offline rooms from the roster and frees the slot");
  assert.equal(idleStopMs, 300000, "keeps live rooms warm 5 minutes on refresh");
  assert.equal(offlineIdleStopMs, 45000, "drops abandoned offline rooms after 45 seconds");
  assert.equal(silentMs, 300000, "waits 5 minutes of complete silence before reconnecting");
  assert.equal(wakeGapMs, 60000, "throttles manual wake-ups to once per minute");
  assert.equal(smartEvict, true, "idle/offline rooms yield slots automatically when full");
  assert.equal(offlineEvictAfterMs, 120000, "offline rooms eligible to yield after 2 minutes");
  assert.equal(signBurst, 5, "burst of 5 before per-minute Euler pacing kicks in");
  assert.ok(offlineSlowSteps.every(([after, every], i) => every > (offlineSlowSteps[i - 1]?.[1] ?? offlineWaitMs) && after > (offlineSlowSteps[i - 1]?.[0] ?? 0)), "each step is later and slower than the one before");
});

test("leak shield: fetchIsLive() === false skips conn.connect() completely, cached roomId speeds reconnects, websocketData prevents false silence reconnects, and offlineIdleStopMs drops offline rooms fast", async () => {
  // 1. Direct fetchIsLive() === false never calls conn.connect() and counts offlineSaved
  let connectCalls = 0;
  let liveFlag = false;
  const connectRoomIds = [];
  const factory = async () => {
    const c = new EventEmitter();
    c.roomId = "room_999";
    c.fetchIsLive = async () => liveFlag;
    c.connect = async (rid) => {
      connectCalls += 1;
      connectRoomIds.push(rid ?? null);
      c.roomInfo = { data: { status: 2 } };
    };
    c.disconnect = () => { c.gone = true; c.emit("disconnected"); };
    return c;
  };
  await start(factory, { offlineWaitMs: 30, offlineGiveUpMs: 0, silentMs: 120, idleStopMs: 400, offlineIdleStopMs: 60 });
  const p = listen("shield.user");
  await p.until(() => p.states().includes("offline"), 2000);
  await sleep(80);
  assert.equal(connectCalls, 0, "conn.connect() is never called while fetchIsLive() says offline");
  assert.ok(helper.signing.metrics.offlineSaved >= 1, "tracks saved offline checks");

  // 2. When offline tab closes, offlineIdleStopMs (60ms) drops the room fast instead of waiting idleStopMs (400ms)
  await p.close();
  await sleep(140);
  assert.equal(helper.hub.rooms.has("shield.user"), false, "abandoned offline room dropped quickly");

  // 3. When user goes live, conn.connect() runs, caches roomId, and websocketData prevents silence reconnects
  liveFlag = true;
  const p2 = listen("shield.user");
  await p2.until(() => p2.states().includes("connected"), 2000);
  assert.equal(connectCalls, 1);
  assert.equal(connectRoomIds[0], null);
  const firstConn = helper.hub.rooms.get("shield.user").conn;
  const pulse = setInterval(() => firstConn.emit("websocketData", Buffer.from("hb")), 35);
  await sleep(280);
  clearInterval(pulse);
  assert.equal(connectCalls, 1, "raw websocketData heartbeats keep quiet live room from reconnecting");

  // 4. On unexpected drop, reconnect passes cached roomId directly to conn.connect(roomId)
  firstConn.emit("disconnected");
  await p2.until(() => connectCalls >= 2, 2000);
  assert.equal(connectRoomIds[1], "room_999", "reuses cached roomId on reconnect");
  assert.equal(helper.signing.metrics.roomIdCacheHits, 1);
  assert.equal(helper.signing.metrics.liveConnects, 1);
  assert.equal(helper.signing.metrics.reconnects, 1);

  await p2.close();
  await helper.close();

  // 5. Daily budget guard pauses before firing doomed Euler requests when cap - reserve is reached
  let blockedConnects = 0;
  await start(async () => {
    const c = new EventEmitter();
    c.connect = async () => { blockedConnects += 1; };
    c.disconnect = () => {};
    return c;
  }, { apiKey: "single_key", eulerCap: 2, eulerReserve: 1, limitedWaitMs: 60000 });
  helper.signing.use(); // 1 used of 2 cap with 1 reserved -> 0 available
  assert.equal(helper.signing.canSign(), false);
  const p3 = listen("guarded.user");
  await p3.until(() => p3.states().includes("limited"), 2000);
  assert.equal(blockedConnects, 0, "budget guard stops conn.connect() before touching Euler");
  assert.ok(helper.signing.metrics.budgetBlocked >= 1);
  await p3.close();
  await helper.close();

  // 6. Descriptive error capture: InvalidResponseCompositeError and SignAPIError populate room.lastError and roster()
  class InvalidResponseCompositeError extends Error {
    constructor(msg, errs) { super(msg); this.config = { requestErrs: errs }; }
  }
  await start(async () => {
    const c = new EventEmitter();
    c.connect = async () => {
      throw new InvalidResponseCompositeError("Failed to retrieve Room ID from all sources.", [
        new Error("Request failed with status code 403 (Forbidden): GET https://www.tiktok.com/api-live/user/room/?api_key=euler_secret1234567890"),
      ]);
    };
    c.disconnect = () => {};
    return c;
  }, { backoffMs: [5000] });
  const p4 = listen("err.user");
  await p4.until(() => p4.states().includes("error"), 2000);
  const entry = helper.hub.roster().accounts.find((a) => a.user === "err.user");
  assert.equal(entry.state, "error");
  assert.match(entry.lastError, /Room lookup failed: TikTok API 403 \(blocked\)/);
  assert.ok(!entry.lastError.includes("euler_secret"), "never leaks API keys into status error text");
  await p4.close();
  await helper.close();

  // 7. Direct TikTok pacer + shared 403 cooldown prevents restart burst storms and skips conn.connect() on 403
  let directCalls = 0;
  let connectOn403 = 0;
  let blockedOnce = false;
  const timestamps = [];
  await start(async (user) => {
    const c = new EventEmitter();
    c.roomId = `rid_${user}`;
    c.checkLiveDirect = async () => {
      directCalls += 1;
      timestamps.push(Date.now());
      if (!blockedOnce && directCalls === 2) {
        blockedOnce = true;
        throw Object.assign(new Error("HTTP 403"), { status: 403 });
      }
      return { live: true, roomId: c.roomId, followers: 500, viewers: 12 };
    };
    c.connect = async (rid) => {
      connectOn403 += 1;
      assert.equal(rid, c.roomId, "reuses roomId from direct probe");
    };
    c.disconnect = () => {};
    return c;
  }, { maxRooms: 5, directBurst: 1, directGapMs: 60, tiktokWaitMs: 120, tiktokMaxMs: 240 });
  const a1 = listen("pace.one");
  const a2 = listen("pace.two");
  await a1.until(() => a1.states().includes("connected"), 2000);
  await a2.until(() => a2.states().includes("limited"), 2000);
  assert.equal(helper.hub.roster().accounts.find((a) => a.user === "pace.one").live, true, "falls back to directProbe live status");
  assert.equal(helper.hub.roster().accounts.find((a) => a.user === "pace.one").followers, 500);
  await a2.until(() => a2.states().includes("connected"), 3000);
  assert.equal(connectOn403, 2, "403 never fell through into conn.connect(); resumed automatically after shared cooldown");
  await Promise.all([a1.close(), a2.close()]);
  await helper.close();
});

test("a chat message with emotes, and an emote-only message, reach a page as pictures with their places", async () => {
  const { factory, made } = scripted();
  await start(factory);
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  const conn = made[0].conn;
  const url = "https://p16-webcast.tiktokcdn.com/webcast-va/rose.webp";
  const user = { id: "7", displayId: "ann", nickname: "Ann" };
  conn.emit("chat", { common: { msgId: "e1" }, user, content: "love this", emotes: [{ placeInComment: 4, emote: { emoteId: "1", image: { imageUrl: url } } }] });
  conn.emit("chat", { common: { msgId: "e2" }, user, content: "", emotes: [{ placeInComment: 0, emote: { emoteId: "1", image: { imageUrl: url } } }] });
  conn.emit("emote", { common: { msgId: "e3" }, user, emoteList: [{ emoteId: "2", image: { url: [url] } }] });
  conn.emit("chat", { common: { msgId: "e4" }, user, content: "from nowhere", emotes: [{ placeInComment: 0, emote: { emoteId: "1", image: { imageUrl: "https://evil.example/x.png" } } }] });
  await page.until(() => page.chats().length === 4);
  assert.deepEqual(page.chats().map((m) => [m.text, m.pics ?? null]), [
    ["love this", [{ at: 4, url }]],
    ["", [{ at: 0, url }]],
    ["", [{ at: 0, url }]],
    ["from nowhere", null],
  ]);
  await page.close();
  await helper.close();
});

// ── a connection that says "connected" and then says nothing ─────────────────────────────────────────────────────────────────────

test("a connection that says connected and then goes silent is let go and replaced by a fresh one, which delivers", async () => {
  const { factory, made } = scripted();
  await start(factory, { silentMs: 120, silentMaxMs: 480 });
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  await page.until(() => made.length === 2, 3000); // the first never says a word
  assert.equal(made[0].conn.gone, true, "the silent one is let go");
  await page.until(() => page.states().filter((s) => s === "connected").length === 2, 2000);
  assert.ok(page.states().includes("reconnecting"), "the page is told it is connecting again");
  made[1].conn.emit("chat", chat("1", "hello from the fresh one"));
  await page.until(() => page.chats().some((c) => c.text === "hello from the fresh one"));
  await page.close();
  await helper.close();
});

test("a connection that keeps hearing from TikTok, even only the viewer count, is left alone", async () => {
  const { factory, made } = scripted();
  await start(factory, { silentMs: 150 });
  const page = listen("pond.pal");
  await page.until(() => page.states().includes("connected"));
  const tick = setInterval(() => made[0].conn.emit("roomUser", { viewerCount: 3 }), 40);
  await sleep(700); // several times the silence that would have replaced it
  clearInterval(tick);
  assert.equal(made.length, 1, "no new connection was made");
  assert.equal(made[0].conn.gone, false);
  await page.close();
  await helper.close();
});

test("a silence that a fresh connection did not change is waited out for twice as long the next time, and a switch off is respected", async () => {
  const { factory, made } = scripted();
  const times = [];
  const stamped = async (user, options) => { times.push(Date.now()); return factory(user, options); };
  await start(stamped, { silentMs: 100, silentMaxMs: 400 });
  const page = listen("pond.pal");
  await page.until(() => times.length >= 4, 6000);
  const gaps = [times[1] - times[0], times[2] - times[1], times[3] - times[2]];
  assert.ok(gaps[1] > gaps[0] * 1.3 && gaps[2] > gaps[1] * 1.3, "each wait is longer than the last: " + gaps.join(", ") + " ms");
  assert.ok(gaps[2] < 700, "and it stops growing at the limit: " + gaps.join(", ") + " ms");
  await page.close();
  await helper.close();

  const off = scripted();
  await start(off.factory, { silentMs: 0 });
  const quiet = listen("pond.pal");
  await quiet.until(() => quiet.states().includes("connected"));
  await sleep(400);
  assert.equal(off.made.length, 1, "with the watch switched off a silent connection stays");
  await quiet.close();
  await helper.close();
});

test("local bridge mode answers Frills website origins with CORS + Private Network Access on /tiktok/* only, locks /local/* to same-origin, and takes no signing key", async () => {
  const keysSeen = [];
  const { factory } = scripted();
  const wrappedFactory = async (user, opts) => { keysSeen.push(opts?.apiKey || ""); return factory(user, opts); };
  helper = createHelper({ distDir: "", factory: wrappedFactory, bridgeOrigins: ["https://frills.valwidgets.live"], idleStopMs: 80 });
  port = await helper.listen(0);

  // 1. Bridge origin gets CORS + Private Network Access on /tiktok/ping and OPTIONS preflight
  const ping = await raw("/tiktok/ping", { Origin: "https://frills.valwidgets.live" });
  assert.equal(ping.status, 200);
  assert.equal(ping.headers["access-control-allow-origin"], "https://frills.valwidgets.live");
  assert.equal(ping.headers["access-control-allow-private-network"], "true");
  assert.equal(JSON.parse(ping.body).name, "frills-helper");

  const pre = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/tiktok/ping", method: "OPTIONS", headers: { Origin: "https://frills.valwidgets.live" } }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers["access-control-allow-private-network"], "true");

  // 2. Untrusted origins are refused everywhere, and even Frills' website cannot touch /local/*
  assert.equal((await raw("/tiktok/ping", { Origin: "https://evil.example" })).status, 403);
  assert.equal((await raw("/local/status", { Origin: "https://frills.valwidgets.live" })).status, 403);

  // 3. Same-origin local dashboard renders cleanly at / and /helper/
  const dash = await raw("/");
  assert.equal(dash.status, 200);
  assert.match(dash.body, /Frills PC Helper/);
  assert.match(dash.body, /40–80 MB RAM/);
  assert.equal((await raw("/helper/")).status, 200);

  // 4. There is no place to give it a signing key (the signing service's terms do not allow that): not on the page, and not behind it
  assert.doesNotMatch(dash.body, /<input|<form|API key<|\/local\/config/i);
  const refused = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/local/config", method: "POST", headers: { "Content-Type": "application/json" } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", reject);
    req.end(JSON.stringify({ eulerApiKey: "euler_local_test_key" }));
  });
  assert.ok(refused >= 400, `refused with ${refused}`);
  const stream = listen("pond.pal");
  await stream.until(() => stream.states().includes("connected"));
  assert.equal(keysSeen[0], "", "it connects without a key");
  await stream.close();
  await helper.close();
});

test("the helper app deletes a signing key an older version saved, and ignores one set on the PC", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { spawn } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "frills-old-key-"));
  const saved = join(dir, "config.json");
  writeFileSync(saved, JSON.stringify({ eulerApiKey: "euler_old_saved_key", tikToolsApiKey: "old_tt_key" }));
  const at = 20000 + Math.floor(Math.random() * 20000);
  const app = spawn(process.execPath, [join(import.meta.dirname, "..", "helper", "server.mjs"), "--bridge", "--foreground", "--no-open", `--port=${at}`], {
    env: { ...process.env, FRILLS_HELPER_CONFIG: saved, EULER_API_KEY: "euler_key_from_the_pc", TIKTOOLS_API_KEY: "tt_key_from_the_pc" }, stdio: "ignore",
  });
  try {
    let status = null;
    for (let i = 0; i < 60 && !status; i += 1) {
      await sleep(150);
      status = await fetch(`http://127.0.0.1:${at}/local/status`).then((r) => r.json()).catch(() => null);
    }
    assert.deepEqual(status?.keys, { eulerConfigured: false, tiktoolsConfigured: false });
    assert.equal(existsSync(saved), false, "the old saved key is gone from the PC");
  } finally {
    app.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v0.7.7 polish: compareSemver, zero-PII formatDiagnostics, quiet /local/update-check caching, and dashboard UI controls", async () => {
  assert.equal(compareSemver("0.7.6", "0.7.7"), -1);
  assert.equal(compareSemver("v0.7.7", "0.7.7"), 0);
  assert.equal(compareSemver("0.8.0", "0.7.7"), 1);
  assert.equal(compareSemver("bad", "0.7.7"), null);

  const diag = formatDiagnostics({
    version: VERSION,
    mode: "bridge",
    port: 8765,
    nodeVersion: "v22.14.0",
    platform: "win32",
    arch: "x64",
    uptimeS: 125,
    memoryMB: 52,
    rooms: [
      { user: "secret_streamer_handle", live: true, state: "connected" },
      { user: "another_private_name", live: false, state: "offline" },
    ],
    keys: { eulerConfigured: true, tiktoolsConfigured: false },
    signing: { busy: false, connectsDay: 4 },
    lastError: "",
  });
  assert.match(diag, /Frills PC Helper diagnostics/);
  assert.match(diag, /Version: v0\.7\.9 \(bridge\)/);
  assert.match(diag, /Uptime: 2m 5s/);
  assert.match(diag, /Active rooms: 2 \(live: 1, offline: 1, error: 0\)/);
  assert.match(diag, /Signing keys: Euler set · TikTools none/);
  assert.ok(!diag.includes("secret_streamer_handle"), "diagnostics never leak TikTok handles");
  assert.ok(!diag.includes("another_private_name"), "diagnostics never leak offline handles");

  // checkHelperUpdate rejects unsafe non-https URLs and never throws on network error
  const errCheck = await checkHelperUpdate({
    currentVersion: "0.7.7",
    versionUrl: "https://frills.valwidgets.live/helper-version.json",
    fetchImpl: async () => { throw new Error("offline"); },
  });
  assert.equal(errCheck.ok, false);
  assert.equal(errCheck.updateAvailable, false);

  const newerCheck = await checkHelperUpdate({
    currentVersion: "0.7.7",
    versionUrl: "https://frills.valwidgets.live/helper-version.json",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        version: "0.7.8",
        downloadUrl: "javascript:alert(1)",
        guideUrl: "https://frills.valwidgets.live/guides/tiktok/#pc-helper",
        sizeMb: "87.4",
      }),
    }),
  });
  assert.equal(newerCheck.ok, true);
  assert.equal(newerCheck.updateAvailable, true);
  assert.equal(newerCheck.latestVersion, "0.7.8");
  assert.equal(newerCheck.downloadUrl, "https://frills.valwidgets.live/downloads/Frills-Helper.exe", "unsafe downloadUrl falls back to safe default");

  // Live local helper: /local/status exposes diagnostic metadata, /local/update-check is same-origin only & cached
  let fetchCalls = 0;
  const { factory } = scripted();
  helper = createHelper({
    distDir: "",
    factory,
    bridgeOrigins: ["https://frills.valwidgets.live"],
    versionUrl: "https://frills.valwidgets.live/helper-version.json",
    updateCheckFetch: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        json: async () => ({
          version: "0.8.0",
          downloadUrl: "https://frills.valwidgets.live/downloads/Frills-Helper.exe",
          guideUrl: "https://frills.valwidgets.live/guides/tiktok/#pc-helper",
          sizeMb: "88.0",
        }),
      };
    },
    idleStopMs: 80,
  });
  port = await helper.listen(0);

  assert.equal((await raw("/local/update-check", { Origin: "https://frills.valwidgets.live" })).status, 403, "/local/update-check blocks external origins");
  const u1 = JSON.parse((await raw("/local/update-check")).body);
  const u2 = JSON.parse((await raw("/local/update-check")).body);
  assert.equal(u1.ok, true);
  assert.equal(u1.updateAvailable, true);
  assert.equal(u1.latestVersion, "0.8.0");
  assert.deepEqual(u2, u1);
  assert.equal(fetchCalls, 1, "update check result is cached in memory");

  const st = JSON.parse((await raw("/local/status")).body);
  assert.equal(st.version, VERSION);
  assert.equal(st.mode, "bridge");
  assert.equal(st.nodeVersion, process.version);
  assert.equal(st.platform, process.platform);
  assert.equal(st.arch, process.arch);
  assert.equal(typeof st.uptimeS, "number");
  assert.equal(typeof st.lastError, "string");

  const dash = (await raw("/helper/")).body;
  assert.match(dash, /id="copy-diag-btn"/);
  assert.match(dash, /id="update-banner" hidden/);
  assert.match(dash, /\/local\/update-check/);
  await helper.close();
});

test("v0.7.8 background mode: buildWorkerArgs, safe same-origin POST /local/shutdown, and Stop PC Helper dashboard button", async () => {
  // 1. buildWorkerArgs handles both SEA argv layouts and plain Node
  assert.deepEqual(
    buildWorkerArgs({ sea: true, argv: ["C:\\Frills-Helper.exe", "C:\\Frills-Helper.exe", "--port=18778", "--no-wait", "--no-open"] }),
    ["--port=18778", "--background-worker", "--no-open"],
  );
  assert.deepEqual(
    buildWorkerArgs({ sea: true, argv: ["C:\\Frills-Helper.exe", "--port=18778", "--background"] }),
    ["--port=18778", "--background-worker", "--no-open"],
  );
  assert.deepEqual(
    buildWorkerArgs({ sea: false, argv: ["node", "helper/server.mjs", "--bridge", "--background", "--port=18778", "--no-wait"] }),
    ["helper/server.mjs", "--bridge", "--port=18778", "--background-worker", "--no-open"],
  );

  // 2. POST /local/shutdown enforces method, same-origin, and X-Frills-Local header before calling onShutdown
  let shutdownCalled = 0;
  const { factory } = scripted();
  helper = createHelper({
    distDir: "",
    factory,
    bridgeOrigins: ["https://frills.valwidgets.live"],
    onShutdown: () => { shutdownCalled += 1; },
    idleStopMs: 80,
  });
  everyHelper.push(helper);
  port = await helper.listen(0);

  const reqShutdown = (method, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/local/shutdown", method, headers }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });

  assert.equal((await reqShutdown("GET", { "X-Frills-Local": "1" })).status, 405, "GET is refused");
  assert.equal((await reqShutdown("POST", { Origin: "https://frills.valwidgets.live", "X-Frills-Local": "1" })).status, 403, "external Frills origin cannot shut down local helper");
  assert.equal((await reqShutdown("POST", { Origin: "https://evil.example", "X-Frills-Local": "1" })).status, 403, "untrusted origin cannot shut down local helper");
  assert.equal((await reqShutdown("OPTIONS", { Origin: "https://frills.valwidgets.live" })).status, 403, "OPTIONS preflight is refused");
  const missingHeader = await reqShutdown("POST", { Origin: `http://127.0.0.1:${port}` });
  assert.equal(missingHeader.status, 403, "missing X-Frills-Local header is refused against CSRF forms");
  assert.equal(JSON.parse(missingHeader.body).error, "local_header_required");
  assert.equal(shutdownCalled, 0, "onShutdown was not called on rejected requests");

  const dash = (await raw("/helper/")).body;
  assert.match(dash, /id="stop-btn"/);
  assert.match(dash, /Stop PC Helper/);
  assert.match(dash, /\/local\/shutdown/);
  assert.match(dash, /X-Frills-Local/);
  assert.match(dash, /safely close the command window and this browser tab/);

  const okStop = await reqShutdown("POST", { Origin: `http://127.0.0.1:${port}`, "X-Frills-Local": "1" });
  assert.equal(okStop.status, 200);
  assert.deepEqual(JSON.parse(okStop.body), { ok: true, stopping: true });
  await sleep(250);
  assert.equal(shutdownCalled, 1, "onShutdown fired cleanly after response finished");
  await helper.close();
});

test("shared relay removes ended accounts after offlineGiveUpMs even across transient 403/network blips, and drops editor-only tabs faster", async () => {
  class UserOfflineError extends Error {}
  let tries = 0;
  const factory = async () => {
    const c = new EventEmitter();
    c.disconnect = () => {};
    c.connect = async () => {
      tries += 1;
      // Interleave transient non-offline errors between offline checks — these must NEVER reset offlineSince!
      if (tries % 2 === 0) throw new Error("transient network glitch");
      throw new UserOfflineError("not live");
    };
    return c;
  };
  helper = createHelper({
    relay: { origins: ["https://site.test"], slots: 3, maxPerIp: 10, trustProxy: false },
    factory,
    offlineWaitMs: 25,
    backoffMs: [25],
    offlineGiveUpMs: 600,
    editorOfflineGiveUpMs: 120,
    dropOnGiveUp: true,
    idleStopMs: 5000,
    offlineIdleStopMs: 5000,
    beatMs: 5000,
  });
  everyHelper.push(helper);
  port = await helper.listen(0);

  // 1. Editor-only tab (e.g. alerts-editor) hits shorter editorOfflineGiveUpMs, receives fatal+done status, closes SSE, and disappears from hub.rooms/roster
  const edClosed = new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/tiktok/stream?user=musstofa_&overlay=alerts-editor", headers: { Origin: "https://site.test" } }, (res) => {
      let buf = "";
      res.on("data", (c) => { buf += c.toString("utf8"); });
      res.on("end", () => resolve({ status: res.statusCode, body: buf }));
    });
    req.on("error", () => resolve({ status: 0, body: "" }));
  });
  const edRes = await edClosed;
  assert.equal(edRes.status, 200);
  assert.match(edRes.body, /"state":"offline"/);
  assert.match(edRes.body, /"fatal":true/);
  assert.match(edRes.body, /"done":true/);
  assert.equal(helper.hub.rooms.has("musstofa_"), false, "ended editor-only account is removed from hub.rooms");
  assert.equal(helper.hub.roster().accounts.some((a) => a.user === "musstofa_"), false, "removed from Owner Live Roster too");

  // 2. Real OBS overlay (overlay=alerts) still drops cleanly at offlineGiveUpMs even when transient errors occur mid-wait
  tries = 0;
  const ovClosed = new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/tiktok/stream?user=uncleone&overlay=alerts", headers: { Origin: "https://site.test" } }, (res) => {
      let buf = "";
      res.on("data", (c) => { buf += c.toString("utf8"); });
      res.on("end", () => resolve({ status: res.statusCode, body: buf }));
    });
    req.on("error", () => resolve({ status: 0, body: "" }));
  });
  // Wait 200ms (> editorOfflineGiveUpMs 120ms, < offlineGiveUpMs 600ms): OBS overlay must still be waiting
  await sleep(200);
  assert.equal(helper.hub.rooms.has("uncleone"), true, "real OBS overlay waits longer than editor-only timeout");
  const ovRes = await ovClosed;
  assert.match(ovRes.body, /"fatal":true/);
  assert.equal(helper.hub.rooms.has("uncleone"), false, "real OBS overlay is removed once offlineGiveUpMs expires despite transient blips");
  await helper.close();
});
