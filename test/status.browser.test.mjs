// The Server status page in a real headless Chrome against the local server: the free relay's two numbers (free spots, daily LIVE rooms) are told apart in plain
// words, "can a new TikTok LIVE connect" is answered for each case (plenty, rooms low, rooms full with spots free, spots full), the headline names the
// thing that is tight, and the Frills Plus card only shows where Plus is sold. /api/status, the region probe and Twitch are pretended by the test.
// Skipped on a computer with no Chrome or Edge.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch, sleep, waitForServer } from "../scripts/lib/chrome.mjs";

const root = join(import.meta.dirname, "..");
if (!existsSync(join(root, "dist", "status", "index.html"))) throw new Error("dist/ has no status page. Run `npm run build` first (`npm test` does that for you).");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

const port = 5700 + Math.floor(Math.random() * 300);
const base = `http://localhost:${port}`;
let server;
let page;

before(async () => {
  if (skip) return;
  server = spawn(process.execPath, ["scripts/serve.mjs", String(port)], { cwd: root, stdio: "ignore" });
  await waitForServer(base);
  page = await launch();
});
after(async () => {
  await page?.close();
  server?.kill();
  await sleep(300);
});

const relay = ({ free = 43, max = 56, waiting = 0, rooms = { used: 86, cap: 100, remaining: 14, available: 14, exhausted: false, resetAt: null }, busy = false, guest = false } = {}) => ({
  host: "relay.valwidgets.live", label: "free", ok: true, level: "ok", status: 200, latencyMs: 116, version: "0.7.6", free, slots: { used: max - free, max, waiting }, uptimeS: 37000,
  signing: { busy, busyRecently: busy ? 1 : 0, guest }, ...(rooms ? { rooms } : {}),
});

let injected;
/** Opens the status page with these answers pretended: what /api/status says, whether Plus is sold in the visitor's region, and a Twitch that connects. */
async function openStatus({ free, eligible = true, width = 1280 }) {
  if (injected) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: injected });
  const answer = { ok: true, now: Date.now(), relays: [free] };
  ({ identifier: injected } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const realFetch = window.fetch.bind(window);
    window.fetch = (url, options) => {
      const u = String(url);
      if (u.startsWith("/api/status")) return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(answer))}, { status: 200, headers: { "content-type": "application/json" } }));
      if (u.startsWith("/api/cloud-overlays")) return Promise.resolve(new Response(JSON.stringify({ eligible: ${eligible} }), { status: 200, headers: { "content-type": "application/json" } }));
      return realFetch(url, options);
    };
    window.WebSocket = class { constructor() { setTimeout(() => this.listeners?.open?.forEach((f) => f()), 20); } addEventListener(type, fn) { (this.listeners ??= {})[type] = [...(this.listeners[type] ?? []), fn]; } close() {} send() {} };
    try { sessionStorage.clear(); } catch {}` }));
  await page.viewport(width, 900);
  await page.goto(`${base}/status/`, { settle: 300 });
  await page.waitFor(`document.getElementById("relay-verdict").dataset.level !== "checking"`);
  await page.waitFor(`document.getElementById("status-hero").dataset.state !== "checking"`);
}
const nudgeShown = async () => {
  await sleep(300); // (the region answer un-hides it a moment after the page loads)
  return page.evaluate(`(() => { const n = document.querySelector("#svc-relay .status-card__plus"); return Boolean(n) && !n.hidden && getComputedStyle(n).display !== "none"; })()`);
};
const helperNudgeShown = () =>
  page.evaluate(`(() => { const n = document.getElementById("relay-helper-nudge"); return Boolean(n) && getComputedStyle(n).display !== "none"; })()`);
const text = (id) => page.evaluate(`document.getElementById(${JSON.stringify(id)}).textContent.replace(/\\s+/g, " ").trim()`);
const level = (id) => page.evaluate(`document.getElementById(${JSON.stringify(id)}).dataset.level ?? ""`);

test("status: free spots plenty but every daily room used says plainly that the spots do not help a new LIVE", { skip }, async () => {
  await openStatus({ free: relay({ free: 43, rooms: { used: 100, cap: 100, remaining: 0, available: 0, exhausted: false, resetAt: null } }) });
  assert.equal(await level("relay-verdict"), "full");
  const verdict = await text("relay-verdict");
  assert.equal(await page.evaluate(`document.querySelectorAll(".status-board .status-card").length`), 3, "the website, the one TikTok relay and Twitch");
  assert.match(verdict, /^New TikTok LIVEs can’t connect right now/);
  assert.match(verdict, /All 100 daily rooms are in use, so the 43 free spots don’t help a new LIVE/);
  assert.match(verdict, /A LIVE that already connected today can still reconnect/);
  assert.match(await text("relay-spots"), /^43 of 56 free, but not usable by a new LIVE \(daily rooms full\)$/, "the spots box itself says so, since it is the number people read first");
  assert.equal(await level("relay-spots-box"), "low");
  assert.equal(await level("relay-rooms-box"), "full");
  assert.match(await text("relay-pill"), /Daily limit full/);
  assert.match(await text("status-headline"), /the free relay’s daily room limit is full/);
  assert.match(await text("status-sub"), /even though it still has free spots/);
  const labels = await page.evaluate(`[...document.querySelectorAll("#svc-relay .status-metric > span")].map((s) => s.textContent)`);
  assert.ok(labels.some((l) => /^Daily LIVE rooms/.test(l)) && labels.some((l) => /^Free spots — LIVEs connected right now/.test(l)), "each number says what it counts");
  assert.match(await text("explain-title"), /Free spots and daily LIVE rooms are two different limits/);
  assert.match(await page.evaluate(`document.querySelector("#svc-relay .status-card__fine").textContent`), /needs a free spot and a daily room/);
  assert.equal(await nudgeShown(), true, "in a region where Plus is sold, a full relay points to Frills Plus right on its card");
  assert.equal(await helperNudgeShown(), true, "a full relay surfaces the free PC Helper right on its card");
  assert.equal(await page.evaluate(`Boolean(document.querySelector('#relay-helper-nudge a[href="/guides/tiktok/#pc-helper"]'))`), true);
});

test("status: rooms used up on a relay that joins as a guest says most new LIVEs can still connect, and which cannot", { skip }, async () => {
  const rooms = { used: 100, cap: 100, remaining: 0, available: 0, exhausted: true, resetAt: null };
  await openStatus({ free: relay({ free: 43, rooms, guest: true }) });
  assert.equal(await level("relay-verdict"), "low");
  assert.match(await text("relay-verdict"), /^Most new TikTok LIVEs can connect.*All 100 daily rooms are in use, so a new LIVE now joins TikTok as a guest.*closed to guests: those wait/);
  assert.equal(await text("relay-spots"), "43 of 56 free");
  assert.equal(await text("relay-rooms"), "100 of 100 used · full (new LIVEs join as a guest)");
  assert.match(await text("status-headline"), /joining as guests/);
  assert.equal(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"), 0);
  await openStatus({ free: relay({ free: 0, waiting: 2, rooms, guest: true }) });
  assert.match(await text("relay-verdict"), /new LIVEs wait in line/, "a guest needs a spot too");
  assert.equal(await text("relay-pill"), "Full (Queue open)");
});

test("status: when only the rooms held for Frills Plus are left, it says the free ones are used up, not all of them", { skip }, async () => {
  await openStatus({ free: relay({ rooms: { used: 95, cap: 100, remaining: 5, available: 0, exhausted: false, resetAt: null } }) });
  assert.equal(await level("relay-verdict"), "full");
  assert.match(await text("relay-verdict"), /All the free daily rooms are in use/);
});

test("status: rooms running low names how many are left and warns that rooms and spots are separate", { skip }, async () => {
  await openStatus({ free: relay({ free: 43 }) });
  assert.equal(await level("relay-verdict"), "low");
  assert.match(await text("relay-verdict"), /^Only 14 daily rooms left/);
  assert.match(await text("relay-verdict"), /when the rooms run out, new LIVEs wait even if spots are free/);
  assert.equal(await text("relay-rooms"), "14 of 100 left (86 used in 24h)");
  assert.equal(await text("relay-spots"), "43 of 56 free", "spots are plain when rooms are not the problem");
  assert.match(await text("status-headline"), /daily rooms are running low/);
  assert.equal(await helperNudgeShown(), true, "low daily rooms also surface the free PC Helper button");
});

test("status: the rooms line says whose count it is when the relay says so, and says nothing extra for an older relay", { skip }, async () => {
  const rooms = (source) => ({ used: 43, cap: 100, remaining: 57, available: 57, exhausted: false, resetAt: null, ...(source ? { source } : {}) });
  await openStatus({ free: relay({ rooms: rooms("euler") }) });
  assert.equal(await text("relay-rooms"), "57 of 100 left (43 used, counted by the signing service)");
  await openStatus({ free: relay({ rooms: rooms("relay") }) });
  assert.equal(await text("relay-rooms"), "57 of 100 left (about 43 used in 24h, the relay’s own estimate)");
  await openStatus({ free: relay({ rooms: rooms("") }) });
  assert.equal(await text("relay-rooms"), "57 of 100 left (43 used in 24h)");
  const labels = await page.evaluate(`[...document.querySelectorAll("#svc-relay .status-metric > span")].map((s) => s.textContent)`);
  assert.ok(labels.every((l) => !/rolling/.test(l)), "the label does not claim a window the signing service has not documented");
});

test("status: every spot used (rooms left) says new LIVEs wait in line; plenty of both says they can connect", { skip }, async () => {
  await openStatus({ free: relay({ free: 0, waiting: 3, rooms: { used: 10, cap: 100, remaining: 90, available: 90, exhausted: false, resetAt: null } }) });
  assert.equal(await level("relay-verdict"), "low");
  assert.match(await text("relay-verdict"), /^The free relay is full: new LIVEs wait in line/);
  assert.match(await text("relay-verdict"), /3 waiting.*90 daily rooms left/);
  assert.match(await text("status-headline"), /no free spots/);

  await openStatus({ free: relay({ free: 40, rooms: { used: 10, cap: 100, remaining: 90, available: 90, exhausted: false, resetAt: null } }) });
  assert.equal(await level("relay-verdict"), "ok");
  assert.match(await text("relay-verdict"), /^New TikTok LIVEs can connect/);
  assert.match(await text("relay-verdict"), /40 free spots and 90 daily rooms left\. A new LIVE needs both\./);
  assert.equal(await text("status-headline"), "All systems operational");
  assert.match(await text("status-sub"), /^New TikTok LIVEs can connect\./);
  assert.equal(await nudgeShown(), false, "on a good day the Plus nudge stays out of the way, even where Plus is sold");
  assert.equal(await helperNudgeShown(), false, "on a good day the PC Helper callout stays tucked out of the way");

  await openStatus({ free: relay({ free: 43, rooms: { used: 100, cap: 100, remaining: 0, available: 0, exhausted: false, resetAt: null } }), eligible: false });
  assert.equal(await nudgeShown(), false, "and a full relay shows no Plus nudge in a region where Plus is not sold");
  assert.equal(await helperNudgeShown(), true, "a full relay STILL surfaces the free PC Helper in regions where Plus is not sold");
});

test("status: the Frills Plus card shows where Plus is sold and stays hidden where it is not", { skip }, async () => {
  const shown = () => page.evaluate(`(() => { const n = document.querySelector(".status-plus"); return Boolean(n) && !n.hidden && getComputedStyle(n).display !== "none"; })()`);
  await openStatus({ free: relay(), eligible: true });
  await page.waitFor(`!document.querySelector(".status-plus").hidden`);
  assert.equal(await shown(), true);
  assert.match(await text("status-plus-title"), /Frills Plus goes first/);
  assert.match(await page.evaluate(`document.querySelector(".status-plus").textContent`), /Daily rooms held for Plus/);
  assert.equal(await page.evaluate(`document.querySelector(".status-plus a[href='/plus/']") !== null`), true);

  await openStatus({ free: relay(), eligible: false });
  await sleep(400);
  assert.equal(await shown(), false, "a region where Plus is not sold never sees the card");
  assert.equal(await page.evaluate(`document.body.innerText.includes("Tired of waiting for a room")`), false, "not even as text");
});

test("status: nothing sideways at 320, 375 and 768 wide, in the busiest case", { skip }, async () => {
  for (const width of [320, 375, 768]) {
    await openStatus({ free: relay({ free: 43, rooms: { used: 100, cap: 100, remaining: 0, available: 0, exhausted: false, resetAt: null } }), width });
    await page.waitFor(`!document.querySelector(".status-plus").hidden`);
    const over = await page.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    assert.ok(over <= 0, `no sideways scroll at ${width}px (${over}px over)`);
    const clipped = await page.evaluate(`[...document.querySelectorAll(".status-board *")].filter((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1; }).map((n) => n.className || n.tagName).slice(0, 5)`);
    assert.deepEqual(clipped, [], `nothing in the board runs past the screen at ${width}px`);
  }
});
