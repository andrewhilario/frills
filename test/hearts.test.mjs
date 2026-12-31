// Floating hearts: how many hearts some taps make, what the editor offers, and the overlay itself in a real headless Chrome (a like from a pretend TikTok, through a real local relay,
// becomes a picture and hearts that rise on the chosen side and go away). The browser part is skipped on a computer with no Chrome or Edge.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch, sleep } from "../scripts/lib/chrome.mjs";
import { createHelper } from "../helper/server.mjs";
import { HEARTS, heartLimit, heartsFor } from "../src/js/hearts.js";

test("one tap is one heart, more taps make more hearts, and a storm stays small", () => {
  assert.deepEqual([1, 4, 15, 100000].map((taps) => heartsFor(taps, "normal")), [1, 2, 4, 5]);
  for (const amount of ["few", "normal", "many"]) {
    assert.ok(heartsFor(1, amount) >= 1, amount);
    assert.ok(heartsFor(100000, amount) < heartLimit(amount), "one person never fills the screen");
  }
});

test("the editor offers only what changes a heart, and a link carries it", () => {
  assert.deepEqual(HEARTS.controls.filter((c) => !c.hidden).map((c) => c.key), ["accent", "pop", "size", "align", "showPictures", "amount", "rainbow", "rise"]);
  const link = new URL(HEARTS.url("https://x.example/overlay/hearts/", { channel: "pond_cafe", settings: { ...HEARTS.defaults, amount: "many", align: "left", showPictures: false } }));
  assert.deepEqual(HEARTS.sanitize(HEARTS.fromParams(link.searchParams)), { ...HEARTS.defaults, amount: "many", align: "left", showPictures: false });
  assert.equal(HEARTS.sanitize({ amount: "a million", rise: 9000 }).amount, "normal");
  assert.equal(HEARTS.sanitize({ rise: 9000 }).rise, 100);
});

const dist = join(import.meta.dirname, "..", "dist");
let skip = !existsSync(join(dist, "hearts", "index.html")) && "Run `npm run build` first";
if (!skip) try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }
class FakeConnection extends EventEmitter { async connect() { await sleep(5); } disconnect() { this.emit("disconnected"); } }
let page, helper, base, conn;
before(async () => {
  if (skip) return;
  helper = createHelper({ distDir: dist, factory: async () => (conn = new FakeConnection()), idleStopMs: 200, offlineWaitMs: 5000 });
  base = `http://127.0.0.1:${await helper.listen(0)}`;
  page = await launch();
  await page.viewport(1080, 1920);
});
after(async () => { await page?.close(); await helper?.close(); });
const hearts = () => page.evaluate(`[...document.querySelectorAll(".heart")].map((h) => { const b = h.getBoundingClientRect(); return { who: h.querySelector(".throne__av")?.textContent ?? "", x: b.left + b.width / 2, y: b.top }; })`);

test("overlay: a like becomes the viewer's picture and hearts on the chosen side, they rise, and they go away", { skip }, async () => {
  await page.goto(`${base}/overlay/hearts/?channel=pond_cafe&align=left`, { settle: 500 });
  await page.waitFor(`document.querySelector(".hearts")`);
  for (let i = 0; i < 100 && !conn; i += 1) await sleep(30);
  await sleep(200);
  assert.equal((await hearts()).length, 0, "nobody tapped yet");
  const like = (id, count) => conn.emit("like", { common: { msgId: id }, user: { id: "7", displayId: "mochi", nickname: "Mochi" }, likeCount: count, totalLikeCount: 100 });
  like("l1", 9);
  await page.waitFor(`document.querySelectorAll(".heart").length === 3`);
  const first = await hearts();
  assert.deepEqual(first.map((h) => h.who).filter(Boolean), ["M"], "one picture (no photo here, so the first letter), the rest hearts");
  assert.ok(first.every((h) => h.x < 1080 / 2), "all on the left");
  await sleep(1600);
  const later = await hearts();
  assert.ok(later.every((h, i) => h.y < first[i].y - 100), "they rise");
  like("l2", 1);
  await page.waitFor(`document.querySelectorAll(".heart").length === 4`);
  assert.equal((await hearts()).filter((h) => h.who).length, 1, "the same person's picture does not come with every tap");
  await page.waitFor(`document.querySelectorAll(".heart").length === 0`, { timeout: 9000 });
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("overlay: a very busy LIVE stays under the limit", { skip }, async () => {
  await page.goto(`${base}/overlay/hearts/?channel=pond_cafe&amount=few`, { settle: 700 });
  for (let i = 0; i < 60; i += 1) conn.emit("like", { common: { msgId: `b${i}` }, user: { id: `u${i}`, displayId: `u${i}`, nickname: `Viewer ${i}` }, likeCount: 50, totalLikeCount: 5000 });
  await page.waitFor(`document.querySelectorAll(".heart").length > 0`);
  await sleep(300);
  assert.equal((await hearts()).length, heartLimit("few"));
});

test("editor: the test buttons make hearts, and the link has the choices", { skip }, async () => {
  await page.viewport(1280, 900);
  await page.goto(`${base}/hearts/`, { settle: 700 });
  await page.evaluate(`document.querySelector('[data-test="clear"]').click()`);
  assert.equal((await hearts()).length, 0);
  await page.evaluate(`document.querySelector('[data-test="like"]').click()`);
  assert.ok((await hearts()).length > 0);
  await page.evaluate(`(() => { const i = document.getElementById("source-channel"); i.value = "pond_cafe"; i.dispatchEvent(new Event("input", { bubbles: true })); [...document.querySelectorAll("#opt-controls .chip")].find((b) => b.textContent.trim() === "Many").click(); })()`);
  const link = new URL(await page.evaluate(`document.getElementById("link").value`));
  assert.deepEqual([link.pathname, link.searchParams.get("channel"), link.searchParams.get("amount")], ["/overlay/hearts/", "pond_cafe", "many"]);
  assert.deepEqual(page.problems.filter((p) => !/8765|ERR_CONNECTION/.test(p)), []);
});
