// The Simple setup of the Actions editor: the ready-made recipes are whole, valid actions; each blank edits the right place and is cleaned like
// any action; the plain sentence and "what this needs" are right; and the Twitch channel point trigger matches by reward and cost.
// Pure logic: no browser.

import test from "node:test";
import assert from "node:assert/strict";
import { ActionEngine, FREE_ACTIONS_LIMIT, decodeRules, encodeRules, matchTrigger, sanitizeRule, triggerSummary } from "../src/js/actions.js";
import { COOLDOWN_BLANK, RECIPES, RECIPE_GROUPS, applyBlank, blankValue, missingBlanks, recipeById, recipeOf, recipesFor, ruleNeeds, ruleSentence, rulesNeed } from "../src/js/actions-recipes.js";

const find = (id) => recipeById(id);

test("every recipe is a whole, valid action that survives cleaning unchanged, and its blanks point at real places in it", () => {
  assert.ok(RECIPES.length >= 15);
  const ids = new Set();
  for (const recipe of RECIPES) {
    assert.ok(!ids.has(recipe.id), `${recipe.id} is only once`);
    ids.add(recipe.id);
    assert.ok(RECIPE_GROUPS.some((g) => g.id === recipe.group), `${recipe.id} has a known group`);
    assert.ok(recipe.on.length && recipe.on.every((p) => p === "tiktok" || p === "twitch"), `${recipe.id} says where it works`);
    assert.ok(recipe.title.length <= 22, `${recipe.id} has a short title (it is a button)`);
    const clean = sanitizeRule(recipe.rule);
    assert.equal(clean.recipe, recipe.id, `${recipe.id} keeps its recipe id`);
    assert.deepEqual(clean.trigger, recipe.rule.trigger, `${recipe.id} trigger is already clean`);
    assert.equal(clean.steps.length, recipe.rule.steps.length, `${recipe.id} keeps all its steps`);
    assert.deepEqual(clean.steps.map((s) => s.type), recipe.rule.steps.map((s) => s.type));
    for (const blank of recipe.blanks) {
      assert.ok(blank.label && blank.path, `${recipe.id}/${blank.id} has a label and a path`);
      const before = blankValue(recipe.rule, blank);
      assert.notEqual(before, undefined, `${recipe.id}/${blank.id} reads something`);
    }
  }
});

test("recipes are offered by platform: TikTok gifts never show on Twitch, Twitch rewards never on TikTok, both shows all", () => {
  const titles = (platform) => recipesFor(platform).flatMap((g) => g.recipes.map((r) => r.id));
  assert.ok(titles("tiktok").includes("thank-gift") && !titles("tiktok").includes("reward-sound") && !titles("tiktok").includes("sub-banner"));
  assert.ok(titles("twitch").includes("reward-sound") && titles("twitch").includes("sub-banner") && !titles("twitch").includes("thank-gift"));
  assert.ok(titles("tiktok").includes("clip") && titles("twitch").includes("clip"), "chat commands work on both");
  assert.equal(titles("both").length, RECIPES.length);
  for (const { recipes } of recipesFor("twitch")) assert.ok(recipes.length > 0, "no empty group");
  assert.deepEqual(recipesFor("tiktok").map((g) => g.group.id), ["chat", "gift", "follow"], "groups keep their order");
});

test("a blank edits the right place in the action, is cleaned, and leaves the given action alone", () => {
  const clip = { ...find("clip").rule };
  const command = find("clip").blanks.find((b) => b.id === "command");
  const next = applyBlank(clip, command, "  !Save Clip  ");
  assert.notEqual(next.trigger.command, "", "a command word is kept");
  assert.ok(!next.trigger.command.includes(" ") && !next.trigger.command.includes("!"), "cleaned like a command word");
  assert.equal(clip.trigger.command, "clip", "the action that was given is not changed");

  const scene = find("raid-scene");
  const sceneBlank = scene.blanks.find((b) => b.id === "scene");
  const stayBlank = scene.blanks.find((b) => b.id === "stay");
  const named = applyBlank(applyBlank(scene.rule, sceneBlank, "Zoom Cam"), stayBlank, "999");
  assert.equal(named.steps[0].scene, "Zoom Cam");
  assert.ok(named.steps[0].duration <= 300, "a stay longer than the limit is brought back");
  assert.equal(blankValue(named, sceneBlank), "Zoom Cam");
  assert.equal(named.recipe, "raid-scene", "the recipe id stays so the blanks can edit it again");

  const wait = applyBlank(find("clip").rule, COOLDOWN_BLANK, "99999");
  assert.equal(wait.cooldownSec, 3600, "the wait is capped");
  assert.equal(applyBlank(find("clip").rule, COOLDOWN_BLANK, "-4").cooldownSec, 0, "never negative");

  const sound = find("clip").blanks.find((b) => b.id === "sound");
  assert.equal(applyBlank(find("clip").rule, sound, "fanfare").steps[1].sound, "fanfare", "the sound blank edits the second step of Save a clip");
  assert.equal(find("sound").blanks.find((b) => b.id === "sound").path, "steps.0.sound", "and the first step of Play a sound");
});

test("a scene or a media source that is still empty is reported, and an answer clears it", () => {
  const raid = find("raid-scene");
  assert.deepEqual(missingBlanks(raid.rule).map((b) => b.id), ["scene"]);
  const filled = applyBlank(raid.rule, raid.blanks.find((b) => b.id === "scene"), "BRB");
  assert.deepEqual(missingBlanks(filled), []);
  assert.deepEqual(missingBlanks(find("clip").rule), [], "a recipe with nothing required reports nothing");
  assert.deepEqual(missingBlanks({ ...find("raid-scene").rule, trigger: { kind: "share" } }), [], "an action changed by hand has no blanks to report");
});

test("no two recipes share a shape, so an action can be matched to its recipe by what it does", () => {
  const shapes = RECIPES.map((r) => `${r.rule.trigger.kind}|${r.rule.steps.map((s) => s.type).join()}`);
  assert.equal(new Set(shapes).size, shapes.length);
});

test("an action keeps its recipe's blanks while it has that recipe's shape, and none once it was changed into something no recipe is", () => {
  const rule = sanitizeRule(find("thank-gift").rule);
  assert.equal(recipeOf(rule)?.id, "thank-gift");
  assert.equal(recipeOf({ ...rule, trigger: { kind: "share" } }), null, "a trigger no recipe has: changed by hand");
  assert.equal(recipeOf({ ...rule, steps: [{ type: "obs.hotkey", hotkey: "x" }] }), null, "steps no recipe has: changed by hand");
  assert.equal(recipeOf({ ...rule, trigger: { kind: "follow" } })?.id, "thank-follow", "it now does what that recipe does, so that recipe's blanks fit it");
  assert.equal(recipeOf({ ...rule, recipe: "nope" })?.id, "thank-gift", "an unknown id falls back to the shape");
  assert.equal(recipeOf({ ...rule, recipe: undefined })?.id, "thank-gift", "so do the two actions every link starts with, which carry no id");
  const back = decodeRules(encodeRules([rule], { limit: FREE_ACTIONS_LIMIT }), { limit: FREE_ACTIONS_LIMIT });
  assert.equal(back[0].recipe, "thank-gift", "the recipe id travels in the link");
});

test("the plain sentence says what happens", () => {
  assert.equal(ruleSentence(find("clip").rule), "When a mod types !clip, save a clip, then play a sound.");
  assert.equal(ruleSentence(find("thank-follow").rule), "When someone follows, show “New follower!”, then play a sound.");
  assert.match(ruleSentence(find("thank-gift").rule), /^When someone sends a gift worth 100 diamonds or more, show “Thank you!”/);
  assert.match(ruleSentence(find("raid-scene").rule), /switch to a scene for 20 seconds\.$/, "a missing scene name is said, not left blank");
  assert.match(ruleSentence(applyBlank(find("raid-scene").rule, find("raid-scene").blanks.find((b) => b.id === "scene"), "BRB")), /switch to “BRB” for 20 seconds\.$/);
  assert.match(ruleSentence(find("reward-banner").rule), /^When someone redeems a channel point reward, show “Reward redeemed!”/);
  assert.match(ruleSentence(applyBlank(find("reward-sound").rule, find("reward-sound").blanks[0], "Hydrate")), /^When someone redeems “Hydrate”, play a sound\.$/);
  assert.equal(ruleSentence(find("replay").rule), "When a mod types !replay, play an instant replay.");
  assert.equal(ruleSentence(find("gift-replay").rule).includes("slow-motion"), true);
  assert.equal(ruleSentence({ trigger: { kind: "command", command: "x", who: "host" }, steps: [] }), "When you type !x, do nothing.");
});

test("what an action needs: OBS, VTube Studio and the Twitch login, only for the actions that are switched on", () => {
  assert.deepEqual(ruleNeeds(find("clip").rule), { obs: true, vts: false, twitchLogin: false });
  assert.deepEqual(ruleNeeds(find("thank-follow").rule), { obs: false, vts: false, twitchLogin: true });
  assert.deepEqual(ruleNeeds(find("gift-sticky").rule), { obs: false, vts: true, twitchLogin: false });
  assert.deepEqual(ruleNeeds(find("reward-video").rule), { obs: true, vts: false, twitchLogin: true });
  assert.deepEqual(ruleNeeds(find("hype").rule), { obs: false, vts: false, twitchLogin: false });
  assert.deepEqual(rulesNeed([]), { obs: false, vts: false, twitchLogin: false });
  assert.deepEqual(rulesNeed([find("hype").rule, find("thank-gift").rule]), { obs: false, vts: false, twitchLogin: false }, "banners and sounds connect nothing");
  assert.deepEqual(rulesNeed([find("hype").rule, find("clip").rule]), { obs: true, vts: false, twitchLogin: false });
  assert.deepEqual(rulesNeed([find("clip").rule, { ...find("gift-sticky").rule, enabled: false }]), { obs: true, vts: false, twitchLogin: false }, "a switched-off action needs nothing");
});

test("a channel point reward runs an action by reward name (any case) and smallest cost, and fills the words", () => {
  const trigger = sanitizeRule({ trigger: { kind: "redeem", reward: "hydrate!", minCost: 200 }, steps: [{ type: "frills.sound", sound: "pop", volume: 70 }] }).trigger;
  assert.deepEqual(trigger, { kind: "redeem", reward: "hydrate!", minCost: 200 });
  const rule = { enabled: true, trigger };
  assert.equal(matchTrigger(rule, { kind: "redeem", reward: "Hydrate!", cost: 500, input: "cheers" }).match, true);
  assert.equal(matchTrigger(rule, { kind: "redeem", reward: "HYDRATE!", cost: 200 }).match, true, "any case, and exactly the smallest cost");
  assert.equal(matchTrigger(rule, { kind: "redeem", reward: "Hydrate!", cost: 100 }).why, "min-cost");
  assert.equal(matchTrigger(rule, { kind: "redeem", reward: "Stretch", cost: 500 }).why, "reward-name");
  const any = matchTrigger({ enabled: true, trigger: { kind: "redeem", reward: "", minCost: 0 } }, { kind: "redeem", reward: "Stretch", cost: 50, input: "now please", name: "Ann" });
  assert.equal(any.match, true);
  assert.equal(any.ctx.gift, "Stretch");
  assert.equal(any.ctx.count, 50);
  assert.equal(any.ctx.text, "now please");
  assert.equal(triggerSummary({ kind: "redeem", reward: "Stretch", minCost: 0 }), "Reward · Stretch");
  assert.equal(triggerSummary({ kind: "redeem", reward: "", minCost: 0 }), "Channel points");
});

test("a redeemed reward reaches the engine as an event: the action runs once, the same event twice does not run it again", async () => {
  const ran = [];
  const engine = new ActionEngine({
    rules: [sanitizeRule(find("reward-banner").rule)],
    limit: FREE_ACTIONS_LIMIT,
    channel: "pondpal",
    now: () => 1000,
    runObs: async () => ({ ok: true }),
    playSound: (s) => ran.push(`sound:${s}`),
    showBanner: (b) => ran.push(`banner:${b.title}:${b.text}`),
    wait: async () => {},
    onLog: () => {},
  });
  assert.equal(engine.handleEvent({ id: "rd1", kind: "redeem", name: "Ann", reward: "Hydrate!", cost: 300, text: "yes" }).length, 1);
  assert.equal(engine.handleEvent({ id: "rd1", kind: "redeem", name: "Ann", reward: "Hydrate!", cost: 300, text: "yes" }).length, 0, "the same event is only counted once");
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(ran.includes("banner:Reward redeemed!:Ann: Hydrate! yes"), ran.join(" | "));
});
