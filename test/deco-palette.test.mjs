// The mascot palette (src/js/deco-palette.js): which colors exist, who may change them, and that recoloring moves only a mascot's main color regions.

import test from "node:test";
import assert from "node:assert/strict";
import { DECOS } from "../src/js/decor.js";
import { DECO_COLOR_OPTIONS, DECO_PRESETS, DECO_SLOTS, S_MIN, V_MIN, decoColorLocked, decoTargets, hueOf, recolorPixels, targetsKey } from "../src/js/deco-palette.js";

const hsv = (r, g, b) => {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = (max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  return [h < 0 ? h + 360 : h, max ? d / max : 0, max];
};
const rgb = (h, s, v) => {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
};
const pixel = (r, g, b, a = 255) => [r, g, b, a];
const hueGap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test("every mascot pack has its main color regions, and the palette has the eight colors plus the two ends", () => {
  for (const { id } of DECOS) {
    if (id === "none") continue;
    assert.ok(Array.isArray(DECO_SLOTS[id]), `${id} has regions`);
    assert.ok(DECO_SLOTS[id].length >= 1 && DECO_SLOTS[id].length <= 2, `${id}: one or two regions`);
    for (const [center, width] of DECO_SLOTS[id]) {
      assert.ok(center >= 0 && center < 360 && width >= 20 && width <= 50, `${id}: ${center} +/- ${width}`);
    }
  }
  assert.equal(DECO_PRESETS.length, 8);
  assert.equal(new Set(DECO_PRESETS.map((p) => p.id)).size, 8);
  for (const p of DECO_PRESETS) assert.ok(p.body >= 0 && p.body < 360 && p.accent >= 0 && p.accent < 360 && p.body !== p.accent, p.id);
  assert.deepEqual(DECO_COLOR_OPTIONS.map((o) => o.id), ["original", ...DECO_PRESETS.map((p) => p.id), "custom"]);
  assert.ok(DECO_COLOR_OPTIONS.filter((o) => o.id !== "original" && o.id !== "custom").every((o) => /^hsl\(/.test(o.dot)), "each palette shows a color dot");
});

test("a hue is read from #rrggbb, and a gray or a bad value has none", () => {
  assert.equal(hueOf("#ff0000"), 0);
  assert.equal(hueOf("#00ff00"), 120);
  assert.equal(hueOf("#0000ff"), 240);
  assert.equal(hueOf("#777777"), null);
  assert.equal(hueOf("#abc"), null);
  assert.equal(hueOf(undefined), null);
});

test("which colors a mascot is painted: as drawn, a ready-made palette, or the streamer's own two", () => {
  assert.equal(decoTargets({ decoColor: "original" }), null);
  assert.equal(decoTargets({}), null);
  assert.equal(decoTargets({ decoColor: "unknown" }), null);
  assert.deepEqual(decoTargets({ decoColor: "sky" }), { body: 205, accent: 30 });
  assert.deepEqual(decoTargets({ decoColor: "custom", decoTint: "#0000ff", decoTint2: "#00ff00" }), { body: 240, accent: 120 });
  assert.deepEqual(decoTargets({ decoColor: "custom", decoTint: "#0000ff", decoTint2: "#808080" }), { body: 240, accent: 240 }, "a gray falls back to the other color");
  assert.equal(decoTargets({ decoColor: "custom", decoTint: "#808080", decoTint2: "#ffffff" }), null, "two grays leave it as drawn");
  assert.deepEqual(decoTargets({ artColor: "mint" }, { color: "artColor", tint: "artTint", tint2: "artTint2" }), { body: 150, accent: 330 }, "the outline has its own setting names");
  assert.equal(targetsKey(null), "");
  assert.equal(targetsKey({ body: 150, accent: 330 }), "150.330");
});

test("only the original colors are free: any other palette, and any color of your own, is part of Frills Plus", () => {
  assert.equal(decoColorLocked("decoColor", "original"), false);
  for (const id of ["rose", "mint", "custom"]) assert.equal(decoColorLocked("decoColor", id), true, id);
  assert.equal(decoColorLocked("decoTint", "#112233"), true);
  assert.equal(decoColorLocked("decoTint2", "#112233"), true);
  assert.equal(decoColorLocked("deco", "shiba"), false, "choosing a mascot is free");
  assert.equal(decoColorLocked("artColor", "mint", { color: "artColor", tint: "artTint", tint2: "artTint2" }), true);
  assert.equal(decoColorLocked("artColor", "original", { color: "artColor", tint: "artTint", tint2: "artTint2" }), false);
});

test("recoloring moves the fur and the accessories to the palette, and nothing else", () => {
  const shiba = DECO_SLOTS.shiba; // orange fur (32), blue headphones (228)
  const fur = rgb(30, 0.6, 0.9);
  const phones = rgb(228, 0.55, 0.8);
  const data = new Uint8ClampedArray([
    ...pixel(...fur),
    ...pixel(...phones),
    ...pixel(40, 30, 45), // an outline: dark
    ...pixel(60, 30, 20), // an eye: dark brown
    ...pixel(250, 250, 250), // white
    ...pixel(160, 160, 160), // gray
    ...pixel(...rgb(120, 0.6, 0.9)), // a green no region owns
    ...pixel(...fur, 0), // transparent
    ...pixel(...fur, 128), // half transparent
  ]);
  const before = Array.from(data);
  const moved = recolorPixels(data, shiba, { body: 150, accent: 330 });
  const px = (i) => Array.from(data.slice(i * 4, i * 4 + 4));
  const was = (i) => before.slice(i * 4, i * 4 + 4);

  const [hFur, sFur, vFur] = hsv(...px(0).slice(0, 3));
  assert.ok(hueGap(hFur, 150) <= 8, `the fur went to the body color: ${hFur}`);
  assert.ok(Math.abs(sFur - 0.6) < 0.03 && Math.abs(vFur - 0.9) < 0.02, "and kept its strength and brightness");
  const [hPhones] = hsv(...px(1).slice(0, 3));
  assert.ok(hueGap(hPhones, 330) <= 8, `the headphones went to the accent color: ${hPhones}`);
  for (const i of [2, 3, 4, 5, 6]) assert.deepEqual(px(i), was(i), `pixel ${i} is not touched`);
  assert.equal(px(7)[3], 0, "transparency stays");
  assert.equal(px(8)[3], 128, "and so does half transparency");
  assert.ok(hueGap(hsv(...px(8).slice(0, 3))[0], 150) <= 8, "a half transparent pixel is still repainted");
  assert.equal(moved, 3, "three pixels moved: the fur, the headphones and the half transparent fur");
});

test("the edge of a region blends, a pack with one region sends everything to the body color, and nothing changes without a palette", () => {
  const edge = new Uint8ClampedArray(pixel(...rgb(52, 0.6, 0.9))); // the edge of the shiba's fur (center 32, width 26)
  const start = Array.from(edge);
  recolorPixels(edge, DECO_SLOTS.shiba, { body: 150, accent: 330 });
  assert.notDeepEqual(Array.from(edge), start, "it moved");
  const [h] = hsv(...Array.from(edge).slice(0, 3));
  assert.ok(h > 52 && h < 150, `part of the way: ${h}`);

  const one = new Uint8ClampedArray([...pixel(...rgb(28, 0.55, 0.85)), ...pixel(...rgb(228, 0.55, 0.85))]);
  recolorPixels(one, DECO_SLOTS.capybara, { body: 205, accent: 30 });
  assert.ok(hueGap(hsv(...Array.from(one).slice(0, 3))[0], 205) <= 8, "the capybara body goes to the body color");
  assert.deepEqual(Array.from(one).slice(4, 8), pixel(...rgb(228, 0.55, 0.85)), "and the blue, which is no region of a capybara, stays");

  const same = new Uint8ClampedArray(pixel(...rgb(30, 0.6, 0.9)));
  const keep = Array.from(same);
  assert.equal(recolorPixels(same, DECO_SLOTS.shiba, null), 0);
  assert.equal(recolorPixels(same, [], { body: 1, accent: 2 }), 0);
  assert.equal(recolorPixels(same, undefined, { body: 1, accent: 2 }), 0);
  assert.deepEqual(Array.from(same), keep);
  assert.ok(S_MIN > 0 && V_MIN > 0);
});
