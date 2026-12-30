// The battle scoreboard: how TikTok's battle events become one line for the page, who gets it, and what the page makes of it. A pretend TikTok connection, no network.
// The shapes are the ones two real battles had on 28 December 2026.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHelper } from "../helper/server.mjs";
import { mapBattle, rareKind } from "../helper/map.mjs";
import { DEMO_USER, DemoConnection } from "../helper/demo.mjs";
import { BATTLE, BattleBoard, acceptBattle } from "../src/js/battle.js";
import { connectTikTok } from "../src/js/tiktok.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PIC = "https://p16.tiktokcdn.com/a.jpeg";
const T0 = 1798425000000;
const settings = (over = {}) => ({ battleType: 1, status: 1, startTimeMs: String(T0), duration: 301, extraDurationSecond: "0", ...over });
const host = (key, displayId, nickName) => ({ key, value: { user: { userId: key, displayId, nickName, avatarThumb: { urlList: [PIC] } } } });
// (the other host comes first on purpose: the side is told by the name, not by the order)
const start = (over = {}) => ({ common: { msgId: "m1", createTime: String(T0 + 1000) }, battleId: "b1", action: 4, battleSettings: settings(), anchorsInfo: [host("222", "Rival.Bun", "Rival Bun"), host("111", "Pond.Pal", "Pond Pal")], ...over });
const score = (mine, theirs, at = T0 + 61000, over = {}) => ({ common: { createTime: String(at) }, battleId: "b1", battleSettings: settings(), armies: { 222: { hostscore: String(theirs) }, 111: { hostscore: String(mine) } }, ...over });
const end = (mine, theirs, over = {}) => ({ common: { createTime: String(T0 + 301000) }, battleId: "b1", action: 5, battleSettings: settings({ status: 3 }), battleResult: { 222: { score: String(theirs), result: 1 }, 111: { score: String(mine) } }, ...over });

test("a battle: the start has the names, the scores keep them, the end has the last word", () => {
  const who = { user: "pond.pal" };
  const a = mapBattle(start(), { ...who, now: 5000 });
  assert.deepEqual(a, { id: "b1", state: "on", endsAt: 305000, sides: [{ id: "111", name: "Pond Pal", avatar: PIC, score: 0 }, { id: "222", name: "Rival Bun", avatar: PIC, score: 0 }] });
  const b = mapBattle(score(445, 2016), { ...who, before: a, now: 65300 });
  assert.deepEqual([b.state, b.endsAt, b.sides[0].name, b.sides[0].score, b.sides[1].score], ["on", 305000, "Pond Pal", 445, 2016], "an event that was 0.3 seconds on its way does not move the clock");
  assert.equal(mapBattle(score(445, 2016, T0 + 61000, { battleSettings: settings({ extraDurationSecond: "10" }) }), { ...who, before: a, now: 65000 }).endsAt, 315000, "extra time does");
  const c = mapBattle(end(500, 2100), { ...who, before: b, now: 305000 });
  assert.deepEqual([c.state, c.sides[0].score, c.sides[1].score], ["done", 500, 2100]);
  assert.equal(mapBattle(score(501, 2100), { ...who, before: c }), null, "a late score after the end changes nothing");
  assert.equal(mapBattle(start({ battleId: "b2" }), { ...who, before: c }).id, "b2", "the next battle starts clean");
});

test("a battle that was already on, was called off, or is not one against one", () => {
  assert.equal(mapBattle(score(5, 9), { user: "pond.pal" }), null, "nothing says which side is the streamer");
  const joined = mapBattle(score(5, 9), { user: "pond.pal", host: "111" });
  assert.deepEqual(joined.sides.map((s) => [s.name, s.score]), [["pond.pal", 5], ["Opponent", 9]], "the account's own number does");
  assert.equal(mapBattle(score(5, 9, T0, { battleSettings: settings({ status: 3 }) }), { user: "pond.pal", host: "111" }), null, "one that is already over is not started again");
  assert.equal(mapBattle(start({ action: 3 }), { user: "pond.pal", before: joined }).state, "off");
  assert.equal(mapBattle({ ...start({ action: 6 }) }, { user: "pond.pal", before: joined }).state, "off", "cut short with no result");
  assert.equal(mapBattle({ ...end(7, 9), action: 6 }, { user: "pond.pal", before: joined }).state, "done", "cut short with a result");
  assert.equal(mapBattle(start({ action: 1 }), { user: "pond.pal" }), null, "only asked");
  assert.equal(mapBattle(start({ battleSettings: settings({ battleType: 3 }) }), { user: "pond.pal" }), null, "a group battle");
  for (const nonsense of [null, undefined, {}, { battleId: "x" }, start({ anchorsInfo: "no" }), start({ anchorsInfo: [null, {}] })]) assert.equal(mapBattle(nonsense, { user: "pond.pal" }), null);
});

test("the rare events are told apart", () => {
  assert.deepEqual([rareKind("subNotify"), rareKind("superFanJoin"), rareKind("envelope", { display: 1, envelopeInfo: { businessType: 21 } }), rareKind("envelope", { display: 1, envelopeInfo: { businessType: 1, sendUserName: "Mochi" } }), rareKind("envelope", { display: 1, envelopeInfo: { businessType: 19 } })], ["sub", "superFanJoin", "tiktokBox", "viewerBox", ""]);
  assert.equal(rareKind("envelope", { display: 2, envelopeInfo: { businessType: 1 } }), "", "a box that goes is not a second box");
  assert.equal(rareKind("envelope", { display: 1, envelopeInfo: { businessType: 7, sendUserName: "TikTok" } }), "box7", "a kind we have not met is counted under its number");
});

// ── the relay ────────────────────────────────────────────────────────────────────

class FakeConnection extends EventEmitter {
  async connect() { await sleep(2); }
  disconnect() { this.emit("disconnected"); }
}
const helpers = [];
after(async () => { for (const h of helpers) await h.close(); });

test("the relay sends a battle only to the pages that asked, at most one score a second, and tells a page that opens in the middle", async () => {
  const made = [];
  const helper = createHelper({ relay: { origins: ["https://frills.example"], slots: 3 }, factory: async () => { const c = new FakeConnection(); made.push(c); return c; }, log: () => {} });
  helpers.push(helper);
  const page = (events) => { const got = []; return { got, events: new Set(events), overlay: "battle", send: (event, data) => { if (event === "alert") got.push(data); }, close() {} }; };
  const board = page(["battle"]);
  const chat = page([]);
  const now = Date.now();
  const live = (e) => ({ ...e, common: { ...e.common, createTime: String(now) }, battleSettings: { ...e.battleSettings, startTimeMs: String(now) } });
  const room = helper.hub.subscribe("pond.pal", board);
  helper.hub.subscribe("pond.pal", chat);
  while (!made[0]?.listenerCount("linkMicBattle")) await sleep(5);
  made[0].emit("linkMicBattle", live(start()));
  for (let i = 1; i <= 20; i++) made[0].emit("linkMicArmies", live(score(i, i * 2)));
  assert.equal(board.got.length, 1, "the start goes at once, the scores wait");
  await sleep(1100);
  assert.equal(board.got.length, 2, "twenty scores in a moment are one line");
  assert.deepEqual(board.got[1].sides.map((s) => s.score), [20, 40], "the newest");
  assert.ok(board.got[1].left > 298000 && board.got[1].left <= 301000);
  assert.equal(board.got[1].sides[0].id, undefined, "TikTok's own numbers for people stay here");

  const late = page(["battle"]);
  helper.hub.subscribe("pond.pal", late);
  assert.deepEqual(late.got.map((e) => [e.state, e.sides[0].score]), [["on", 20]]);

  made[0].emit("linkMicBattle", live(end(30, 40)));
  assert.equal(board.got.at(-1).state, "done", "the end goes at once");
  assert.equal(chat.got.length, 0, "a page that did not ask gets nothing");
  const after_ = page(["battle"]);
  helper.hub.subscribe("pond.pal", after_);
  assert.equal(after_.got.length, 0, "a battle that is over is not shown to a page that opens later");

  made[0].emit("subNotify", { common: { msgId: "s1" } });
  made[0].emit("subNotify", { common: { msgId: "s1" } });
  made[0].emit("envelope", { common: { msgId: "e1" }, display: 1, envelopeInfo: { envelopeId: "b1", businessType: 20 } });
  made[0].emit("envelope", { common: { msgId: "e2" }, display: 2, envelopeInfo: { envelopeId: "b1", businessType: 20 } });
  made[0].emit("linkMicBattle", { ...live(start({ battleId: "g1" })), battleSettings: settings({ battleType: 3 }) });
  assert.deepEqual(helper.hub.rare, { battle: 1, sub: 1, tiktokBox: 1, groupBattle: 1 }, "counted once each, and only numbers");
  assert.ok(room);
});

test("the practice account has battles too, in TikTok's shape", async () => {
  const conn = new DemoConnection({ pace: [5, 10] });
  let fight = null;
  for (const name of ["linkMicBattle", "linkMicArmies"]) conn.on(name, (d) => { fight = mapBattle(d, { user: DEMO_USER, before: fight }) ?? fight; });
  await conn.connect();
  await sleep(600);
  conn.disconnect();
  assert.equal(fight.state, "on");
  assert.deepEqual(fight.sides.map((s) => s.name), ["Frilly", "Rival Bun"]);
  assert.ok(fight.sides[0].score + fight.sides[1].score > 0 && fight.sides.every((s) => s.avatar));
});

// ── the page ─────────────────────────────────────────────────────────────────────

const line = (over = {}) => ({ kind: "battle", id: "b1", state: "on", left: 60000, sides: [{ name: "Pond Pal", avatar: PIC, score: 300 }, { name: "Rival Bun", avatar: "", score: 100 }], ...over });

test("what the relay sends is checked before it is drawn", () => {
  assert.equal(acceptBattle({ kind: "gift" }), null);
  assert.equal(acceptBattle(line({ sides: [{ name: "one" }] })), null);
  assert.equal(acceptBattle(line({ state: "nonsense" })), null);
  const odd = acceptBattle(line({ left: -5, sides: [{ name: "A\u0000B" + "x".repeat(99), avatar: "https://evil.example/a.png", score: -3 }, { score: "12" }] }));
  assert.deepEqual([odd.left, odd.sides[0].name.length, odd.sides[0].avatar, odd.sides[0].score, odd.sides[1].name, odd.sides[1].score], [0, 40, "", 0, "Opponent", 12]);
});

test("a page asks the relay for battles and is handed them as they came", () => {
  const heard = {};
  let address = "";
  const got = [];
  const conn = connectTikTok({ user: "pond.pal", base: "https://relay.example", events: ["battle"], onAlert: (e) => got.push(e), eventSourceFactory: (url) => { address = url; return { addEventListener: (name, fn) => { heard[name] = fn; }, close() {} }; } });
  heard.alert({ data: JSON.stringify(line()) });
  conn.stop();
  assert.match(address, /[?&]events=battle(&|$)/);
  assert.deepEqual(got, [line()]);
});

test("the board: clock, share of the bar, winner, and gone again", () => {
  let now = 0;
  const seen = [];
  const board = new BattleBoard(BATTLE.sanitize({ winnerSeconds: 10 }), { now: () => now, onChange: (s) => seen.push(s) });
  const last = () => seen.at(-1);
  board.take(line());
  assert.deepEqual([last().state, last().clock, last().share, last().winner], ["on", "1:00", 75, -1]);
  now = 400; board.tick();
  assert.equal(seen.length, 1, "nothing is drawn again until something changed");
  now = 52000; board.tick();
  assert.deepEqual([last().clock, last().last], ["0:08", true], "the last ten seconds");
  board.take(line({ left: 7000, sides: [{ name: "Pond Pal", score: 5 }, { name: "Rival Bun", score: 90000 }] }));
  assert.equal(last().share, 22, "a side never gets too small to read its number");
  now = 60000;
  board.take(line({ state: "done", left: 0, sides: [{ name: "Pond Pal", score: 5 }, { name: "Rival Bun", score: 90000 }] }));
  assert.deepEqual([last().state, last().winner], ["done", 1]);
  now = 69000; board.tick();
  assert.equal(last().state, "done");
  now = 70001; board.tick();
  assert.equal(last(), null, "gone after the seconds that were chosen");

  board.take(line({ id: "b2", left: 1000, sides: [{ name: "A", score: 7 }, { name: "B", score: 7 }] }));
  board.take(line({ id: "b2", state: "off" }));
  assert.equal(last(), null, "called off");
  board.take(line({ id: "b3", state: "done", sides: [{ name: "A", score: 7 }, { name: "B", score: 7 }] }));
  assert.equal(last().winner, 2, "a draw");
  board.take(line({ id: "b4", left: 1000 }));
  now += 17000; board.tick();
  assert.equal(last(), null, "the end never came (the LIVE stopped): it does not stay at 0:00");
});

test("the settings survive a trip through the link", () => {
  const s = BATTLE.sanitize({ showClock: false, winText: "Panalo si {name}!", winnerSeconds: 30, accent: "#123456" });
  assert.deepEqual(BATTLE.sanitize(BATTLE.fromParams(BATTLE.toParams(s))), s);
});
