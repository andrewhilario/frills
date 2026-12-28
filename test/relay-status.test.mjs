// What the relay says about itself: the readable status page, the numbers (free spots, line, signing busy, a capacity guess), who may see the
// device's own numbers, and the alarm when spots run low. A pretend TikTok and pretend notifier: no phone and no network.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { cleanOverlayTag, configureConnectorRoutes, createHelper, parseEulerConfig, parsePriorityUsers, probeTikTokLiveDirect, resolveRelaySlots, syncConnectorSignKey } from "../helper/server.mjs";
import { ALERT_AT, EULER_DEFAULT_CAP, EULER_DEFAULT_ROOM_CAP, EULER_ROOM_WINDOW_MS, Signing, capacity, deviceFacts, level, recommendedSlots, snapshot, statusPage } from "../helper/status.mjs";
import { trackRegulars } from "../helper/regulars.mjs";
import { SlotAlerts, discordNotifier, termuxNotifier } from "../helper/alerts.mjs";

// ── the pure parts ──────────────────────────────────────────────────────────────────────────────────────────────────

test("how full it is: plenty, low at the alarm number or fewer, and full", () => {
  assert.equal(ALERT_AT, 10);
  assert.equal(level({ used: 39, max: 50 }), "ok", "11 left");
  assert.equal(level({ used: 40, max: 50 }), "low", "10 left: the alarm number");
  assert.equal(level({ used: 49, max: 50 }), "low");
  assert.equal(level({ used: 50, max: 50 }), "full");
  assert.equal(level({ used: 60, max: 50 }), "full", "more than the spots still reads as full, never negative");
  assert.equal(level({ used: 2, max: 5 }, 1), "ok", "a different alarm number");
});

test("the capacity guess: a typical cost at first, measured once a couple of accounts are open, bounded, and never below one", () => {
  const first = capacity({ freeMem: 4e9, rss: 80e6, baseRss: 60e6, rooms: 0, cpuFraction: 0 });
  assert.deepEqual([first.measured, first.cpu, first.perRoomMB], [false, null, 6], "no accounts: a typical 6 MB each");
  assert.equal(first.estimate, Math.floor((4e9 * 0.5) / 6e6) > 500 ? 500 : Math.floor((4e9 * 0.5) / 6e6), "capped at 500");
  const measured = capacity({ freeMem: 1e9, rss: 100e6, baseRss: 60e6, rooms: 10, cpuFraction: 0.05 });
  assert.equal(measured.measured, true);
  assert.equal(measured.perRoomMB, 4, "40 MB for 10 accounts");
  assert.equal(measured.memory, Math.floor((1e9 * 0.5) / 4e6));
  assert.equal(measured.cpu, Math.floor(0.5 / (0.05 / 10)), "half a core, at 0.5% of a core per account");
  assert.equal(measured.estimate, Math.min(measured.memory, measured.cpu, 500), "the smaller of the two");
  assert.equal(capacity({ freeMem: 1e6, rss: 1, baseRss: 0, rooms: 0, cpuFraction: 0 }).estimate, 1, "never zero");
  assert.ok(capacity({ freeMem: 1e9, rss: 70e6, baseRss: 70e6, rooms: 5, cpuFraction: 0 }).perRoomMB >= 1.5, "an account is never free");
});

test("the signing service's busy times are counted over a window", () => {
  let t = 1000000;
  const signing = new Signing(() => t);
  assert.equal(signing.recent(), 0);
  signing.note(); signing.note();
  t += 3 * 60 * 1000;
  signing.note();
  assert.equal(signing.recent(10 * 60 * 1000), 3);
  assert.equal(signing.recent(2 * 60 * 1000), 1);
  t += 11 * 60 * 1000;
  assert.equal(signing.recent(), 0, "forgotten after ten minutes");
});

const snap = (over = {}) => snapshot({ stats: { used: 45, max: 50, waiting: 2 }, startedAt: 0, now: 3 * 3600 * 1000 + 12 * 60 * 1000, version: "0.5.0", features: ["chat", "status"], signing: new Signing(), estimate: { estimate: 120, measured: true, memory: 120, cpu: 200, perRoomMB: 4 }, ...over });

test("the numbers: free spots, the level, the line, uptime, and the device only when it is given", () => {
  const s = snap();
  assert.deepEqual([s.free, s.level, s.slots.waiting, s.uptimeS, s.alertAt], [5, "low", 2, 11520, 10]);
  assert.deepEqual(s.signing, {
    busyRecently: 0,
    busy: false,
    connectsHour: 0,
    connectsDay: 0,
    metrics: { liveConnects: 0, reconnects: 0, offlineSaved: 0, roomIdCacheHits: 0, budgetBlocked: 0, rateLimited: 0 },
  });
  assert.equal(s.capacity.estimate, 120);
  assert.equal("device" in s, false, "the public numbers never carry the device's details");
  assert.equal(snap({ device: deviceFacts(0.12) }).device.cores >= 1, true);
  const facts = deviceFacts(0.0123);
  assert.equal(facts.relayCpuPercent, 1.2);
  assert.ok(facts.memoryTotalMB > 0 && facts.relayMemoryMB > 0 && /^v\d+/.test(facts.node));
});

test("the page shows the free spots big, says what to do, escapes everything, and refreshes itself", () => {
  const html = statusPage(snap({ stats: { used: 3, max: 50, waiting: 0 } }));
  assert.match(html, /<title>Frills relay: 47 spots free<\/title>/);
  assert.match(html, /<span class="num" id="free">47<\/span>/);
  assert.match(html, /free spots of 50/);
  assert.match(html, /Warn me when <input type="number" id="at" min="0" max="500" value="10">/);
  assert.match(html, /setInterval\(tick,5000\)/, "it asks again every 5 seconds");
  assert.match(html, /headers:\{accept:"application\/json",/, "and asks for the numbers, not the page");
  assert.ok(!html.includes("</script><script"), "the data inside the page cannot close the script");
  const hostile = statusPage({ ...snap(), version: "<img src=x onerror=alert(1)>" });
  assert.ok(!hostile.includes("<img src=x"), "a hostile value is escaped");
  assert.match(statusPage(snap({ stats: { used: 50, max: 50, waiting: 4 } })), /<span class="num" id="free">0<\/span>/);
});

test("the numbers carry the pages block when it is given (pages open, the most one address may hold, how many were turned away and how long ago, how many came back), and the page shows it", () => {
  assert.equal("streams" in snap(), false, "a program run on a PC has no such numbers");
  const streams = { open: 7, limit: 60, turnedAway: 2, replaced: 1, lastTurnedAwayS: 30 };
  assert.deepEqual(snap({ streams }).streams, streams);
  const html = statusPage(snap({ streams }));
  assert.match(html, /pages open right now/);
  assert.match(html, /pages turned away/);
  assert.match(html, /"turnedAway":2/, "the numbers are in the page it starts with");
  assert.match(html, /if\(s\.streams\)/, "and the script that draws them only runs when they are there");
});

// ── the alarm ───────────────────────────────────────────────────────────────────────────────────────────────────────

function alarm(over = {}) {
  const state = { used: 20, max: 50, waiting: 0 };
  const sent = [];
  const logs = [];
  const signing = new Signing(over.clock);
  const alerts = new SlotAlerts({ stats: () => state, signing, alertAt: 10, notify: (title, content) => sent.push([title, content]), log: (l) => logs.push(l), ...over.options });
  return { alerts, state, sent, logs, signing };
}

test("the alarm speaks once when spots run down to the alarm number, not again while it stays low, and again only after it got better", () => {
  const { alerts, state, sent } = alarm();
  assert.deepEqual(alerts.check(), [], "plenty of room: silent");
  state.used = 39;
  assert.deepEqual(alerts.check(), [], "11 left is still fine");
  state.used = 40;
  assert.deepEqual(alerts.check(), ["Only 10 spots left."], "10 left: the alarm");
  state.used = 44;
  assert.deepEqual(alerts.check(), [], "lower still: it does not nag");
  assert.equal(sent.length, 1);
  state.used = 38;
  alerts.check();
  state.used = 40;
  assert.deepEqual(alerts.check(), [], "hovering around the line does not repeat it: 12 left is not 'better' enough");
  state.used = 30;
  alerts.check();
  state.used = 41;
  assert.deepEqual(alerts.check(), ["Only 9 spots left."], "after real room came back, it speaks again");
  assert.equal(sent[0][0], "Frills relay is getting full");
});

test("full and the line forming each get their own message, and 'one spot' reads right", () => {
  const { alerts, state, sent } = alarm();
  state.used = 49;
  assert.deepEqual(alerts.check(), ["Only 1 spot left."]);
  state.used = 50;
  state.waiting = 1;
  const again = alerts.check();
  assert.deepEqual(again, ["1 person is waiting in line. 0 spots left."], "already warned about being low: only the new thing is said");
  state.waiting = 3;
  assert.deepEqual(alerts.check(), [], "more people in line is not a new alarm");
  state.waiting = 0;
  state.used = 10;
  alerts.check();
  state.used = 50;
  state.waiting = 2;
  const full = alerts.check();
  assert.ok(full.includes("The relay is full: nobody else fits.") && full.includes("2 people are waiting in line. 0 spots left."));
  assert.equal(sent.at(-1)[0], "People are waiting on the Frills relay");
});

test("the free signing service saying 'busy' is an alarm of its own, and it quiets down after ten calm minutes", () => {
  let t = 1000000;
  const { alerts, signing, sent } = alarm({ clock: () => t });
  assert.deepEqual(alerts.check(), []);
  signing.note();
  assert.match(alerts.check()[0], /signing service is saying "busy"/);
  assert.deepEqual(alerts.check(), [], "once");
  t += 3 * 60 * 1000;
  assert.deepEqual(alerts.check(), [], "no longer busy, but not yet calm for ten minutes");
  t += 8 * 60 * 1000;
  alerts.check();
  signing.note();
  assert.equal(alerts.check().length, 1, "busy again after a calm spell: it speaks again");
  assert.equal(sent.length, 2);
});

test("the phone notification uses Termux:API, with no shell, and says once how to get it when it is not installed", () => {
  const calls = [];
  const logs = [];
  const run = (cmd, args, done) => { calls.push([cmd, args]); done(Object.assign(new Error("not found"), { code: "ENOENT" })); };
  const notify = termuxNotifier({ run, log: (l) => logs.push(l) });
  notify("Frills relay", "Only 10 spots left; rm -rf / $(x)");
  notify("Frills relay", "again");
  assert.equal(calls[0][0], "termux-notification");
  assert.ok(calls[0][1].includes("--title") && calls[0][1].includes("Only 10 spots left; rm -rf / $(x)"), "the words are one argument, never run as a command");
  assert.equal(logs.length, 1, "the hint is given once");
  assert.match(logs[0], /pkg install termux-api/);
  const throwing = termuxNotifier({ run: () => { throw new Error("no such command"); }, log: (l) => logs.push(l) });
  assert.doesNotThrow(() => throwing("a", "b"));
});

// ── the server ──────────────────────────────────────────────────────────────────────────────────────────────────────

class FakeConnection extends EventEmitter {
  async connect() {}
  disconnect() { this.emit("disconnected"); }
}
let helper;
let port;
after(async () => { await helper?.close(); });
const SITE_RELAY_ORIGIN = "https://site.example";
const start = async (relay = {}, over = {}) => {
  await helper?.close(); // one at a time: an earlier one left open would keep the test run from ending
  helper = createHelper({ factory: async () => new FakeConnection(), relay: { origins: [SITE_RELAY_ORIGIN], slots: 50, ...relay }, idleStopMs: 50, ...over });
  port = await helper.listen(0);
};
const ask = (path, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path, headers: { Host: "relay.example.test", ...headers } }, (res) => {
    let body = "";
    res.on("data", (c) => { body += c; });
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on("error", reject);
  req.end();
});

test("the relay's address gives a readable page to a browser and the numbers as JSON to a program", async () => {
  await start();
  const page = await ask("/health", { Accept: "text/html,application/xhtml+xml" });
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.body, /id="free">50</);
  assert.match(page.headers["content-security-policy"], /default-src 'none'/);
  assert.equal((await ask("/", { Accept: "text/html" })).status, 200, "the bare address works too");
  const json = JSON.parse((await ask("/health", { Accept: "application/json" })).body);
  assert.deepEqual([json.name, json.version, json.free, json.level, json.slots], ["frills-relay", "0.7.9", 50, "ok", { used: 0, max: 50, waiting: 0 }]);
  assert.ok(json.features.includes("status"));
  assert.ok(json.capacity.estimate >= 1 && json.capacity.estimate <= 500);
  assert.equal(JSON.parse((await ask("/health")).body).free, 50, "no Accept header at all: JSON, as before");
  assert.equal((await ask("/tiktok/ping")).status, 200);
});

test("only someone on the device itself sees its details, never anyone through the tunnel", async () => {
  await start();
  const local = JSON.parse((await ask("/health", { Accept: "application/json" })).body);
  assert.ok(local.device && local.device.cores >= 1, "on the device: cores and memory");
  const viaTunnel = JSON.parse((await ask("/health", { Accept: "application/json", "CF-Connecting-IP": "203.0.113.9" })).body);
  assert.equal("device" in viaTunnel, false, "through the tunnel: only the public numbers");
  const page = await ask("/health", { Accept: "text/html", "CF-Connecting-IP": "203.0.113.9" });
  assert.ok(!page.body.includes('"cores"'), "and not in the page either");
  const viaProxy = JSON.parse((await ask("/health", { Accept: "application/json", "X-Forwarded-For": "203.0.113.9" })).body);
  assert.equal("device" in viaProxy, false);
});

test("the alarm number is the owner's to set, and the server counts the signing service's 'busy'", async () => {
  await start({ alertAt: 25 });
  assert.equal(JSON.parse((await ask("/health", { Accept: "application/json" })).body).alertAt, 25);
  helper.signing.note();
  const json = JSON.parse((await ask("/health", { Accept: "application/json" })).body);
  assert.deepEqual(json.signing, {
    busyRecently: 1,
    busy: true,
    connectsHour: 0,
    connectsDay: 0,
    key: false,
    metrics: { liveConnects: 0, reconnects: 0, offlineSaved: 0, roomIdCacheHits: 0, budgetBlocked: 0, rateLimited: 0 },
  });
});

test("the status numbers say how many connections went through the signing service, and whether the relay has its own key", async () => {
  await start();
  helper.signing.use();
  helper.signing.use();
  const none = JSON.parse((await ask("/health", { Accept: "application/json" })).body);
  assert.deepEqual([none.signing.connectsHour, none.signing.connectsDay, none.signing.key], [2, 2, false], "started without a key");
  const keyed = createHelper({ factory: async () => new FakeConnection(), apiKey: "a-key", relay: { origins: ["https://site.example"], slots: 5 }, idleStopMs: 50 });
  const keyedPort = await keyed.listen(0);
  const res = await fetch(`http://127.0.0.1:${keyedPort}/health`, { headers: { Accept: "application/json", Host: "relay.example.test" } });
  assert.equal((await res.json()).signing.key, true, "started with a key");
  await keyed.close();
  // the time windows: a use from two hours ago is in the day's count, not the hour's
  let t = 10_000_000;
  const signing = new Signing(() => t);
  signing.use();
  t += 2 * 3600 * 1000;
  signing.use();
  assert.deepEqual([signing.usedIn(3600000), signing.usedIn(86400000)], [1, 2]);
});

// ── who is connected: names, for the owner's own screen only ───────────────────────────────────────────────────────────────────

/** Opens a page's event stream for an account, as an overlay would, and resolves once the relay has let it in. Returns the request, to end it. */
const listen = (user, query = "") => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path: `/tiktok/stream?user=${user}${query}`, headers: { Host: "relay.example.test", Origin: "https://site.example", Accept: "text/event-stream" } }, (res) => {
    res.once("data", () => resolve(req)); // the first thing sent is the status
  });
  req.on("error", reject);
  req.end();
});

test("the list of who is connected shows names, LIVE or not, overlays, and how long, only on the device itself", async () => {
  await start();
  const first = await listen("mochi_bun", "&overlay=jar&events=gift");
  const firstChat = await listen("mochi_bun", "&overlay=chat");
  const second = await listen("pond.cafe", "&overlay=alerts&events=follow,gift,share");
  try {
    const local = JSON.parse((await ask("/health", { Accept: "application/json" })).body);
    assert.deepEqual(local.roster.accounts.map((a) => a.user).sort(), ["mochi_bun", "pond.cafe"]);
    const one = local.roster.accounts.find((a) => a.user === "mochi_bun");
    assert.deepEqual(Object.keys(one).sort(), ["connectMs", "counts", "detail", "endedS", "followers", "forS", "lastError", "lastS", "leavesInS", "live", "overlays", "pages", "retryInS", "state", "user"]);
    assert.equal(one.pages, 2);
    assert.deepEqual(one.overlays, { chat: 1, jar: 1 });
    assert.deepEqual(local.overlays, { alerts: 1, chat: 1, jar: 1 }, "aggregate overlay counts across all active rooms");
    assert.ok(one.forS >= 0);
    assert.deepEqual(local.roster.waiting, []);
    assert.deepEqual(local.slots.used, 2);

    const viaTunnel = await ask("/health", { Accept: "application/json", "CF-Connecting-IP": "203.0.113.9" });
    const tunnelJson = JSON.parse(viaTunnel.body);
    assert.equal("roster" in tunnelJson, false, "through the tunnel: numbers only");
    assert.deepEqual(tunnelJson.overlays, { alerts: 1, chat: 1, jar: 1 }, "aggregate overlay counts are safe numbers without usernames");
    assert.ok(!viaTunnel.body.includes("mochi_bun") && !viaTunnel.body.includes("pond.cafe"), "no name anywhere");
    const viaProxy = await ask("/health", { Accept: "application/json", "X-Forwarded-For": "203.0.113.9" });
    assert.ok(!viaProxy.body.includes("mochi_bun"));
    const publicPage = await ask("/health", { Accept: "text/html", "CF-Connecting-IP": "203.0.113.9" });
    assert.ok(!publicPage.body.includes("mochi_bun"), "and not in the page for everyone else");
    const ownPage = await ask("/health", { Accept: "text/html" });
    assert.ok(ownPage.body.includes("mochi_bun"), "the page on the device has them in it");
    assert.match(ownPage.body, /Who is connected/);
    assert.match(ownPage.body, /<th>Overlays<\/th>/);
    assert.equal((await ask("/tiktok/ping")).body.includes("mochi_bun"), false, "the ping never lists anyone");
  } finally {
    first.destroy();
    firstChat.destroy();
    second.destroy();
  }
});

test("cleanOverlayTag accepts short slugs only and rejects hostile or oversized overlay params", async () => {
  assert.equal(cleanOverlayTag("jar"), "jar");
  assert.equal(cleanOverlayTag("  Matcha-Alerts-Editor "), "matcha-alerts-editor");
  for (const bad of ["", "<script>", "bad space", "a".repeat(25), "../etc", "jar?x=1", null, undefined]) {
    assert.equal(cleanOverlayTag(bad), "", String(bad));
  }
  await start();
  const badTag = await listen("mochi_bun", "&overlay=%3Cscript%3E&events=gift");
  const editorTag = await listen("mochi_bun", "&overlay=jar-editor&events=gift");
  try {
    const local = JSON.parse((await ask("/health", { Accept: "application/json" })).body);
    assert.deepEqual(local.roster.accounts[0].overlays, { gift: 1, "jar-editor": 1 }, "invalid overlay falls back to safe event kind");
    assert.deepEqual(local.overlays, { gift: 1, "jar-editor": 1 });
  } finally {
    badTag.destroy();
    editorTag.destroy();
  }
});

test("the status page draws the table: a link to each LIVE, overlays in use, a status for each, and who is in line", () => {
  const roster = { accounts: [{ user: "mochi_bun", state: "connected", live: true, pages: 2, overlays: { chat: 1, jar: 1 }, followers: 1234, forS: 400, counts: { chat: 5, gift: 1, follow: 2, share: 0 }, endedS: null, lastS: 3, leavesInS: null }], waiting: ["late.comer"] };
  const page = statusPage(snapshot({ stats: { used: 1, max: 50, waiting: 1 }, startedAt: 0, now: 1000, version: "0.5.1", features: [], signing: new Signing(), estimate: { estimate: 20, measured: false }, overlays: { chat: 1, jar: 1 }, roster }));
  assert.match(page, /id="who"/);
  assert.match(page, /id="ovbar"/);
  assert.match(page, /tiktok\.com\/@"\+encodeURIComponent\(user\)\+"\/live/, "each name links to their LIVE");
  assert.ok(page.includes('"user":"mochi_bun"'), "the first drawing already has the data");
  assert.ok(page.includes('"overlays":{"chat":1,"jar":1}'));
  assert.ok(page.includes("late.comer"));
  const without = statusPage(snapshot({ stats: { used: 1, max: 50, waiting: 0 }, startedAt: 0, now: 1000, version: "0.5.1", features: [], signing: new Signing(), estimate: { estimate: 20, measured: false } }));
  assert.ok(!without.includes("mochi_bun"));
});

// ── the owner's password: the names from anywhere, to nobody else ─────────────────────────────────────────────────────────────

import { OWNER, ownerGate } from "../helper/owner.mjs";

const KEY = "a-long-enough-relay-password";
const PUBLIC = { Accept: "application/json", "CF-Connecting-IP": "203.0.113.9" };
const asOwner = (key, over = {}) => ({ ...PUBLIC, Authorization: `Bearer ${key}`, ...over });

test("the gate: no password set means nothing opens; a short one is the same; the right one opens; wrong tries lock that address only", () => {
  let t = 1000;
  assert.equal(ownerGate(undefined).check("Bearer anything", "a"), "none");
  assert.equal(ownerGate("short").enabled, false, "a short password is not accepted as a password at all");
  assert.equal(ownerGate("short").check("Bearer short", "a"), "none");
  const gate = ownerGate(KEY, { now: () => t });
  assert.equal(gate.enabled, true);
  assert.equal(gate.check(undefined, "a"), "none", "nothing sent");
  assert.equal(gate.check("Basic abc", "a"), "none", "not a bearer password");
  assert.equal(gate.check(`Bearer ${KEY}`, "a"), "ok");
  assert.equal(gate.check(`Bearer ${KEY}x`, "a"), "wrong");
  assert.equal(gate.check(`Bearer ${KEY.slice(1)}`, "a"), "wrong");
  for (let i = 0; i < OWNER.maxWrong - 2; i++) assert.equal(gate.check("Bearer nope" + i, "a"), "wrong");
  assert.equal(gate.check(`Bearer ${KEY}`, "a"), "locked", "ten wrong tries: even the right password waits");
  assert.equal(gate.check(`Bearer ${KEY}`, "b"), "ok", "another address is not affected");
  t += OWNER.windowMs + 1;
  assert.equal(gate.check(`Bearer ${KEY}`, "a"), "ok", "after ten minutes it works again");
});

test("with the owner's password the names come through the public address; without it, never", async () => {
  await start({ ownerKey: KEY });
  const first = await listen("mochi_bun");
  try {
    const open = JSON.parse((await ask("/health", PUBLIC)).body);
    assert.equal("roster" in open, false, "the public address: numbers only");
    assert.equal(open.ownerLogin, true, "and it says a password exists, so the page can offer the box");
    const page = await ask("/health", { Accept: "text/html", "CF-Connecting-IP": "203.0.113.9" });
    assert.ok(!page.body.includes("mochi_bun"));
    assert.match(page.body, /id="own"/);

    const asked = await ask("/health", asOwner(KEY));
    assert.equal(asked.status, 200);
    const owner = JSON.parse(asked.body);
    assert.deepEqual(owner.roster.accounts.map((a) => a.user), ["mochi_bun"]);
    assert.ok(owner.device.cores >= 1);
    assert.equal("ownerLogin" in owner, false, "the owner is not asked again");
    assert.equal(asked.headers["cache-control"], "no-store");

    const wrong = await ask("/health", asOwner("not-the-password-at-all"));
    assert.equal(wrong.status, 401);
    assert.ok(!wrong.body.includes("mochi_bun"));
    assert.equal(JSON.parse(wrong.body).error, "wrong_key");
    assert.ok(!(await ask("/tiktok/ping", asOwner(KEY))).body.includes("mochi_bun"), "the password opens the status page only");
  } finally {
    first.destroy();
  }
});

test("too many wrong passwords lock that visitor out, even for the right one, and the device itself is never locked", async () => {
  await start({ ownerKey: KEY, trustProxy: true });
  for (let i = 0; i < OWNER.maxWrong; i++) assert.equal((await ask("/health", asOwner("guess-number-" + i))).status, 401);
  const locked = await ask("/health", asOwner(KEY));
  assert.equal(locked.status, 429);
  assert.equal(locked.headers["retry-after"], "600");
  assert.equal((await ask("/health", asOwner(KEY, { "CF-Connecting-IP": "198.51.100.7" }))).status, 200, "somebody else, from another address, is fine");
  assert.ok(JSON.parse((await ask("/health", { Accept: "application/json" })).body).device, "on the device: always");
});

test("without a password set, a password sent changes nothing, and the page offers no box", async () => {
  await start();
  const sent = await ask("/health", asOwner("whatever-it-is-123"));
  assert.equal(sent.status, 200);
  const json = JSON.parse(sent.body);
  assert.equal("roster" in json, false);
  assert.equal("ownerLogin" in json, false);
});

// ── Single-Account Euler Quota & Leak Shield (1,500/day + daily reserve + route guard) ─────────────────────────────

test("single-account Euler Signing enforces 1,500/day cap, optional reserve budget guard, and leak-shield metrics", () => {
  assert.equal(EULER_DEFAULT_CAP, 1500);
  let now = 1000;
  const paused = [];
  const s = new Signing(() => now, {
    keys: ["euler_primary", "euler_extra_ignored"],
    cap: 10,
    reserve: 2,
    onBudgetPause: (info) => paused.push(info),
  });
  assert.equal(s.currentKey(), "euler_primary", "uses only the single primary account key");
  assert.equal(s.canSign(), true);
  assert.equal(s.availableBudget(), 8, "10 cap - 2 reserved = 8 available");

  // Use 7 live connects + 1 reconnect -> hits reserve (2 left) and pauses proactively
  for (let i = 0; i < 7; i++) s.use({ reconnect: false });
  assert.equal(s.canSign(), true);
  s.use({ reconnect: true });
  assert.equal(s.canSign(), false, "pauses before eating into reserved daily budget");
  assert.equal(paused.length, 1);
  assert.equal(paused[0].reason, "day_budget");

  const summary = s.quotaSummary();
  assert.equal(summary.state, "reserved");
  assert.equal(summary.remaining, 2);
  assert.equal(summary.available, 0);
  assert.equal(summary.metrics.liveConnects, 7);
  assert.equal(summary.metrics.reconnects, 1);

  // Refilling clears the pause and restores budget
  assert.equal(s.refillKey(), true);
  assert.equal(s.canSign(), true);
  assert.equal(s.availableBudget(), 8);
});

test("parseEulerConfig enforces single-account mode, reads reserve/fallback options, and /owner/euler handles sync/refill only", async () => {
  const single = parseEulerConfig({ EULER_API_KEY: "primary_key", EULER_API_KEY_2: "ignored_2", EULER_KEY_CAP: "1500", EULER_DAILY_RESERVE: "200" });
  assert.equal(single.key, "primary_key");
  assert.deepEqual(single.keys, ["primary_key"]);
  assert.equal(single.ignoredExtraKeys, 1);
  assert.deepEqual([single.cap, single.reserve, single.allowEulerRoomIdFallback], [1500, 200, false]);

  const legacy = parseEulerConfig({ EULER_API_KEYS: "first_key, second_key", EULER_ALLOW_ROOM_ID_FALLBACK: "1" });
  assert.equal(legacy.key, "first_key");
  assert.equal(legacy.ignoredExtraKeys, 1);
  assert.equal(legacy.allowEulerRoomIdFallback, true);

  await start({ ownerKey: KEY, trustProxy: true }, { apiKey: "k1", eulerCap: 5, eulerReserve: 1 });
  const h = JSON.parse((await ask("/health", PUBLIC)).body);
  assert.equal(h.signing.quota.mode, "single");
  assert.equal(h.signing.quota.cap, 5);
  assert.equal(h.signing.quota.available, 4);
  assert.equal("key" in h.signing.quota, false, "raw secret key is never exposed");
  assert.equal(h.signing.pool.configuredCount, 1);

  // Unauthorized POST to /owner/euler is rejected
  const postEuler = (headers, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/owner/euler", method: "POST", headers: { "Content-Type": "application/json", ...headers } }, (res) => {
      let raw = "";
      res.on("data", (c) => { raw += c; });
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });

  const denied = await postEuler({ "CF-Connecting-IP": "203.0.113.9" }, { action: "refill" });
  assert.equal(denied.status, 401);

  // Removed multi-account rotate action is rejected
  const bad = await postEuler(asOwner(KEY), { action: "rotate" });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "bad_action");

  // Refill succeeds with owner key
  const refilled = await postEuler(asOwner(KEY), { action: "refill" });
  assert.equal(refilled.status, 200);
  assert.equal(refilled.body.quota.state, "active");
});

test("Signing.syncRemoteLimits queries single key /accounts/me/rate_limits, pauses at reserve, and auto-recovers after reset", async () => {
  const s = new Signing(() => 2000, { key: "key_one", cap: 1500, reserve: 100 });
  const calls = [];
  const summary = await s.syncRemoteLimits({
    fetchImpl: async (url, init) => {
      calls.push({ url, key: init?.headers?.["x-api-key"] });
      return new Response(JSON.stringify({
        code: 200,
        day: { max: 1500, remaining: 90, reset_at: "2026-11-27T00:00:00.000Z" },
        hour: { max: 300, remaining: 50, reset_at: "2026-11-26T13:00:00.000Z" },
      }), { status: 200 });
    },
  });
  assert.equal(calls.length, 2, "the request counters, then Euler's own count of distinct rooms");
  assert.ok(calls[0].url.endsWith("/accounts/me/rate_limits"));
  assert.ok(calls[1].url.endsWith("/accounts/me/rate_limits?type=ROOMS"));
  assert.equal(summary.state, "reserved", "90 remaining <= 100 reserve pauses free connects proactively");
  assert.equal(s.canSign(), false);
  assert.equal(summary.used, 1410);

  // Recovers automatically once Euler resets daily quota
  const recovered = await s.syncRemoteLimits({
    fetchImpl: async () => new Response(JSON.stringify({
      code: 200,
      day: { max: 1500, remaining: 1500, reset_at: "2026-11-28T00:00:00.000Z" },
      hour: { max: 300, remaining: 300, reset_at: null },
    }), { status: 200 }),
  });
  assert.equal(recovered.state, "active");
  assert.equal(recovered.used, 0);
  assert.equal(s.canSign(), true);
});

test("configureConnectorRoutes skips dead HTML scrape and paid Euler roomId fallback by default, and probeTikTokLiveDirect parses live/offline/403", async () => {
  const lib = {
    RoomIdRouteConfig: { skipFetchRoomInfoFromHtmlRoute: false, skipFetchRoomIdFromEulerRoute: false },
    IsLiveRouteConfig: { skipFetchRoomInfoFromHtmlRoute: false, skipFetchRoomIdFromEulerRoute: false },
    SignConfig: { apiKey: undefined, cachedInstance: undefined },
  };
  configureConnectorRoutes(lib);
  assert.equal(lib.RoomIdRouteConfig.skipFetchRoomInfoFromHtmlRoute, true);
  assert.equal(lib.IsLiveRouteConfig.skipFetchRoomInfoFromHtmlRoute, true);
  assert.equal(lib.IsLiveRouteConfig.skipFetchRoomIdFromEulerRoute, true);
  assert.equal(lib.RoomIdRouteConfig.skipFetchRoomIdFromEulerRoute, true, "paid-only Euler roomId fallback off by default");
  configureConnectorRoutes(lib, { allowEulerRoomIdFallback: true });
  assert.equal(lib.RoomIdRouteConfig.skipFetchRoomIdFromEulerRoute, false);
  assert.equal(lib.IsLiveRouteConfig.skipFetchRoomIdFromEulerRoute, true);

  const liveRes = await probeTikTokLiveDirect("mochi", {
    fetchImpl: async () => new Response(JSON.stringify({ data: { user: { roomId: "12345" }, liveRoom: { status: 2, liveRoomStats: { userCount: 44 } }, stats: { followerCount: 900 } } }), { status: 200 }),
  });
  assert.deepEqual(liveRes, { live: true, roomId: "12345", followers: 900, viewers: 44 });

  const offRes = await probeTikTokLiveDirect("mochi", {
    fetchImpl: async () => new Response(JSON.stringify({ data: { user: { roomId: "" }, liveRoom: { status: 4 } } }), { status: 200 }),
  });
  assert.equal(offRes.live, false);

  await assert.rejects(() => probeTikTokLiveDirect("mochi", { fetchImpl: async () => new Response("", { status: 403 }) }), (e) => e.status === 403);
  await assert.rejects(() => probeTikTokLiveDirect("typo_user", { fetchImpl: async () => new Response(JSON.stringify({ statusCode: 19881007, message: "user_not_found" }), { status: 200 }) }), (e) => e.name === "InvalidUniqueIdError");

  const fakeClient = { id: "first" };
  assert.equal(syncConnectorSignKey(lib, "key_one"), true);
  assert.equal(lib.SignConfig.apiKey, "key_one");
  lib.SignConfig.cachedInstance = fakeClient;
  assert.equal(syncConnectorSignKey(lib, "key_one"), false, "same key keeps cached Euler client");
  assert.equal(lib.SignConfig.cachedInstance, fakeClient);
  assert.equal(syncConnectorSignKey(lib, "key_new"), true, "updating key invalidates cached Euler client");
  assert.equal(lib.SignConfig.apiKey, "key_new");
  assert.equal(lib.SignConfig.cachedInstance, undefined);
  lib.SignConfig.cachedInstance = { id: "second" };
  assert.equal(syncConnectorSignKey(lib, ""), true, "clearing key resets SignConfig cleanly");
  assert.equal(lib.SignConfig.apiKey, undefined);
  assert.equal(lib.SignConfig.cachedInstance, undefined);
});

test("recommendedSlots, capacity Euler/IP sizing, resolveRelaySlots, parsePriorityUsers, and Discord/80% quota alerts", () => {
  // Euler Free (1,500/day) + 1 IP (3.5s gap) -> Euler cap (56) wins over IP (60)
  const freeRec = recommendedSlots({ eulerCap: 1500, directGapMs: 3500, allowEulerRoomIdFallback: false });
  assert.deepEqual(freeRec, { euler: 56, ipLookup: 60, recommended: 56 });

  // Euler Business (10,000/day) with roomId fallback -> IP cap lifted, scales to 375
  const bizRec = recommendedSlots({ eulerCap: 10000, directGapMs: 3500, allowEulerRoomIdFallback: true });
  assert.deepEqual(bizRec, { euler: 375, ipLookup: null, recommended: 375 });

  // capacity() incorporates Euler & IP constraints and identifies the active limiter
  const cap = capacity({ freeMem: 4e9, rss: 80e6, baseRss: 60e6, rooms: 10, cpuFraction: 0.02, eulerCap: 1500, directGapMs: 3500 });
  assert.equal(cap.estimate, 56);
  assert.equal(cap.limiter, "euler");
  assert.ok(cap.hardware > 100);

  // resolveRelaySlots handles "auto", explicit numbers, and fallback
  assert.deepEqual(resolveRelaySlots({ raw: "auto", eulerCap: 1500, directGapMs: 3500 }), { auto: true, slots: 56 });
  assert.deepEqual(resolveRelaySlots({ raw: "70", eulerCap: 1500 }), { auto: false, slots: 70 });
  assert.deepEqual(resolveRelaySlots({ raw: "", fallback: 30 }), { auto: false, slots: 30 });

  // parsePriorityUsers cleans handles and deduplicates
  assert.deepEqual(parsePriorityUsers("@Owner.Live, friend_1, owner.live, bad name"), ["owner.live", "friend_1"]);

  // Priority users can still sign using the reserved daily buffer after regular traffic pauses
  const s = new Signing(() => 1000, { key: "k1", cap: 10, reserve: 2 });
  for (let i = 0; i < 8; i++) s.use();
  assert.equal(s.canSign(), false, "regular traffic pauses at reserve");
  assert.equal(s.canSign({ priority: true }), true, "priority owner stream can use reserved buffer");
  assert.equal(s.safeSignPerMinute(), 45, "75% of Euler Free 60/min limit");

  // SlotAlerts fires once at >= 80% daily Euler quota and resets once <= 70%
  const alertsSent = [];
  const alerts = new SlotAlerts({
    stats: () => ({ used: 1, max: 56, waiting: 0 }),
    signing: s,
    alertAt: 10,
    notify: (title, content) => alertsSent.push([title, content]),
  });
  const firstAlert = alerts.check();
  assert.ok(firstAlert.some((m) => /daily signing requests left/.test(m)), "warns when >= 80% daily quota used");
  assert.deepEqual(alerts.check(), [], "fires once without nagging");
  s.refillKey();
  assert.deepEqual(alerts.check(), [], "resets cleanly after refill");

  // discordNotifier posts formatted message without throwing
  const posted = [];
  const hook = discordNotifier({
    webhookUrl: "https://discord.example/api/webhooks/123/abc",
    fetchImpl: async (url, init) => { posted.push({ url, body: JSON.parse(init.body) }); return new Response(null, { status: 204 }); },
  });
  hook("Relay full", "0 spots left");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.content, "**Relay full** — 0 spots left");
  assert.equal(discordNotifier({ webhookUrl: "" }), null);
});

test("distinct LIVE rooms/24h guard: seen rooms bypass cap, VIP reserve keeps API key, 429 room pause survives syncRemoteLimits, and 80% room alert fires", async () => {
  assert.equal(EULER_DEFAULT_ROOM_CAP, 100);
  let now = 1_700_000_000_000;
  const pauses = [];
  const s = new Signing(() => now, {
    key: "euler_primary",
    cap: 1500,
    reserve: 100,
    roomCap: 5,
    roomReserve: 1,
    editorRoomCutoff: 2,
    onBudgetPause: (info) => pauses.push(info),
  });

  // 3 distinct rooms used -> 2 remaining: normal OBS still allowed, editor-only blocked by editorRoomCutoff=2
  s.use({ roomId: "100001" });
  s.use({ roomId: "100002" });
  s.use({ roomId: "100003" });
  assert.equal(s.distinctRoomsUsed(), 3);
  assert.equal(s.blockReason({ roomId: "100004", editorOnly: false }), "", "OBS overlay allowed at 3/5");
  assert.equal(s.blockReason({ roomId: "100004", editorOnly: true }), "editor_room_guard", "editor-only held back in last 2 rooms");
  assert.equal(s.blockReason({ roomId: "100001", editorOnly: true }), "", "already-seen roomId bypasses editor cutoff");

  // 4th distinct room hits roomReserve=1 (80% used -> SlotAlerts room warning fires!)
  s.use({ roomId: "100004" });
  assert.equal(s.quotaSummary().state, "rooms_reserved");
  assert.equal(s.blockReason({ roomId: "100005" }), "room_reserve", "new free room paused at reserve");
  assert.equal(s.blockReason({ roomId: "100002" }), "", "already-seen roomId reconnects freely even when reserved");
  assert.equal(s.blockReason({ roomId: "100005", priority: true }), "", "priority VIP can open new room using reserve");
  assert.equal(s.currentKey(), "euler_primary", "API key is NEVER stripped when paused/reserved");

  const roomAlerts = [];
  const alerts = new SlotAlerts({
    stats: () => ({ used: 4, max: 50, waiting: 0 }),
    signing: s,
    alertAt: 10,
    notify: (title, content) => roomAlerts.push([title, content]),
  });
  const fired = alerts.check();
  assert.ok(fired.some((m) => /distinct LIVE rooms used in 24h/.test(m)), "80% distinct rooms alert fires once");
  assert.deepEqual(alerts.check(), [], "no duplicate nagging");

  // 5th distinct room hits 5/5 cap; seen rooms STILL reconnect while new room #6 is blocked
  s.use({ roomId: "100005", reconnect: false });
  assert.equal(s.quotaSummary().state, "rooms_exhausted");
  assert.equal(s.blockReason({ roomId: "100006", priority: true }), "room_limit");
  assert.equal(s.blockReason({ roomId: "100005", priority: false }), "", "seen room #5 still reconnects at 5/5");

  // Rolling 24h expiry frees oldest room automatically
  now += EULER_ROOM_WINDOW_MS + 1000;
  assert.equal(s.distinctRoomsUsed(), 0, "rolling 24h window prunes expired rooms");
  assert.equal(s.blockReason({ roomId: "100006" }), "");

  // Euler 429 distinct-room error (inferred from healthy remote request counters OR explicit message) sets room pause without freezing seen rooms
  s.use({ roomId: "200001" });
  await s.syncRemoteLimits({
    fetchImpl: async () => new Response(JSON.stringify({
      code: 200,
      day: { max: 1500, remaining: 1495, reset_at: new Date(now + 12 * 3600_000).toISOString() },
      hour: { max: 500, remaining: 495, reset_at: new Date(now + 3600_000).toISOString() },
      minute: { max: 60, remaining: 60, reset_at: null },
    }), { status: 200 }),
  });
  const hit = s.limitHit({
    roomId: "200999",
    error: Object.assign(new Error("Rate Limited: Distinct LIVE rooms per day exceeded"), { retryAfter: 900_000 }),
  });
  assert.equal(hit.action, "room_paused");
  assert.equal(s.blockReason({ roomId: "200999" }), "room_limit", "unseen room paused by Euler 429");
  assert.equal(s.blockReason({ roomId: "200001" }), "", "already-seen room still allowed during distinct-room 429 pause");

  // Subsequent 5-minute syncRemoteLimits() with 1,495/1,500 day remaining must NOT clear the distinct-room pause!
  const afterSync = await s.syncRemoteLimits({
    fetchImpl: async () => new Response(JSON.stringify({
      code: 200,
      day: { max: 1500, remaining: 1495, reset_at: new Date(now + 12 * 3600_000).toISOString() },
      hour: { max: 500, remaining: 495, reset_at: null },
    }), { status: 200 }),
  });
  assert.equal(afterSync.state, "rooms_exhausted", "syncRemoteLimits preserves distinct-room 429 pause");
  assert.equal(s.blockReason({ roomId: "200999" }), "room_limit");

  // Disk persistence export/import round-trip for 24h seenRooms
  const exported = s.exportSeenRooms(now);
  assert.ok(exported["200001"] > 0);
  const restored = new Signing(() => now + 1000, { key: "euler_primary", roomCap: 100 });
  assert.equal(restored.importSeenRooms({ ...exported, "999999": now - EULER_ROOM_WINDOW_MS - 5000 }, now + 1000), 1);
  assert.equal(restored.hasSeenRoom("200001"), true);
  assert.equal(restored.hasSeenRoom("999999"), false, "expired room dropped on import");

  // parseEulerConfig parses room cap, reserve, editor cutoff, default full editor block on capped tiers, and unlimited mode
  const cfg = parseEulerConfig({ EULER_API_KEY: "k", EULER_ROOM_CAP: "100", EULER_ROOM_RESERVE: "15", EULER_EDITOR_ROOM_CUTOFF: "12" });
  assert.deepEqual([cfg.roomCap, cfg.roomReserve, cfg.editorRoomCutoff], [100, 15, 12]);
  const def = parseEulerConfig({ EULER_API_KEY: "k", EULER_ROOM_CAP: "100" });
  assert.equal(def.editorRoomCutoff, 100, "capped tiers block unseen editor previews by default");
  const off = parseEulerConfig({ EULER_API_KEY: "k", EULER_ROOM_CAP: "100", EULER_EDITOR_ROOM_CUTOFF: "0" });
  assert.equal(off.editorRoomCutoff, 0, "explicit 0 opts out of editor cutoff");
  const unl = parseEulerConfig({ EULER_API_KEY: "k", EULER_ROOM_CAP: "unlimited" });
  assert.deepEqual([unl.roomCap, unl.roomReserve, unl.editorRoomCutoff], [0, 0, 0]);

  // /tiktok/ping exposes safe aggregate room counts (zero keys or private data) when keyed with a room cap
  await start({}, { apiKey: "euler_secret_ping_key", eulerRoomCap: 100, eulerEditorRoomCutoff: 100 });
  helper.signing.use({ roomId: "880001" });
  const ping = JSON.parse((await ask("/tiktok/ping")).body);
  assert.equal(ping.ok, true);
  assert.equal(ping.rooms.used, 1);
  assert.equal(ping.rooms.cap, 100);
  assert.equal(ping.rooms.remaining, 99);
  assert.equal(ping.rooms.available, 99);
  assert.equal(ping.rooms.exhausted, false);
  assert.equal(ping.rooms.editorBlocked, true);
  assert.ok(!JSON.stringify(ping).includes("euler_secret_ping_key"));
});

test("the distinct-rooms count is Euler's own when Euler gives it, and the relay's own list only when it does not", async () => {
  const t = 1_700_000_000_000;
  const s = new Signing(() => t, { key: "euler_primary", cap: 1500, reserve: 0, roomCap: 100 });
  for (let i = 0; i < 86; i++) s.use({ roomId: String(100000 + i) }); // what this relay signed in a day: 86 rooms
  assert.deepEqual([s.distinctRoomsUsed(), s.quotaSummary().rooms.source], [86, "relay"], "no answer from Euler yet: the relay's own list is all there is");

  const asked = [];
  const eulerSays = (rooms) => async (url) => {
    asked.push(String(url));
    const body = String(url).includes("type=ROOMS")
      ? rooms
      : { code: 200, day: { max: 1500, remaining: 1364, reset_at: "2026-12-02T20:38:37.204Z" }, hour: { max: 500, remaining: 493, reset_at: null }, minute: { max: 60, remaining: 60, reset_at: null } };
    return new Response(JSON.stringify(body), { status: 200 });
  };

  // Euler's own dashboard said 43 of 100 while the relay's list said 86 (2 Dec 2026): Euler's number is the one shown and used
  let summary = await s.syncRemoteLimits({ fetchImpl: eulerSays({ code: 200, day: { max: 100, remaining: 57, reset_at: "2026-12-02T20:38:37.204Z" } }) });
  assert.ok(asked.some((u) => u.endsWith("/accounts/me/rate_limits?type=ROOMS")), "it asks Euler for the rooms count");
  assert.deepEqual([summary.rooms.source, summary.rooms.used, summary.rooms.cap, summary.rooms.remaining, summary.rooms.available], ["euler", 43, 100, 57, 57]);
  assert.equal(s.blockReason({ roomId: "999999" }), "", "a new room is allowed: Euler still has 57, whatever the relay counted");

  // a new room the relay signs is taken off Euler's count straight away, before the next ask
  s.use({ roomId: "555555" });
  assert.deepEqual([s.distinctRoomsUsed(), s.quotaSummary().rooms.remaining], [44, 56]);
  s.use({ roomId: "555555" });
  assert.equal(s.distinctRoomsUsed(), 44, "the same room again is not a new room");

  // Euler says none are left: new rooms wait, rooms already seen still reconnect
  summary = await s.syncRemoteLimits({ fetchImpl: eulerSays({ code: 200, day: { max: 100, remaining: 0, reset_at: "2026-12-02T20:38:37.204Z" } }) });
  assert.deepEqual([summary.rooms.used, summary.rooms.available, summary.state], [100, 0, "rooms_exhausted"]);
  assert.equal(s.blockReason({ roomId: "777777" }), "room_limit");
  assert.equal(s.blockReason({ roomId: "100001" }), "", "a room this relay already has is let through");

  // Euler gives its count again and some are free: the stop is lifted
  summary = await s.syncRemoteLimits({ fetchImpl: eulerSays({ code: 200, day: { max: 100, remaining: 80, reset_at: null } }) });
  assert.deepEqual([summary.rooms.used, summary.rooms.source, s.blockReason({ roomId: "777777" })], [20, "euler", ""]);
});

test("a rooms answer that cannot be trusted is ignored and says why, and nothing is asked about rooms when they are not capped", async () => {
  const main = { code: 200, day: { max: 1500, remaining: 1500, reset_at: null }, hour: { max: 500, remaining: 500, reset_at: null } };
  const reply = (roomsAnswer) => async (url) => {
    if (!String(url).includes("type=ROOMS")) return new Response(JSON.stringify(main), { status: 200 });
    if (roomsAnswer === "throw") throw new Error("offline");
    return roomsAnswer instanceof Response ? roomsAnswer.clone() : new Response(JSON.stringify(roomsAnswer), { status: 200 });
  };
  const cases = [
    ["an error from Euler", new Response("{}", { status: 500 }), /Euler answered 500/],
    ["no room count in the answer", { code: 200 }, /no room count/],
    ["a counter of another size (ROOMS might mean something else)", { code: 200, day: { max: 1500, remaining: 1400, reset_at: null } }, /ignored: its size is 1500, not 100/],
    ["Euler not reachable", "throw", /could not be reached/],
  ];
  for (const [what, answer, note] of cases) {
    const s = new Signing(() => 1000, { key: "k", cap: 1500, roomCap: 100 });
    s.use({ roomId: "300001" });
    s.use({ roomId: "300002" });
    const summary = await s.syncRemoteLimits({ fetchImpl: reply(answer) });
    assert.deepEqual([summary.rooms.source, summary.rooms.used], ["relay", 2], what + ": the relay's own list stays in use");
    assert.match(summary.remote.roomsNote, note, what);
    assert.equal(summary.remote.ok, true, what + ": the request counters are still read");
  }

  let asked = 0;
  const unlimited = new Signing(() => 1000, { key: "k", cap: 1500, roomCap: 0 });
  await unlimited.syncRemoteLimits({ fetchImpl: async () => { asked += 1; return new Response(JSON.stringify(main), { status: 200 }); } });
  assert.equal(asked, 1, "unlimited rooms: Euler is not asked about them");
  assert.equal("rooms" in unlimited.quotaSummary().remote, false);
});

// ── the regulars: the streamers who use Frills the most, and the rooms held for them ─────────────────────────────────────────

test("five LIVEs in a row with five overlays makes a regular; a short LIVE, a restream and a LIVE that is still starting are counted as they should", () => {
  const dir = mkdtempSync(join(os.tmpdir(), "frills-regulars-"));
  const path = join(dir, "regulars.json");
  try {
    let at = Date.parse("2026-12-01T12:00:00Z");
    const day = 86400000;
    let book = trackRegulars(path, { now: () => at });
    const row = (user) => book.list().find((r) => r.user === user);
    for (let i = 0; i < 5; i++) {
      book.see("mochi", 2); // its overlays open one by one
      if (i === 4) assert.equal(row("mochi").inRow, 4, "a LIVE that is still filling up does not break the run");
      book.see("mochi", 6);
      at += 3600000;
      book.see("mochi", 5); // a restream an hour later is the same LIVE
      book.see("few", 2);
      at += day;
    }
    assert.deepEqual({ ...row("mochi"), lastAt: 0 }, { user: "mochi", lives: 5, inRow: 5, overlays: 6, lastAt: 0, vip: true });
    assert.equal(row("few").vip, false, "often, but with too few overlays");
    book.save();
    book = trackRegulars(path, { now: () => at });
    assert.equal(row("mochi").vip, true, "a restart keeps the list");
    book.see("mochi", 1);
    at += day;
    assert.equal(row("mochi").vip, false, "a LIVE with one overlay ends the run");
    at += 31 * day;
    assert.deepEqual(book.list(), [], "gone after 30 days");
    for (let u = 0; u < 12; u++) for (let i = 0; i < 5; i++) { book.see("user" + u, 5); at += i === 4 ? -4 * day : day; }
    assert.equal(book.list().filter((r) => r.vip).length, 10, "never more than ten");
    writeFileSync(path, "{broken");
    assert.deepEqual(trackRegulars(path).list(), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("with 10 regulars, ordinary LIVEs stop 10 rooms earlier; a regular may use those, but not the ones held for Frills Plus", () => {
  const signing = new Signing(Date.now, { key: "k", roomCap: 100, roomReserve: 5 });
  signing.regularHold = 10;
  const used = (n) => { while (signing.distinctRoomsUsed() < n) signing.use({ roomId: "r" + signing.distinctRoomsUsed() }); };
  used(84);
  assert.equal(signing.blockReason({ roomId: "new" }), "");
  used(85);
  assert.equal(signing.blockReason({ roomId: "new" }), "room_reserve");
  assert.equal(signing.blockReason({ roomId: "new", regular: true }), "");
  assert.equal(signing.quotaSummary().rooms.reserve, 15);
  used(95);
  assert.equal(signing.blockReason({ roomId: "new", regular: true }), "room_reserve");
  assert.equal(signing.blockReason({ roomId: "new", priority: true }), "");
});

test("the relay counts overlays on real LIVEs, lets a regular in when it is full, and shows the names to its owner only", async () => {
  const dir = mkdtempSync(join(os.tmpdir(), "frills-regulars-"));
  const path = join(dir, "regulars.json");
  const ago = (days) => ({ at: Date.now() - days * 86400000, overlays: 5 });
  writeFileSync(path, JSON.stringify({ regular: [5, 4, 3, 2, 1].map(ago) }));
  const live = async (user) => {
    const c = new EventEmitter();
    c.roomId = "7" + user.length;
    c.checkLiveDirect = async () => ({ live: true, roomId: c.roomId, followers: 1, viewers: 1 });
    c.connect = async () => {};
    c.disconnect = () => { c.emit("disconnected"); };
    return c;
  };
  const helper = createHelper({ relay: { origins: ["https://site.example"], slots: 1, regularsPath: path, regularsEveryMs: 20 }, apiKey: "k", factory: live, directGapMs: 0 });
  const at = await helper.listen(0);
  const get = (headers) => new Promise((resolve) => http.get({ port: at, path: "/health", headers: { Host: "relay.example.test", Accept: "application/json", ...headers } }, (res) => { let b = ""; res.on("data", (d) => { b += d; }).on("end", () => resolve(b)); }));
  const open = (user, overlay) => http.get({ port: at, path: `/tiktok/stream?user=${user}&overlay=${overlay}`, headers: { Host: "relay.example.test", Origin: "https://site.example" } }).on("error", () => {});
  try {
    const pages = [...["jar", "goal", "goal", "goal-editor", "alerts"].map((o) => open("newcomer", o))];
    await new Promise((r) => setTimeout(r, 250));
    pages.push(open("regular", "chat"));
    await new Promise((r) => setTimeout(r, 250));
    const seen = JSON.parse(await get({}));
    const newcomer = seen.regulars.find((r) => r.user === "newcomer");
    assert.equal(newcomer.overlays, 3, "different overlays, editors not counted");
    assert.equal(seen.regulars[0].user, "regular");
    assert.equal(seen.regulars[0].vip, true);
    assert.deepEqual(seen.roster.accounts.map((a) => a.user).sort(), ["newcomer", "regular"], "the relay has one spot and it was taken: a regular gets in anyway");
    assert.equal(seen.signing.quota.rooms.reserve, 1);
    const outside = await get({ "CF-Connecting-IP": "203.0.113.9" });
    assert.ok(!/newcomer|"regulars"/.test(outside), "no names for anyone else");
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, "utf8")).newcomer[0]).sort(), ["at", "overlays"], "nothing else is written down");
    for (const p of pages) p.destroy();
  } finally {
    await helper.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
