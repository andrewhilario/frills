// The Frills Plus mascot palette on the talking pet (/tts/) and the stream outline (/outline/), in a real headless Chrome against the built site: a palette in a link repaints the
// mascot (the fur and accessories move, the eyes and outlines do not), and trying a palette in the editor asks for Frills Plus and changes nothing. The chat is covered in decor.browser.test.mjs.
// Skipped on a computer with no Chrome or Edge. `npm test` builds first.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch } from "../scripts/lib/chrome.mjs";
import { createStatic } from "../scripts/lib/static.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "decor", "shiba", "peeker-a.webp"))) throw new Error("dist/ has no mascot pictures. Run `npm run build` first (`npm test` does that for you).");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

let server;
let base;
let page;
before(async () => {
  if (skip) return;
  server = http.createServer(createStatic(dist));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  page = await launch();
  await page.viewport(1280, 900);
});
after(async () => {
  await page?.close();
  server?.closeAllConnections?.();
  server?.close();
});

const compare = (originalSrc, paintedSrc) => page.evaluate(`(async () => {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
  const a = await load(${JSON.stringify(originalSrc)});
  const b = await load(${JSON.stringify(paintedSrc)});
  const hsv = (r, g, bl) => { r /= 255; g /= 255; bl /= 255; const mx = Math.max(r, g, bl), d = mx - Math.min(r, g, bl); let h = 0; if (d) h = (mx === r ? ((g - bl) / d) % 6 : mx === g ? (bl - r) / d + 2 : (r - g) / d + 4) * 60; return [h < 0 ? h + 360 : h, mx ? d / mx : 0, mx]; };
  let colored = 0, moved = 0, othersChanged = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 150) continue;
    const [, s, v] = hsv(a[i], a[i + 1], a[i + 2]);
    const diff = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (s < 0.16 || v < 0.28) { if (diff > 2) othersChanged++; continue; }
    colored++;
    if (diff > 25) moved++;
  }
  return { colored, moved, othersChanged };
})()`);
const modalOpen = () => page.evaluate(`Boolean(document.querySelector("dialog.plus-dlg")?.open)`);
const pressed = (label) => page.evaluate(`(() => { const row = [...document.querySelectorAll(".ctl")].find((r) => r.querySelector(".ctl__label")?.textContent.startsWith(${JSON.stringify(label)})); return row ? [...row.querySelectorAll(".chip[aria-pressed=true]")].map((b) => b.textContent) : null; })()`);
const clickChip = (label, name) => page.evaluate(`[...[...document.querySelectorAll(".ctl")].find((r) => r.querySelector(".ctl__label")?.textContent.startsWith(${JSON.stringify(label)})).querySelectorAll(".chip")].find((b) => b.textContent === ${JSON.stringify(name)}).click()`);

test("talking pet: a palette in the link repaints the built-in pet (fur moves, eyes and outlines stay), and in the editor a palette asks for Frills Plus and changes nothing", { skip }, async () => {
  await page.goto(`${base}/tts/?pet=shiba`, { settle: 900 });
  const plain = await page.evaluate(`document.querySelector(".tts__sprite--a").getAttribute("src")`);
  assert.match(plain, /^\/decor\/shiba\//, "as drawn it is the pack's own picture");
  assert.deepEqual(await pressed("Pet colors"), ["Original"]);

  await clickChip("Pet colors", "Sky");
  assert.equal(await modalOpen(), true, "choosing a palette opens the Frills Plus popup");
  assert.match(await page.evaluate(`document.querySelector("dialog.plus-dlg").textContent`), /Paint your mascot with Frills Plus/);
  assert.deepEqual(await pressed("Pet colors"), ["Original"], "and goes back to Original");
  await page.evaluate(`document.getElementById("frills-plus-dlg-close").click()`);
  assert.match(await page.evaluate(`document.querySelector(".tts__sprite--a").getAttribute("src")`), /^\/decor\/shiba\//, "the pet was not repainted");

  await page.goto(`${base}/tts/?pet=shiba&decoColor=sky`, { settle: 900 });
  assert.deepEqual(await pressed("Pet colors"), ["Sky"], "a palette in the link is shown");
  await page.waitFor(`document.querySelector(".tts__sprite--a").src.startsWith("data:image")`);
  const want = await page.evaluate(`document.querySelector(".tts__sprite--a").dataset.decoWant`);
  const [pack, original] = want.split("|");
  assert.equal(pack, "shiba");
  const r = await compare(base + original, await page.evaluate(`document.querySelector(".tts__sprite--a").src`));
  assert.ok(r.colored > 500 && r.moved / r.colored > 0.6, `most of the fur and the headphones moved: ${r.moved} of ${r.colored}`);
  assert.equal(r.othersChanged, 0, "the eyes, outlines and whites did not change");
  const real = page.problems.filter((p) => !p.includes("/api/")); // this test server has no account service, so the editor's 404s are expected
  assert.deepEqual(real, [], real.join(" | "));

  // the streamer's own pictures are never repainted (with none uploaded, the built-in frog stands in, and that one is)
  await page.goto(`${base}/tts/?pet=custom&petIdle=abcdefghijklmnop&decoColor=sky`, { settle: 900 });
  assert.match(await page.evaluate(`document.querySelector(".tts__sprite--a").getAttribute("src")`), /^\/api\/media\/abcdefghijklmnop$/);
  assert.equal(await page.evaluate(`document.querySelectorAll(".tts__sprite[src^='data:']").length`), 0);
});

test("stream outline: a palette in the link repaints the corner mascot, and in the editor a palette asks for Frills Plus and changes nothing", { skip }, async () => {
  await page.goto(`${base}/outline/?artPack=shiba`, { settle: 1000 });
  const plain = await page.evaluate(`[...document.querySelectorAll("image.ol-decor-img")].map((i) => i.getAttribute("href"))`);
  assert.ok(plain.length > 0 && plain.every((h) => h.startsWith("/decor/shiba/")), "as drawn the pictures are the pack's own files");
  assert.deepEqual(await pressed("Mascot colors"), ["Original"]);

  await clickChip("Mascot colors", "Lavender");
  assert.equal(await modalOpen(), true, "choosing a palette opens the Frills Plus popup");
  assert.deepEqual(await pressed("Mascot colors"), ["Original"], "and goes back to Original");
  await page.evaluate(`document.getElementById("frills-plus-dlg-close").click()`);
  assert.equal(await page.evaluate(`document.querySelectorAll("image.ol-decor-img[href^='data:']").length`), 0, "nothing was repainted");

  await page.goto(`${base}/outline/?artPack=shiba&artColor=lavender`, { settle: 1000 });
  assert.deepEqual(await pressed("Mascot colors"), ["Lavender"]);
  await page.waitFor(`[...document.querySelectorAll("image.ol-decor-img")].every((i) => (i.getAttribute("href") || "").startsWith("data:image"))`);
  const want = await page.evaluate(`document.querySelector("image.ol-decor-img").dataset.decoWant`);
  const [pack, original] = want.split("|");
  assert.equal(pack, "shiba");
  const r = await compare(base + original, await page.evaluate(`document.querySelector("image.ol-decor-img").getAttribute("href")`));
  assert.ok(r.moved > 100, `the mascot was repainted: ${r.moved} pixels moved`);
  assert.equal(r.othersChanged, 0, "the eyes, outlines and whites did not change");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});
