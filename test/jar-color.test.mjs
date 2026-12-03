// Jar colors: five free ones, a color of your own for Frills Plus, and the math that turns a jar picture to a hue (src/js/jar-color.js).

import test from "node:test";
import assert from "node:assert/strict";
import { COLORWAY_HUE, JAR_BASE_HUE, JAR_COLORWAYS, hslToRgb, hueOfHex, hueShift, jarTargetHue, liquidFor } from "../src/js/jar-color.js";
import { JAR, JAR_DESIGNS } from "../src/js/jar.js";
import { SIMPLE_KEYS } from "../src/js/editor-mode.js";
import { PLUS_MOMENTS } from "../src/js/stats-events.js";

test("everyone gets exactly five jar colors, the jar's own first, and every jar has a starting hue so a color is the same on all of them", () => {
  assert.deepEqual(JAR_COLORWAYS.map(([id]) => id), ["original", "pink", "mint", "sky", "lavender"]);
  assert.equal(JAR.controls.find((c) => c.key === "jarColor").options.length, 5);
  for (const [design] of JAR_DESIGNS) {
    assert.ok(Number.isFinite(JAR_BASE_HUE[design]), `${design} has a starting hue`);
    assert.ok(JAR_BASE_HUE[design] >= 0 && JAR_BASE_HUE[design] < 360);
  }
  assert.equal(Object.keys(JAR_BASE_HUE).length, JAR_DESIGNS.length, "no hue for a jar that does not exist");
  for (const id of ["pink", "mint", "sky", "lavender"]) assert.ok(COLORWAY_HUE[id] >= 0 && COLORWAY_HUE[id] < 360, id);
});

test("a hue is read from #rrggbb, and a gray or a bad value has none", () => {
  assert.equal(hueOfHex("#ff0000"), 0);
  assert.equal(hueOfHex("#00ff00"), 120);
  assert.equal(hueOfHex("#0000ff"), 240);
  assert.equal(hueOfHex("#ff7ab0"), 336);
  assert.equal(hueOfHex("#808080"), null, "a gray has no hue");
  assert.equal(hueOfHex("#fff"), null, "only the six-digit form");
  assert.equal(hueOfHex("pink"), null);
  assert.equal(hueOfHex(undefined), null);
});

test("turning a jar to a hue takes the shortest way round and is zero for its own color", () => {
  assert.equal(hueShift("bunny", JAR_BASE_HUE.bunny), 0);
  assert.equal(hueShift("bunny", 40), 10);
  assert.equal(hueShift("bunny", 20), -10);
  assert.equal(hueShift("frog", 93 + 200), -160, "200 degrees one way is 160 the other");
  for (const [design] of JAR_DESIGNS) for (const target of [0, 90, 150, 205, 270, 335, 359]) {
    const s = hueShift(design, target);
    assert.ok(s >= -180 && s < 180, `${design} -> ${target}: ${s}`);
    assert.equal(((JAR_BASE_HUE[design] + s) % 360 + 360) % 360, target, "the shift lands exactly on the target");
  }
});

test("which hue a jar is turned to: a free color, or the streamer's own only when they turned it on", () => {
  assert.equal(jarTargetHue({ jarColor: "original", jarCustom: false, jarTint: "#ff7ab0" }), null);
  assert.equal(jarTargetHue({ jarColor: "mint", jarCustom: false }), COLORWAY_HUE.mint);
  assert.equal(jarTargetHue({ jarColor: "mint", jarCustom: true, jarTint: "#0000ff" }), 240, "their own color wins when it is on");
  assert.equal(jarTargetHue({ jarColor: "mint", jarCustom: false, jarTint: "#0000ff" }), COLORWAY_HUE.mint, "and does nothing when it is off");
  assert.equal(jarTargetHue({ jarColor: "pink", jarCustom: true, jarTint: "#888888" }), null, "a gray leaves the jar as drawn");
  assert.equal(jarTargetHue({ jarColor: "nonsense" }), null);
  assert.equal(jarTargetHue(undefined), null);
});

test("the liquid and glow that go with a jar color are real colors of that hue", () => {
  assert.deepEqual(hslToRgb(0, 1, 0.5), [255, 0, 0]);
  assert.deepEqual(hslToRgb(120, 1, 0.5), [0, 255, 0]);
  assert.deepEqual(hslToRgb(240, 1, 0.5), [0, 0, 255]);
  for (const hue of [0, 90, 205, 335]) {
    const { accent, pop } = liquidFor(hue);
    for (const rgb of [accent, pop]) assert.ok(rgb.length === 3 && rgb.every((n) => Number.isInteger(n) && n >= 0 && n <= 255), `hue ${hue}`);
  }
  const red = liquidFor(0).accent;
  assert.ok(red[0] > red[1] && red[0] > red[2], "hue 0 is a red");
  const blue = liquidFor(240).accent;
  assert.ok(blue[2] > blue[0] && blue[2] > blue[1], "hue 240 is a blue");
});

test("the jar settings: the free color is picked from five, your own color is a switch plus a color, nothing unusual survives, and the link carries only what changed", () => {
  const d = JAR.defaults;
  assert.deepEqual([d.jarColor, d.jarCustom, d.jarTint], ["original", false, "#ff7ab0"]);
  assert.equal(JAR.toParams(d).has("jarColor"), false, "the usual is not in the link");
  const link = JAR.toParams({ ...d, jarColor: "pink" });
  assert.equal(link.get("jarColor"), "pink");
  assert.equal(JAR.sanitize(JAR.fromParams(new URLSearchParams("jarColor=pink"))).jarColor, "pink");
  assert.equal(JAR.sanitize({ jarColor: "chartreuse" }).jarColor, "original", "a color that is not one of the five is refused");
  assert.equal(JAR.sanitize({ jarTint: "not a color" }).jarTint, "#ff7ab0");
  assert.equal(JAR.sanitize({ jarTint: "#00AAFF" }).jarTint, "#00aaff");
  assert.equal(JAR.sanitize({ jarCustom: "yes" }).jarCustom, false);
  assert.equal(JAR.sanitize(JAR.fromParams(new URLSearchParams("jarCustom=1&jarTint=%2300aaff"))).jarCustom, true);
});

test("the color choices show in Simple setup, and the Plus lock has its own moment for the stats", () => {
  for (const key of ["jarColor", "jarCustom", "jarTint"]) assert.ok(SIMPLE_KEYS.jar.includes(key), key);
  assert.ok(PLUS_MOMENTS.includes("jar_color"));
});
