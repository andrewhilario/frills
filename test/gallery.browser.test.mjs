// Browser tests for standalone Gift Gallery Rotator (/gallery/ and /overlay/gallery/) in headless Chrome:
// CSP clean load, custom gift row editing, starter packs, live light-up celebration + crown, auto-collect live mode,
// live TikTok gift unlock via mock helper, URL round-trip, and responsive layout at 320px & 1280px.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch, sleep } from "../scripts/lib/chrome.mjs";
import { createHelper } from "../helper/server.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "gallery", "index.html"))) throw new Error("Run `npm run build` first.");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

class FakeConnection extends EventEmitter {
  async connect() { await sleep(5); }
  async fetchAvailableGifts() { return { data: { gifts: [{ name: "Moon Rabbit", diamond_count: 77 }, { name: "Rose", diamond_count: 3 }, { name: "Panda", diamond_count: 5 }] } }; } // this account's own gift list
  disconnect() { this.emit("disconnected"); }
}
const opened = [];
async function withHelper() {
  const made = [];
  const helper = createHelper({ distDir: dist, factory: async () => { const c = new FakeConnection(); made.push(c); return c; }, idleStopMs: 200, offlineWaitMs: 5000 });
  const port = await helper.listen(0);
  opened.push(helper);
  return { base: `http://127.0.0.1:${port}`, made };
}
const until = async (check, ms = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await check()) return; await sleep(35); }
  throw new Error("Timed out");
};
let page;
before(async () => { if (!skip) { page = await launch(); await page.viewport(1280, 900); } });
after(async () => { await page?.close(); for (const h of opened) await h.close(); });

const person = (id, name) => ({ id, displayId: name.toLowerCase().replace(/\W/g, "_"), nickname: name });
const gift = (id, name, giftName, diamondCount, count = 1) => ({ common: { msgId: id }, user: person(name.toLowerCase(), name), gift: { name: giftName, type: 2, diamondCount }, repeatCount: count });
const click = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const type = (selector, value) => page.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const galleryCard = () => page.evaluate(`(() => {
  const c = document.querySelector(".galcard:not(.galcard--out)");
  if (!c) return null;
  return {
    lit: c.dataset.lit,
    status: c.querySelector(".galcard__status")?.textContent?.trim(),
    name: c.querySelector(".galcard__name")?.textContent?.trim(),
    price: c.querySelector(".galcard__price")?.textContent?.trim(),
    caption: c.querySelector(".galcard__caption")?.textContent?.trim(),
    sender: c.querySelector(".galcard__sender")?.textContent?.trim(),
    crown: Boolean(c.querySelector(".galcard__crown")),
    progress: document.querySelector(".gallery__progress")?.textContent?.trim(),
  };
})()`);

test("Gift Gallery editor & demo overlay load cleanly under CSP with no console errors", { skip }, async () => {
  const { base } = await withHelper();
  for (const path of ["/gallery/", "/overlay/gallery/?demo=1&pace=700", "/overlay/gallery/?mode=live&demo=1&pace=700"]) {
    await page.goto(base + path, { settle: 700 });
    assert.deepEqual(page.problems, [], `${path}: ${page.problems.join(" | ")}`);
  }
});

test("editor: the account's own gift list becomes the suggestions and fills in the real price, and a price the streamer typed is kept", { skip }, async () => {
  const { base } = await withHelper();
  await page.goto(`${base}/gallery/`, { settle: 700 });
  await page.evaluate("localStorage.clear()");
  await page.goto(`${base}/gallery/`, { settle: 700 });
  const names = () => page.evaluate(`[...document.querySelectorAll("#gal-gifts-dl option")].map((o) => o.value)`);
  const prices = () => page.evaluate(`[...document.querySelectorAll(".gal-row")].map((r) => [r.querySelector(".gal-row__gift").value, r.querySelector(".gal-row__diamonds").value])`);
  assert.ok((await names()).includes("Universe"), "before connecting: the built-in list");
  await page.evaluate(`(() => { const d = document.querySelectorAll(".gal-row")[1].querySelector(".gal-row__diamonds"); d.value = "42"; d.dispatchEvent(new Event("input", { bubbles: true })); })()`); // row 2 is Heart Me; the streamer typed a price
  await page.goto(`${base}/gallery/?channel=pond.pal`, { settle: 300 }); // the saved rows come back, and the account is read
  await until(async () => (await names()).join() === "Rose,Panda,Moon Rabbit", 8000);
  assert.equal(await page.evaluate(`document.getElementById("gal-scan-note").hidden`), false);
  assert.match(await page.evaluate(`document.getElementById("gal-scan-note").textContent`), /Found 3 gifts on your account/);
  const rows = await prices();
  assert.deepEqual(rows[0], ["Rose", "3"], "Rose was still at the built-in price, so it takes the account's");
  assert.deepEqual(rows[1], ["Heart Me", "42"], "a typed price is kept (and a gift the account does not list is left alone)");
  await page.evaluate(`(() => { const g = document.querySelectorAll(".gal-row")[2].querySelector(".gal-row__gift"); g.value = "Moon Rabbit"; g.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  assert.equal((await prices())[2][1], "77", "picking a gift from the list fills in its real price");
  await click("#gal-add");
  assert.deepEqual((await prices()).at(-1), ["Panda", "5"], "a new row takes the next gift on the account's list that is not in use, with its price");
});

test("editor: Gift Gallery supports starter packs, custom gift rows, Test light up unlock celebration, and clean link generation", { skip }, async () => {
  const { base } = await withHelper();
  await page.goto(`${base}/gallery/`, { settle: 700 });
  await page.evaluate("localStorage.clear()");
  await page.goto(`${base}/gallery/`, { settle: 700 });

  // Reset lit -> all unlit, then switch to VTuber Rewards starter pack
  await click('[data-test="clear"]');
  await page.evaluate(`[...document.querySelectorAll(".gal-preset")].find((b) => b.textContent.includes("VTuber Rewards")).click()`);
  assert.equal(await page.evaluate(`document.querySelectorAll(".gal-row").length`), 6);
  let card = await galleryCard();
  assert.equal(card.lit, "false");
  assert.equal(card.name, "Rose");
  assert.equal(card.caption, "Thank you shoutout");
  assert.equal(card.progress, "0 / 6 lit");

  // Click Test light up -> Rose lights up with crown and progress 1 / 6 lit
  await click('[data-test="unlock"]');
  await until(async () => (await galleryCard())?.lit === "true");
  card = await galleryCard();
  assert.equal(card.status, "LIT UP");
  assert.equal(card.crown, true);
  assert.equal(card.progress, "1 / 6 lit");
  assert.match(card.sender, /^Lit up by /);

  // Add a custom gift row and customize layout + animation
  await click("#gal-add");
  assert.equal(await page.evaluate(`document.querySelectorAll(".gal-row").length`), 7);
  await page.evaluate(`(() => { const s = document.getElementById("c-layout"); s.value = "neon"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await page.evaluate(`[...document.querySelectorAll("#opt-controls .chip")].find((b) => b.textContent.trim() === "3D Flip")?.click()`);
  await type("#source-channel", "pond.pal");

  const rawUrl = await page.evaluate(`document.getElementById("link").value`);
  const parsed = new URL(rawUrl);
  assert.equal(parsed.pathname, "/overlay/gallery/");
  assert.equal(parsed.searchParams.get("channel"), "pond.pal");
  assert.equal(parsed.searchParams.get("layout"), "neon");
  assert.equal(parsed.searchParams.get("enter"), "flip");
  assert.ok(parsed.searchParams.get("items"), "custom preset + added gift serializes into items param");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("overlay: Gift Gallery lights up live TikTok gifts, credits sender, and rotates across cards", { skip }, async () => {
  const { base, made } = await withHelper();
  await page.goto(`${base}/overlay/gallery/?channel=pond_cafe&rotateSec=3`, { settle: 700 });
  await until(() => made.length === 1);
  await sleep(150);

  let card = await galleryCard();
  assert.equal(card.lit, "false");
  assert.equal(card.progress, "0 / 6 lit");

  made[0].emit("gift", gift("gg1", "Maya", "Galaxy", 1000, 1));
  await until(async () => (await galleryCard())?.name === "Galaxy" && (await galleryCard())?.lit === "true");
  card = await galleryCard();
  assert.equal(card.sender, "Lit up by Maya");
  assert.equal(card.crown, true);
  assert.equal(card.progress, "1 / 6 lit");

  // Auto-rotates cleanly to the next slot after 3s
  await until(async () => (await galleryCard())?.name !== "Galaxy", 5000);
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("editor: each gift row is a visible card with room for the name, its move and remove buttons are easy to hit, and an emptied name box gets the name back", { skip }, async () => {
  const { base } = await withHelper();
  const rows = `(() => [...document.querySelectorAll(".gal-row")].slice(0, 3).map((row) => {
    const box = (s) => { const e = row.querySelector(s); const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
    const cs = getComputedStyle(row);
    const input = getComputedStyle(row.querySelector(".gal-row__gift"));
    return { card: [cs.borderTopWidth, cs.borderTopStyle], field: [input.borderTopWidth, input.borderTopStyle], gift: box(".gal-row__gift"), diamonds: box(".gal-row__diamonds"), reward: box(".gal-row__caption"), up: box(".gal-row__move"), rm: box(".items__remove") };
  }))()`;
  for (const width of [320, 375, 1280]) {
    await page.viewport(width, 900);
    await page.goto(`${base}/gallery/`, { settle: 700 });
    await page.evaluate("localStorage.clear()");
    await page.goto(`${base}/gallery/`, { settle: 700 });
    const [first, second] = await page.evaluate(rows);
    for (const r of [first, second]) {
      assert.deepEqual(r.card, ["1px", "solid"], `${width}px: the row has a border`);
      assert.deepEqual(r.field, ["1px", "solid"], `${width}px: the name box looks like a box you can type in`);
      assert.ok(r.gift.w >= (width <= 360 ? 110 : 130), `${width}px: the gift name has room (${r.gift.w}px)`);
      assert.ok(r.up.w >= 44 && r.up.h >= 44 && r.rm.w >= 44 && r.rm.h >= 44, `${width}px: move and remove are at least 44px`);
      assert.ok(Math.abs(r.up.t - r.gift.t) <= 8 && Math.abs(r.rm.t - r.gift.t) <= 8, `${width}px: the buttons sit on the first line, beside the name`);
      assert.ok(r.diamonds.t > r.gift.t && r.reward.t > r.gift.t && r.diamonds.l < r.reward.l, `${width}px: diamonds and reward share the second line`);
      assert.ok(r.reward.w >= 100, `${width}px: the reward box has room (${r.reward.w}px)`);
    }
    const w = await page.evaluate("({ scroll: document.documentElement.scrollWidth, inner: innerWidth })");
    assert.ok(w.scroll <= w.inner, `${width}px: no sideways scrolling (${w.scroll}px)`);
  }
  await page.viewport(1280, 900);
  await page.goto(`${base}/gallery/`, { settle: 700 });
  await page.evaluate("localStorage.clear()");
  await page.goto(`${base}/gallery/`, { settle: 700 });
  await page.evaluate(`(() => { const i = document.querySelector(".gal-row__gift"); i.focus(); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new FocusEvent("blur")); })()`);
  assert.equal(await page.evaluate(`document.querySelector(".gal-row__gift").value`), "Rose", "an emptied name box gets the gift's name back when you leave it");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("gallery editor has no sideways scrolling at 320px and 1280px", { skip }, async () => {
  const { base } = await withHelper();
  for (const width of [320, 1280]) {
    await page.viewport(width, 900);
    await page.goto(`${base}/gallery/`, { settle: 700 });
    const w = await page.evaluate("({ scroll: document.documentElement.scrollWidth, inner: innerWidth })");
    assert.ok(w.scroll <= w.inner, `/gallery/ at ${width}px is ${w.scroll}px wide`);
    assert.deepEqual(page.problems, [], `/gallery/ at ${width}px: ${page.problems.join(" | ")}`);
  }
});
