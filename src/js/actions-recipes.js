// Ready-made actions for the Simple setup of the Actions editor: "Save a clip", "Thank big gifts", "Play a sound for a reward"... Each recipe is one
// whole action (a WHEN and its DO steps, the same rule the Advanced editor builds by hand) plus the few blanks that really need a person's answer
// (the command word, the scene's name, how big a gift). The sentence that explains an action in plain words, and what an action needs to run
// (OBS, VTube Studio, the Twitch login), are worked out here too. Pure logic, so it is unit-tested without a browser.

import { COMMAND_ROLES, sanitizeRule } from "./actions.js";
import { SOUNDS } from "./alerts-settings.js";

/** The groups the gallery shows, in order: what makes the action run. */
export const RECIPE_GROUPS = [
  { id: "chat", name: "Someone types a command" },
  { id: "gift", name: "A TikTok gift arrives" },
  { id: "follow", name: "Someone follows" },
  { id: "twitch", name: "On Twitch" },
];

const SOUND_OPTIONS = SOUNDS.filter((s) => s.id !== "none").map((s) => [s.id, s.name]);

/** The blanks a recipe can show. `path` says where the answer goes in the action; `list` names a datalist of the connected app's own names. */
const BLANKS = {
  command: { id: "command", label: "Chat command (after !)", type: "text", path: "trigger.command", max: 20, placeholder: "clip" },
  who: { id: "who", label: "Who can use it", type: "select", path: "trigger.who", options: COMMAND_ROLES },
  minDiamonds: { id: "minDiamonds", label: "Smallest gift (diamonds)", type: "number", path: "trigger.minDiamonds", min: 1, max: 1000000 },
  minBits: { id: "minBits", label: "Smallest cheer (bits)", type: "number", path: "trigger.minBits", min: 1, max: 1000000 },
  minViewers: { id: "minViewers", label: "Smallest raid (viewers)", type: "number", path: "trigger.minViewers", min: 1, max: 100000 },
  reward: { id: "reward", label: "Reward name (empty = any reward)", type: "text", path: "trigger.reward", max: 60, placeholder: "Hydrate!" },
  scene: { id: "scene", label: "Scene name (as it is in OBS)", type: "text", path: "steps.0.scene", max: 60, list: "obs-scenes-dl", required: true, placeholder: "Zoom Cam" },
  stay: { id: "stay", label: "Stay for (seconds, 0 = until you switch)", type: "number", path: "steps.0.duration", min: 0, max: 300 },
  video: { id: "video", label: "Media source name (as it is in OBS)", type: "text", path: "steps.0.source", max: 60, list: "obs-media-dl", required: true, placeholder: "Meme Video" },
  title: { id: "title", label: "Banner title", type: "text", path: "steps.0.title", max: 48, placeholder: "Thank you!" },
  soundFirst: { id: "sound", label: "Sound", type: "select", path: "steps.0.sound", options: SOUND_OPTIONS },
  soundSecond: { id: "sound", label: "Sound", type: "select", path: "steps.1.sound", options: SOUND_OPTIONS },
  webhookUrl: { id: "webhookUrl", label: "Webhook HTTPS URL (Discord, IFTTT, Home Assistant)", type: "text", path: "steps.0.url", max: 500, required: true, placeholder: "https://discord.com/api/webhooks/..." },
  webhookBody: { id: "webhookBody", label: "Message / JSON body", type: "text", path: "steps.0.body", max: 500, placeholder: '{"content":"{name} sent {gift}!"}' },
};

/** Every action in Simple mode also gets this one, so nobody can spam it. */
export const COOLDOWN_BLANK = { id: "cooldown", label: "Wait between uses (seconds)", type: "number", path: "cooldownSec", min: 0, max: 3600 };

const sound = (id, volume = 75) => ({ type: "frills.sound", sound: id, volume });
const banner = (title, text, fx = "sparkles", seconds = 4) => ({ type: "frills.banner", title, text, seconds, fx });

/**
 * The recipes. `on` says where it works ("tiktok", "twitch"); `rule` is the whole action; `blanks` are what the person fills in.
 * A recipe's title is short on purpose (it is a button): the group above it says what makes it run.
 */
export const RECIPES = [
  // ── a command in chat
  {
    id: "clip", group: "chat", on: ["tiktok", "twitch"], title: "Save a clip",
    rule: { name: "Save a clip", cooldownSec: 15, trigger: { kind: "command", command: "clip", who: "mods" }, steps: [{ type: "obs.clip", toast: "Clip saved · {name}" }, sound("pop", 70)] },
    blanks: [BLANKS.command, BLANKS.who, BLANKS.soundSecond],
  },
  {
    id: "replay", group: "chat", on: ["tiktok", "twitch"], title: "Instant replay",
    rule: { name: "Instant replay", cooldownSec: 20, trigger: { kind: "command", command: "replay", who: "mods" }, steps: [{ type: "obs.replay", source: "Frills Replay Cam", speed: 100, saveFirst: true, maxSec: 20, badge: "REPLAY" }] },
    blanks: [BLANKS.command, BLANKS.who],
  },
  {
    id: "hype", group: "chat", on: ["tiktok", "twitch"], title: "Hype banner",
    rule: { name: "Hype banner", cooldownSec: 10, queue: false, trigger: { kind: "command", command: "hype", who: "everyone" }, steps: [banner("HYPE!", "{name} dropped the hype!", "confetti"), sound("fanfare")] },
    blanks: [BLANKS.command, BLANKS.who, BLANKS.title, BLANKS.soundSecond],
  },
  {
    id: "sound", group: "chat", on: ["tiktok", "twitch"], title: "Play a sound",
    rule: { name: "Play a sound", cooldownSec: 10, trigger: { kind: "command", command: "boom", who: "everyone" }, steps: [sound("fanfare")] },
    blanks: [BLANKS.command, BLANKS.who, BLANKS.soundFirst],
  },
  {
    id: "chat-webhook", group: "chat", on: ["tiktok", "twitch"], title: "Send a web request",
    rule: { name: "Command sends webhook", cooldownSec: 15, trigger: { kind: "command", command: "lights", who: "mods" }, steps: [{ type: "web.webhook", url: "", method: "POST", body: '{"content":"{name} ran !{rule}: {text}"}' }] },
    blanks: [BLANKS.command, BLANKS.who, BLANKS.webhookUrl, BLANKS.webhookBody],
  },
  // ── a TikTok gift
  {
    id: "thank-gift", group: "gift", on: ["tiktok"], title: "Thank big gifts",
    rule: { name: "Thank big gifts", cooldownSec: 5, trigger: { kind: "gift", giftName: "", minDiamonds: 100 }, steps: [banner("Thank you!", "{name} sent {gift}", "hearts"), sound("pop")] },
    blanks: [BLANKS.minDiamonds, BLANKS.title, BLANKS.soundSecond],
  },
  {
    id: "gift-replay", group: "gift", on: ["tiktok"], title: "Slow-mo replay",
    rule: { name: "Gift slow-mo replay", cooldownSec: 20, trigger: { kind: "gift", giftName: "", minDiamonds: 100 }, steps: [{ type: "obs.replay", source: "Frills Replay Cam", speed: 75, saveFirst: true, maxSec: 25, badge: "SLOW-MO REPLAY" }] },
    blanks: [BLANKS.minDiamonds],
  },
  {
    id: "gift-scene", group: "gift", on: ["tiktok"], title: "Switch scene",
    rule: { name: "Gift switches the scene", cooldownSec: 20, trigger: { kind: "gift", giftName: "", minDiamonds: 50 }, steps: [{ type: "obs.scene", scene: "", duration: 10 }] },
    blanks: [BLANKS.minDiamonds, BLANKS.scene, BLANKS.stay],
  },
  {
    id: "gift-video", group: "gift", on: ["tiktok"], title: "Play a video",
    rule: { name: "Gift plays a video", cooldownSec: 15, trigger: { kind: "gift", giftName: "", minDiamonds: 10 }, steps: [{ type: "obs.media", scene: "", source: "", hideOnEnd: true, maxSec: 15 }] },
    blanks: [BLANKS.minDiamonds, BLANKS.video],
  },
  {
    id: "gift-sticky", group: "gift", on: ["tiktok"], title: "Name on your avatar",
    rule: { name: "Gifter's name on your avatar", cooldownSec: 5, trigger: { kind: "gift", giftName: "", minDiamonds: 100 }, steps: [{ type: "vts.sticky", title: "{name}", subtitle: "{gift}", shape: "note", color: "random", pinMode: "face", artMesh: "", size: 22, rotation: -6, duration: 0 }, sound("pop")] },
    blanks: [BLANKS.minDiamonds, BLANKS.soundSecond],
  },
  {
    id: "gift-webhook", group: "gift", on: ["tiktok"], title: "Send a web request",
    rule: { name: "Gift triggers webhook", cooldownSec: 15, trigger: { kind: "gift", giftName: "", minDiamonds: 50 }, steps: [{ type: "web.webhook", url: "", method: "POST", body: '{"content":"{name} sent {gift} on stream!"}' }] },
    blanks: [BLANKS.minDiamonds, BLANKS.webhookUrl, BLANKS.webhookBody],
  },
  // ── a follow (on Twitch it comes through the Twitch login)
  {
    id: "thank-follow", group: "follow", on: ["tiktok", "twitch"], title: "Thank new followers",
    rule: { name: "Thank new followers", cooldownSec: 3, trigger: { kind: "follow" }, steps: [banner("New follower!", "{name} followed", "hearts"), sound("pop")] },
    blanks: [BLANKS.title, BLANKS.soundSecond],
  },
  // ── Twitch
  {
    id: "sub-banner", group: "twitch", on: ["twitch"], title: "Celebrate subs",
    rule: { name: "Celebrate subs", cooldownSec: 5, trigger: { kind: "sub" }, steps: [banner("New sub!", "{name} subscribed", "confetti"), sound("fanfare")] },
    blanks: [BLANKS.title, BLANKS.soundSecond],
  },
  {
    id: "bits-banner", group: "twitch", on: ["twitch"], title: "Cheer banner",
    rule: { name: "Cheer banner", cooldownSec: 5, trigger: { kind: "bits", minBits: 100 }, steps: [banner("Thank you!", "{name} cheered {count} bits", "sparkles"), sound("pop")] },
    blanks: [BLANKS.minBits, BLANKS.title, BLANKS.soundSecond],
  },
  {
    id: "raid-scene", group: "twitch", on: ["twitch"], title: "Raid: switch scene",
    rule: { name: "Raid switches the scene", cooldownSec: 60, trigger: { kind: "raid", minViewers: 5 }, steps: [{ type: "obs.scene", scene: "", duration: 20 }] },
    blanks: [BLANKS.minViewers, BLANKS.scene, BLANKS.stay],
  },
  {
    id: "reward-sound", group: "twitch", on: ["twitch"], title: "Reward: play a sound",
    rule: { name: "Reward plays a sound", cooldownSec: 2, trigger: { kind: "redeem", reward: "", minCost: 0 }, steps: [sound("fanfare")] },
    blanks: [BLANKS.reward, BLANKS.soundFirst],
  },
  {
    id: "reward-banner", group: "twitch", on: ["twitch"], title: "Reward: show a banner",
    rule: { name: "Reward banner", cooldownSec: 2, trigger: { kind: "redeem", reward: "", minCost: 0 }, steps: [banner("Reward redeemed!", "{name}: {gift} {text}", "sparkles"), sound("pop")] },
    blanks: [BLANKS.reward, BLANKS.soundSecond],
  },
  {
    id: "reward-video", group: "twitch", on: ["twitch"], title: "Reward: play a video",
    rule: { name: "Reward plays a video", cooldownSec: 5, trigger: { kind: "redeem", reward: "", minCost: 0 }, steps: [{ type: "obs.media", scene: "", source: "", hideOnEnd: true, maxSec: 15 }] },
    blanks: [BLANKS.reward, BLANKS.video],
  },
  {
    id: "reward-scene", group: "twitch", on: ["twitch"], title: "Reward: switch scene",
    rule: { name: "Reward switches the scene", cooldownSec: 20, trigger: { kind: "redeem", reward: "", minCost: 0 }, steps: [{ type: "obs.scene", scene: "", duration: 15 }] },
    blanks: [BLANKS.reward, BLANKS.scene, BLANKS.stay],
  },
].map((r) => ({ ...r, rule: { enabled: true, queue: true, ...r.rule, recipe: r.id } }));

export const recipeById = (id) => RECIPES.find((r) => r.id === id) ?? null;

/** The recipes that work on this platform ("tiktok", "twitch" or "both"), grouped in the order of RECIPE_GROUPS: [{ group, recipes }] with no empty group. */
export function recipesFor(platform) {
  const fits = (r) => platform === "both" || r.on.includes(platform === "twitch" ? "twitch" : "tiktok");
  return RECIPE_GROUPS.map((group) => ({ group, recipes: RECIPES.filter((r) => r.group === group.id && fits(r)) })).filter((g) => g.recipes.length);
}

const stepKinds = (rule) => (rule?.steps ?? []).map((s) => s.type);

const shapeOf = (rule) => `${rule?.trigger?.kind}|${stepKinds(rule).join()}`;

/**
 * The recipe an action fits: the one it was made from if it still has that recipe's shape (same trigger, same steps), otherwise the one whose shape it
 * now has (the two actions every link starts with, or one built by hand in Advanced that ended up the same), otherwise null (nothing to fill in but the wait).
 * No two recipes share a shape.
 */
export function recipeOf(rule) {
  const made = recipeById(rule?.recipe);
  if (made && shapeOf(rule) === shapeOf(made.rule)) return made;
  return RECIPES.find((r) => shapeOf(r.rule) === shapeOf(rule)) ?? null;
}

const read = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** What a blank holds now. */
export const blankValue = (rule, blank) => read(rule, blank.path) ?? (blank.type === "number" ? 0 : "");

/** The action with one blank answered (cleaned and limited like every action is). The given action is not changed. */
export function applyBlank(rule, blank, value) {
  const copy = JSON.parse(JSON.stringify(rule));
  const keys = blank.path.split(".");
  const last = keys.pop();
  const holder = keys.reduce((o, k) => o?.[k], copy);
  if (!holder) return sanitizeRule(copy);
  holder[last] = blank.type === "number" ? Number(value) : String(value ?? "");
  return sanitizeRule(copy);
}

/** The blanks that still need an answer (a scene or media source that is empty cannot run). */
export const missingBlanks = (rule, recipe = recipeOf(rule)) => (recipe?.blanks ?? []).filter((b) => b.required && !String(blankValue(rule, b)).trim());

/** What running an action needs: { obs, vts, twitchLogin } (the Twitch login is for a follow or a channel point reward, which do not come in Twitch's chat). */
export function ruleNeeds(rule) {
  const kinds = stepKinds(rule);
  return {
    obs: kinds.some((k) => k.startsWith("obs.")),
    vts: kinds.some((k) => k.startsWith("vts.")),
    twitchLogin: rule?.trigger?.kind === "redeem" || rule?.trigger?.kind === "follow",
  };
}

/** What a list of actions needs (only the ones that are switched on). */
export function rulesNeed(rules) {
  const on = (rules ?? []).filter((r) => r?.enabled !== false).map(ruleNeeds);
  return { obs: on.some((n) => n.obs), vts: on.some((n) => n.vts), twitchLogin: on.some((n) => n.twitchLogin) };
}

const quoted = (text, fallback) => (String(text ?? "").trim() ? `“${String(text).trim()}”` : fallback);
const secondsWords = (n) => (n > 0 ? ` for ${n} second${n === 1 ? "" : "s"}` : "");

function whenWords(t) {
  switch (t?.kind) {
    case "command": return `${t.who === "host" ? "you type" : t.who === "mods" ? "a mod types" : "anyone types"} !${t.command}`;
    case "gift": return t.giftName ? `someone sends ${t.giftName}` : t.minDiamonds > 1 ? `someone sends a gift worth ${t.minDiamonds.toLocaleString("en-US")} diamonds or more` : "someone sends a gift";
    case "follow": return "someone follows";
    case "share": return "someone shares your LIVE";
    case "like": return `your LIVE gets ${t.minLikes.toLocaleString("en-US")} more likes`;
    case "sub": return "someone subscribes";
    case "subgift": return t.minCount > 1 ? `someone gifts ${t.minCount} or more subs` : "someone gifts a sub";
    case "bits": return `someone cheers ${t.minBits.toLocaleString("en-US")} bits or more`;
    case "raid": return `a raid of ${t.minViewers.toLocaleString("en-US")} viewers or more arrives`;
    case "redeem": return `${t.reward ? `someone redeems ${quoted(t.reward)}` : "someone redeems a channel point reward"}${t.minCost > 0 ? ` (${t.minCost.toLocaleString("en-US")} points or more)` : ""}`;
    default: return "something happens";
  }
}

function doWords(s) {
  switch (s?.type) {
    case "obs.clip": return "save a clip";
    case "obs.replay": return s.speed < 100 ? "play a slow-motion replay" : "play an instant replay";
    case "obs.scene": return `switch to ${quoted(s.scene, "a scene")}${secondsWords(s.duration)}`;
    case "obs.source": return `${s.mode === "hide" ? "hide" : s.mode === "toggle" ? "toggle" : "show"} ${quoted(s.source, "a source")}${secondsWords(s.duration)}`;
    case "obs.filter": return `turn ${s.mode === "off" ? "off" : s.mode === "toggle" ? "on or off" : "on"} the ${quoted(s.filter, "a filter")} filter${secondsWords(s.duration)}`;
    case "obs.mute": return `${s.mode === "unmute" ? "unmute" : s.mode === "toggle" ? "mute or unmute" : "mute"} ${quoted(s.source, "your mic")}${secondsWords(s.duration)}`;
    case "obs.media": return `play ${quoted(s.source, "a video")}`;
    case "obs.text": return `change the text of ${quoted(s.source, "a text source")}`;
    case "obs.hotkey": return "press an OBS hotkey";
    case "vts.sticky": return "pin their name on your avatar";
    case "vts.hotkey": return "press a VTube Studio hotkey";
    case "vts.item": return "drop an item on your avatar";
    case "vts.expression": return "change your avatar's expression";
    case "vts.move": return "move your avatar";
    case "vts.tint": return "tint your avatar";
    case "frills.sound": return "play a sound";
    case "frills.banner": return `show ${quoted(s.title, "a banner")}`;
    case "web.webhook": return "send a web request";
    case "flow.wait": return `wait ${s.seconds} second${s.seconds === 1 ? "" : "s"}`;
    default: return "do something";
  }
}

/** An action in one plain sentence: "When a mod types !clip, save a clip, then play a sound." */
export function ruleSentence(rule) {
  const steps = (rule?.steps ?? []).map(doWords);
  const doing = steps.length > 1 ? `${steps.slice(0, -1).join(", ")}, then ${steps[steps.length - 1]}` : steps[0] ?? "do nothing";
  return `When ${whenWords(rule?.trigger)}, ${doing}.`;
}
