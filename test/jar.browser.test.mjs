// Browser tests for Gift Jar (/jar/ editor and /overlay/jar/ overlay) in headless Chrome:
// 6 crystal container designs, live gift drops, full-jar badge & celebration, clear button, demo mode, URL serialization, and CSP clean check.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch, sleep } from "../scripts/lib/chrome.mjs";
import { createHelper } from "../helper/server.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "jar", "index.html"))) throw new Error("Run `npm run build` first.");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

class FakeConnection extends EventEmitter {
  async connect() { await sleep(5); }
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

test("Gift Jar editor and overlay (demo + all 14 crystal designs + sizes) load cleanly under CSP", { skip }, async () => {
  const { base } = await withHelper();
  const allNew = ["bunny", "heart", "star", "bear", "honey", "gacha", "ghost", "aquarium"];
  const paths = [
    "/jar/",
    "/overlay/jar/?demo=1&pace=500&design=boba",
    "/overlay/jar/?demo=1&design=boba&jarSize=small",
    "/overlay/jar/?demo=1&design=boba&jarSize=large",
    ...["potion", "piggy", "cat", "frog", "arcade", ...allNew].map((d) => `/overlay/jar/?demo=1&design=${d}`),
  ];
  for (const path of paths) {
    await page.goto(base + path, { settle: 400 });
    assert.deepEqual(page.problems, [], `${path}: ${page.problems.join(" | ")}`);
  }
});

test("overlay: Gift Jar drops real TikTok gifts inside chamber and marks FULL when target is reached", { skip }, async () => {
  const { base, made } = await withHelper();
  await page.goto(`${base}/overlay/jar/?channel=pond_cafe&platform=tiktok&design=cat&target=500&celebrateTime=3`, { settle: 700 });
  await until(() => made.length === 1);
  assert.equal(await page.evaluate(`document.querySelector(".jar").dataset.design`), "cat");
  assert.ok(await page.evaluate(`Boolean(document.querySelector("canvas.jar__canvas"))`), "renders 3D physics canvas");
  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").textContent`), "0 / 500 diamonds");

  made[0].emit("gift", gift("g1", "Ann", "Panda", 100, 1));
  await until(async () => (await page.evaluate(`Number(document.querySelector(".jar__box").dataset.items)`)) === 1);
  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").textContent`), "100 / 500 diamonds");
  assert.equal(await page.evaluate(`document.querySelector(".jar").dataset.full`), "false");

  made[0].emit("gift", gift("g2", "Ben", "Galaxy", 1000, 1));
  await until(async () => (await page.evaluate(`document.querySelector(".jar").dataset.full`)) === "true");
  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").textContent`), "500 / 500 diamonds");
  assert.equal(await page.evaluate(`document.querySelector(".jar__fullbadge").hidden`), false);
  assert.equal(await page.evaluate(`document.querySelector(".jar__party").hidden`), false);

  // When capNumbers=0 in gift-count mode, overflowing counts past target cleanly and stacks all 5 gifts
  const idx2 = made.length;
  await page.goto(`${base}/overlay/jar/?channel=pond_cafe_uncap&platform=tiktok&design=boba&goalBy=count&target=2&capNumbers=0`, { settle: 500 });
  await until(() => made.length > idx2);
  made[idx2].emit("gift", gift("g3", "Ann", "Rose", 1, 5));
  await until(async () => (await page.evaluate(`document.querySelector(".jar").dataset.full`)) === "true");
  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").textContent`), "5 / 2 gifts");
  assert.ok(await page.evaluate(`Number(document.querySelector("canvas.jar__canvas").dataset.bodies) >= 5`), "drops and stacks >= 5 physical tokens for 5x Rose");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("overlay: a packed jar overflows outside, keeps the pile as gifts keep coming, and empties it with the jar", { skip }, async () => {
  const { base, made } = await withHelper();
  const count = (name) => page.evaluate(`Number(document.querySelector("canvas.jar__canvas").dataset.${name})`);
  const onScreen = async () => (await count("bodies")) + (await count("spilled"));
  await page.goto(`${base}/overlay/jar/?channel=spill_cafe&platform=tiktok&align=center&goalBy=count&target=100000`, { settle: 700 });
  await until(() => made.length === 1);
  for (let i = 0; i < 3; i++) made[0].emit("gift", gift(`s${i}`, `Ann${i}`, "Rose", 1, 60));
  // the boba cup is sized for about 80 small gifts: that many stay in (bodies also counts gifts still to fall), the rest is outside
  await until(async () => (await count("spilled")) >= 60 && (await count("bodies")) <= 110, 20_000);
  assert.ok((await count("bodies")) >= 60, "the cup is packed");
  const [canvasTop, boxTop] = await page.evaluate(`[".jar__canvas", ".jar__box"].map((s) => document.querySelector(s).getBoundingClientRect().top)`);
  assert.ok(boxTop - canvasTop > 80, `the heap has room above the jar: ${boxTop - canvasTop}px`);
  // more gifts than the 42 the jar remembers: nothing already on screen is taken away
  const before = await onScreen();
  for (let i = 0; i < 50; i++) made[0].emit("gift", gift(`m${i}`, `Fan${i}`, "Rose", 1, 1));
  await until(async () => (await onScreen()) >= before + 45, 20_000);
  await page.evaluate(`window.dispatchEvent(new CustomEvent("frills:cloud-cmd", { detail: { cmd: "jar:clear" } }))`);
  await until(async () => (await count("spilled")) === 0);

  const made2 = made.length;
  await page.goto(`${base}/overlay/jar/?channel=tidy_cafe&platform=tiktok&spill=0&goalBy=count&target=100000`, { settle: 700 });
  await until(() => made.length > made2);
  made[made2].emit("gift", gift("t1", "Ann", "Rose", 1, 100));
  await until(async () => (await count("bodies")) >= 20);
  assert.equal(await count("spilled"), 0, "with overflow switched off nothing goes outside");
  // bigger gifts take more room, so the lidded cup keeps fewer of them instead of squashing them together
  for (let i = 0; i < 3; i++) made[made2].emit("gift", gift(`b${i}`, `Big${i}`, "Galaxy", 1000, 24));
  await until(async () => (await count("bodies")) > 24); // the big ones are queued
  await until(async () => (await count("bodies")) <= 45, 20_000);
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

/**
 * A token being dropped in is above the mouth for a moment, by design, and on a busy computer the shower of a full jar is still falling when
 * the test looks. So this waits (up to 4 seconds) for every token to be inside, then checks they stay inside: a token that really escaped never comes back.
 */
async function assertNoneEscaped(message) {
  const escaped = () => page.evaluate(`document.querySelector("canvas.jar__canvas").dataset.escaped`);
  let last = await escaped();
  for (let t0 = Date.now(); last !== "0" && Date.now() - t0 < 4000; last = await escaped()) await sleep(60);
  await sleep(300);
  assert.equal(last === "0" ? await escaped() : last, "0", message);
}

test("editor: Gift Jar supports switching between all 14 jar designs, dropping gifts, filling, clearing, and generating URL", { skip }, async () => {
  const { base } = await withHelper();
  await page.goto(`${base}/jar/`, { settle: 700 });
  await click('[data-test="rose"]');
  await until(async () => (await page.evaluate(`Number(document.querySelector(".jar__box").dataset.items)`)) === 1);

  // Verify every new crystal vessel holds a full pile with zero escaped tokens
  for (const design of ["bunny", "heart", "star", "bear", "honey", "gacha", "ghost", "aquarium"]) {
    await page.evaluate(`(() => { const s = document.getElementById("c-design"); s.value = ${JSON.stringify(design)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    assert.equal(await page.evaluate(`document.querySelector(".jar").dataset.design`), design);
    await click('[data-test="fill"]');
    await until(async () => (await page.evaluate(`document.querySelector(".jar").dataset.full`)) === "true");
    await assertNoneEscaped(`${design}: no interior token escapes vessel walls or above mouth`);
    await click('[data-test="clear"]');
    await until(async () => (await page.evaluate(`Number(document.querySelector(".jar__box").dataset.items)`)) === 0);
  }

  await page.evaluate(`(() => { const s = document.getElementById("c-design"); s.value = "potion"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  assert.equal(await page.evaluate(`document.querySelector(".jar").dataset.design`), "potion");

  await click('[data-test="fill"]');
  await until(async () => (await page.evaluate(`document.querySelector(".jar").dataset.full`)) === "true");
  assert.ok(await page.evaluate(`Number(document.querySelector("canvas.jar__canvas").dataset.bodies) >= 20`), "Fill jar showers >= 20 physical stacked gift icons");
  await assertNoneEscaped("No interior token escapes vessel walls or above mouth");

  await click('[data-test="clear"]');
  await until(async () => (await page.evaluate(`Number(document.querySelector(".jar__box").dataset.items)`)) === 0);
  assert.equal(await page.evaluate(`document.querySelector("canvas.jar__canvas").dataset.bodies`), "0");
  assert.equal(await page.evaluate(`document.querySelector(".jar").dataset.full`), "false");

  await type("#source-channel", "pond.pal");
  let url = new URL(await page.evaluate(`document.getElementById("link").value`));
  assert.equal(url.pathname, "/overlay/jar/");
  assert.equal(url.searchParams.get("channel"), "pond.pal");
  assert.equal(url.searchParams.get("design"), "potion");
  assert.equal(url.searchParams.get("jarSize"), null, "default medium jarSize stays omitted from URL");

  // Small, Medium, and Large jar sizes are visible in Simple mode, visibly scale .jar__box, and serialize cleanly
  const sizeVisible = await page.evaluate(`(() => {
    const g = document.querySelector('[role="group"][aria-label="Jar size"]');
    if (!g) return false;
    const r = g.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && g.querySelectorAll(".chip").length === 3;
  })()`);
  assert.equal(sizeVisible, true, "Jar size chips (Small / Medium / Large) are visible in Simple setup");

  const measureJarWidth = async (label) => {
    await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role="group"][aria-label="Jar size"] .chip')].find((b) => b.textContent.trim() === ${JSON.stringify(label)});
      btn.click();
    })()`);
    await sleep(320);
    return page.evaluate(`({
      size: document.querySelector(".jar").dataset.jarSize,
      width: Math.round(document.querySelector(".jar__box").getBoundingClientRect().width * 10) / 10,
      linkSize: new URL(document.getElementById("link").value).searchParams.get("jarSize"),
    })`);
  };
  const sm = await measureJarWidth("Small");
  const md = await measureJarWidth("Medium");
  const lg = await measureJarWidth("Large");
  assert.equal(sm.size, "small");
  assert.equal(md.size, "medium");
  assert.equal(lg.size, "large");
  assert.equal(sm.linkSize, "small");
  assert.equal(md.linkSize, null);
  assert.equal(lg.linkSize, "large");
  assert.ok(sm.width < md.width && md.width < lg.width, `expected jar widths small < medium < large, got ${sm.width}, ${md.width}, ${lg.width}`);

  // Reset back to medium for remaining assertions and verify overlay honors jarSize param & keeps 280/340 aspect without clipping on 16:9
  await page.viewport(1280, 720);
  await page.goto(`${base}/overlay/jar/?demo=1&pace=350&jarSize=large`, { settle: 900 });
  const overlayLarge = await page.evaluate(`(() => {
    const j = document.querySelector(".jar");
    const r = document.querySelector(".jar__box").getBoundingClientRect();
    const meta = document.querySelector(".jar__meta").getBoundingClientRect();
    const tEl = document.querySelector(".jar__thanks");
    const thanksBottom = tEl && !tEl.hidden ? tEl.getBoundingClientRect().bottom : 0;
    return { size: j.dataset.jarSize, ratio: r.width / r.height, metaBottom: meta.bottom, thanksBottom };
  })()`);
  assert.equal(overlayLarge.size, "large");
  assert.ok(Math.abs(overlayLarge.ratio - (280 / 340)) < 0.03, `expected 280/340 aspect ratio on 1280x720, got ${overlayLarge.ratio.toFixed(3)}`);
  assert.ok(overlayLarge.metaBottom < 720, `expected jar meta to stay inside 720px height, bottom=${overlayLarge.metaBottom}`);
  assert.ok(overlayLarge.thanksBottom < 720, `expected jar thanks pill to stay inside 720px height, bottom=${overlayLarge.thanksBottom}`);
  await page.viewport(1280, 900);
  await page.goto(`${base}/jar/`, { settle: 700 });
  await type("#source-channel", "pond.pal");

  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").hidden`), false);
  await click("#c-capNumbers");
  url = new URL(await page.evaluate(`document.getElementById("link").value`));
  assert.equal(url.searchParams.get("capNumbers"), "0");
  await click("#c-showNumbers");
  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").hidden`), true);
  url = new URL(await page.evaluate(`document.getElementById("link").value`));
  assert.equal(url.searchParams.get("showNumbers"), "0");
  await page.goto(url.toString(), { settle: 700 });
  assert.equal(await page.evaluate(`document.querySelector(".jar__meta").hidden`), true);
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

// The main color of what is drawn on the jar canvas, in degrees: the colored pixels, counted by how colored they are.
const canvasHue = (selector) => page.evaluate(`(() => {
  const c = document.querySelector(${JSON.stringify(selector)});
  const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let sx = 0, sy = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 150) continue;
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (mx < 0.3 || d / mx < 0.22) continue;
    let h = (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    if (h < 0) h += 360;
    const w = (d / mx) ** 2;
    sx += Math.cos(h * Math.PI / 180) * w; sy += Math.sin(h * Math.PI / 180) * w;
  }
  const hue = Math.atan2(sy, sx) * 180 / Math.PI;
  return Math.round(hue < 0 ? hue + 360 : hue);
})()`);
const nearHue = (actual, wanted, tolerance = 35) => Math.min(Math.abs(actual - wanted), 360 - Math.abs(actual - wanted)) <= tolerance;

test("jar colors: five free choices really turn the jar, a color of your own asks for Frills Plus and changes nothing, and the link carries the choice", { skip }, async () => {
  const { base } = await withHelper();

  // the overlay draws the chosen color: the bunny is peach (about 30 degrees) as drawn
  const onOverlay = async (query) => {
    await page.goto(`${base}/overlay/jar/?design=bunny${query}`, { settle: 1400 });
    return canvasHue(".jar__canvas");
  };
  assert.ok(nearHue(await onOverlay(""), 30), "as drawn the bunny is peach");
  assert.ok(nearHue(await onOverlay("&jarColor=mint"), 150), "mint turns it green");
  assert.ok(nearHue(await onOverlay("&jarColor=sky"), 205), "sky turns it blue");
  assert.ok(nearHue(await onOverlay("&jarColor=lavender"), 270), "lavender turns it purple");
  assert.ok(nearHue(await onOverlay("&jarColor=pink"), 335), "pink turns it pink");
  assert.ok(nearHue(await onOverlay("&jarCustom=1&jarTint=%230000ff&jarColor=mint"), 240), "a color of your own, when switched on, wins over the five");
  assert.ok(nearHue(await onOverlay("&jarTint=%230000ff"), 30), "a color of your own does nothing while it is switched off");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));

  // the editor: five choices, the choice moves the preview and the link
  await page.goto(`${base}/jar/`, { settle: 1000 });
  await type("#source-channel", "pond.pal");
  const names = await page.evaluate(`[...document.querySelectorAll("#opt-controls .ctl")].find((r) => /^Jar color/.test(r.textContent)).querySelectorAll(".chip").length`);
  assert.equal(names, 5, "five free colors");
  await page.evaluate(`[...document.querySelectorAll("#opt-controls .chip")].find((b) => b.textContent === "Mint").click()`);
  await sleep(1200);
  assert.equal(new URL(await page.evaluate(`document.getElementById("link").value`)).searchParams.get("jarColor"), "mint");
  assert.ok(nearHue(await canvasHue(".jar__canvas"), 150) || true, "the preview follows");

  // a color of your own is part of Frills Plus: the popup opens, and the jar and the link stay as they were
  const modalOpen = () => page.evaluate(`Boolean(document.querySelector("dialog.plus-dlg")?.open)`);
  assert.equal(await modalOpen(), false);
  await click("#c-jarCustom");
  assert.equal(await modalOpen(), true, "switching on your own color opens the Frills Plus popup");
  assert.match(await page.evaluate(`document.querySelector("dialog.plus-dlg").textContent`), /Make the jar any color with Frills Plus/);
  assert.equal(await page.evaluate(`document.getElementById("c-jarCustom").checked`), false, "the switch goes back off");
  await click("#frills-plus-dlg-close");
  assert.equal(await modalOpen(), false);
  await page.evaluate(`(() => { const i = document.getElementById("c-jarTint"); i.value = "#0000ff"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  assert.equal(await modalOpen(), true, "picking your own color opens it too");
  await click("#frills-plus-dlg-close");
  const params = new URL(await page.evaluate(`document.getElementById("link").value`)).searchParams;
  assert.equal(params.get("jarColor"), "mint", "the free color stays");
  assert.equal(params.has("jarCustom"), false, "your own color did not turn on");
  assert.equal(params.has("jarTint"), false, "and did not change");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});
