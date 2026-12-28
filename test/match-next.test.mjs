// "Add another in the same look": what is suggested after a link is copied, and that the next editor really reads the same look from the address.
import test from "node:test";
import assert from "node:assert/strict";
import { lookFor, nextOverlays } from "../src/js/match-next.js";
import { DEFAULTS, PRESETS, fromParams as chatFrom, sanitize as chatSanitize } from "../src/js/settings.js";
import { SEASON_PRESETS } from "../src/js/seasonal-looks.js";
import { DEFAULTS as ALERTS, LOOKS, fromParams as alertsFrom, sanitize as alertsSanitize } from "../src/js/alerts-settings.js";
import { GOAL } from "../src/js/goal.js";

const names = { tiktok: "mochi", twitch: "mochilive" };
const query = (href) => new URL(href, "https://site.test").searchParams;
const next = (over) => nextOverlays({ kind: "chat", platform: "tiktok", names, settings: { ...DEFAULTS }, ...over });

test("the most used overlays come first, without the one just copied or copied before", () => {
  assert.deepEqual(next().map((o) => o.id), ["alerts", "likers", "jar"]);
  assert.deepEqual(next({ kind: "alerts", copied: ["chat", "alerts", "jar"], settings: ALERTS }).map((o) => o.id), ["likers", "counter", "goal"]);
  assert.deepEqual(next({ copied: ["alerts", "likers", "jar", "counter", "goal", "gifters", "songs", "labels", "timer"] }), [], "nothing left to suggest");
});

test("a link names the account the next overlay reads, and TikTok-only overlays are not offered to a Twitch channel", () => {
  const [alerts] = next();
  assert.equal(new URL(alerts.href, "https://site.test").pathname, "/alerts/");
  assert.equal(query(alerts.href).get("channel"), "mochi");
  assert.equal(query(alerts.href).get("platform"), "tiktok");
  const twitch = next({ platform: "twitch", names: { twitch: "mochilive" } });
  assert.ok(!twitch.some((o) => ["likers", "counter"].includes(o.id)));
  assert.equal(query(twitch[0].href).get("channel"), "mochilive");
  const both = next({ platform: "both" });
  assert.deepEqual([query(both[0].href).get("tiktok"), query(both[0].href).get("twitch")], ["mochi", "mochilive"]);
  const likers = both.find((o) => o.id === "likers");
  assert.deepEqual([query(likers.href).get("channel"), query(likers.href).get("platform"), query(likers.href).get("twitch")], ["mochi", "tiktok", null]);
});

test("every chat look arrives in the alerts and goal editors as it was: colors, font, edge and pictures, over whatever was saved there", () => {
  for (const [id, preset] of Object.entries({ ...PRESETS, ...SEASON_PRESETS })) {
    const chat = chatSanitize({ ...DEFAULTS, ...preset });
    const params = query(next({ settings: chat })[0].href);
    for (const got of [alertsSanitize({ ...ALERTS, ...LOOKS.paper, ...alertsFrom(params) }), GOAL.sanitize({ ...GOAL.defaults, ...LOOKS.paper, ...GOAL.fromParams(params) })]) {
      for (const key of ["font", "text", "accent", "pop", "bg", "radius", "shadow"]) assert.equal(got[key], chat[key], `${id}: ${key}`);
      assert.equal(got.size, chat.size * 2, `${id}: size`);
      assert.equal(got.border, chat.shape === "none" ? 0 : chat.borderW, `${id}: edge`);
      if (chat.shape !== "filled") assert.equal(got.bgAlpha, 0, `${id}: no box`);
      if (preset.deco) assert.equal(got.deco, preset.deco, `${id}: pictures`);
    }
  }
});

test("and back: an alerts look arrives in the chat editor, a see-through card as text only", () => {
  for (const [id, look] of Object.entries(LOOKS)) {
    const params = new URLSearchParams(Object.entries(lookFor({ ...ALERTS, ...look }, "alerts", "chat")).map(([k, v]) => [k, String(v)]));
    const chat = chatSanitize({ ...DEFAULTS, ...PRESETS.butter, ...chatFrom(params) });
    for (const key of ["font", "text", "accent", "pop", "bg", "bgAlpha", "radius", "shadow"]) assert.equal(chat[key], look[key], `${id}: ${key}`);
    assert.equal(chat.size, Math.round(look.size / 2), `${id}: size`);
    assert.equal(chat.shape, look.bgAlpha === 0 ? "none" : "filled", `${id}: box`);
  }
});
