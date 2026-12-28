// The editor: pick a look, change anything, connect a channel, copy one link.

import { Feed } from "./feed.js";
import { attachTwitchChatAvatars } from "./twitch-avatars.js";
import "./chat-sound-settings.js"; // (adds the message-sound settings to the list below)
import { createSounds } from "./sounds.js";
import { chatPing } from "./chat-sound.js";
import { CONTROLS, DEFAULTS, currentPreset as presetOf, fromParams as paramsToSettings, overlayUrl, sanitize } from "./settings.js";
import { SEASON_PRESETS, looksFor } from "./seasonal-looks.js";
import { activeSeason } from "./season.js";
import { fontsReady, generalFaces, paintGeneral } from "./look.js";
import { buildControl, chips, copyButton } from "./ui.js";
import { withHint } from "./chat-hints.js";
import { mountSource } from "./source.js";
import { appendPlusCode } from "./plus-relay.js";
import { mountCloudSave } from "./cloud-save.js";
import { mountSetupCheck } from "./setup-check.js";
import { showMatches } from "./match-next.js";
import { mountEditorMode } from "./editor-mode.js";
import { mountSizeGuide } from "./size-guide.js";
import { loadPlatformPref, savePlatformPref } from "./platform-pref.js";
import { sourcesOf } from "./both.js";
import { decoColorLocked } from "./deco-palette.js";
import { askDecoPlus } from "./deco-plus.js";
import { luminance } from "./color.js";

const params = new URLSearchParams(location.search);
// the usual looks and the seasonal ones: an address may name either, and either may be the look the settings still match
const fromParams = (p) => paramsToSettings(p, SEASON_PRESETS);
const currentPreset = (s) => presetOf(s, SEASON_PRESETS);
const $ = (id) => document.getElementById(id);

// What is remembered in this browser: the settings and the channel. Nothing leaves the page.
const STORE = "frills:editor:v1";
const load = () => { try { return JSON.parse(localStorage.getItem(STORE) ?? "null"); } catch { return null; } };
const saved = load();

// A link opens the editor as that link looks: a look from the home page, or a whole link copied from here or made by Quick start (anything in it
// that is not an option, or not an acceptable value, is ignored). It wins over what was remembered.
let settings = sanitize({ ...saved?.settings, ...fromParams(params) });

const stage = $("stage");
const preview = $("preview");
const feed = new Feed($("chat"));
attachTwitchChatAvatars(feed);
const sounds = createSounds();
feed.onShow = chatPing(() => settings, () => sounds); // (the preview plays the chosen message sound, so it can be heard before it goes on stream)
const paint = () => feed.configure(paintGeneral(stage, settings));

// ── Step 1: the look ──────────────────────────────────────────────────────────────────────────────────────────────────
const swatch = (p) => (luminance(p.accent) < 0.08 ? p.bg : p.accent);
const writers = {};
let presetChips;

// The mascot's own colors are free; repainting it is part of Frills Plus. Until the account says it has Plus, the editor asks and changes nothing.
let plusActive = false;
let plusEligible = true;
let plusChecked = false;

function change(key, value) {
  if (decoColorLocked(key, value) && !plusActive) {
    writers[key]?.(settings[key]);
    askDecoPlus({ eligible: plusEligible, checked: plusChecked });
    return;
  }
  settings[key] = value;
  // choosing a sound, or changing its volume, plays it once (that click is also what lets the page make sound)
  if ((key === "sound" || key === "soundVolume") && settings.sound !== "none") sounds.unlock().then(() => sounds.play(settings.sound, { volume: settings.soundVolume }));
  if (key === "font") fontsReady(generalFaces(settings), 600).then(paint);
  else paint();
  showNeeded(); // the settings that depend on another one (the decorations) appear and go with it
  if (key === "source") syncMark();
  presetChips.set(currentPreset(settings));
  refreshLink();
  save();
}

function syncControls() {
  for (const control of CONTROLS) writers[control.key](settings[control.key]);
  showNeeded();
  presetChips.set(currentPreset(settings));
}

// The season's looks come first while it lasts (Halloween, Christmas), then the usual ones. A season's look also turns on its decoration pack.
const looks = looksFor(activeSeason());
presetChips = chips(
  $("presets"),
  looks.map((l) => ({ id: l.id, name: l.name, season: l.season, dot: swatch(l.preset) })),
  currentPreset(settings),
  (item) => {
    Object.assign(settings, looks.find((l) => l.id === item.id).preset);
    syncControls();
    fontsReady(generalFaces(settings), 600).then(paint);
    refreshLink();
    save();
  },
  { dot: true },
);

const editorMode = mountEditorMode({ kind: "chat" });
const rows = {};
const trackedRows = [];
let lastGroup = "";
for (const control of CONTROLS) {
  const { row, write } = buildControl(withHint(control), settings[control.key], (value) => change(control.key, value));
  writers[control.key] = write;
  rows[control.key] = row;
  trackedRows.push({ control, row });
  const host = $(control.where === "main" ? "main-controls" : "more-controls");
  if (control.group && control.group !== lastGroup) { // a small heading above each run of up-front controls, so the long panel reads as four short ones
    const heading = document.createElement("h3");
    heading.className = "stack__group";
    if (control.group !== "Decorations" && control.group !== "Sound") heading.classList.add("ed-adv");
    heading.textContent = control.group;
    host.append(heading);
    lastGroup = control.group;
  }
  host.append(row);
}
editorMode.markControls(trackedRows);
document.querySelector(".more")?.classList.add("ed-adv");
if ($("main-controls")) editorMode.addAdvancePrompt($("main-controls"));
/** The settings that only matter once something is picked (the decoration's size and place) are hidden until it is. */
function showNeeded() {
  for (const control of CONTROLS) {
    if (control.needs) rows[control.key].style.display = settings[control.needs] === "none" ? "none" : "";
    if (control.hideWhen) rows[control.key].style.display = settings[control.hideWhen] === true ? "none" : "";
  }
}
showNeeded();

$("reset").addEventListener("click", () => {
  settings = { ...DEFAULTS };
  syncControls();
  paint();
  refreshLink();
  save();
});

// ── Step 2: the chat ──────────────────────────────────────────────────────────────────────────────────────────────────
// A link can name one account (channel= and platform=, or tiktok= or twitch=) or two (tiktok= and twitch=: the editor then opens in "Both").
const named = params.has("tiktok") || params.has("twitch") ? sourcesOf(params) : [];
const bothFromLink = named.length === 2;
const channelFromLink = named.length ? named[0].channel : params.get("channel") ?? "";
const twitchFromLink = bothFromLink ? named[1].channel : "";
// TikTok first. A name saved before there were two platforms was a Twitch channel.
const platformFromLink = bothFromLink ? "both" : named.length === 1 ? named[0].platform : ["tiktok", "twitch"].includes(params.get("platform")) ? params.get("platform") : "";
const pref = loadPlatformPref();
const initialPlatform = platformFromLink || saved?.platform || (saved?.channel ? "twitch" : pref.platform || "tiktok");
const source = mountSource($("source"), {
  feeds: [feed],
  pace: () => [1500, 3000],
  channel: channelFromLink || saved?.channel || (initialPlatform === "twitch" ? pref.twitch : pref.tiktok) || "",
  twitch: twitchFromLink || saved?.twitch || pref.twitch || "",
  platform: initialPlatform,
  platforms: ["tiktok", "twitch", "both"],
  autoconnect: Boolean(channelFromLink),
  waitlistUrl: document.body.dataset.waitlist || "",
});

// ── Step 3: the link ──────────────────────────────────────────────────────────────────────────────────────────────────
const linkInput = $("link");
const copyBtn = $("copy-link");
const linkHint = $("link-hint");
copyButton(copyBtn, () => linkInput.value, { onResult: (ok) => { if (ok) showMatches(linkInput.closest(".linkfield"), { kind: "chat", source, settings }); } });
mountSetupCheck({ link: linkInput });
const cloud = mountCloudSave({ kind: "chat", storeKey: STORE, anchor: linkInput.closest(".linkfield"), getUrl: () => linkInput.value, defaultName: "Main chat", onStatus: (st) => { plusChecked = true; plusActive = Boolean(st?.plusActive); plusEligible = st?.eligible !== false; } });

function refreshLink() {
  const both = source.platform === "both";
  const names = both ? source.cleanChannels() : null; // in "both" the link needs each of the two accounts
  const channel = source.cleanChannel();
  if (both ? !(names.tiktok && names.twitch) : !channel) {
    linkInput.value = "";
    copyBtn.disabled = true;
    linkHint.textContent = both ? "Your link appears here once you have typed your TikTok name and your Twitch channel in step 2." : "Your link appears here once you have typed your TikTok name or Twitch channel in step 2.";
    cloud.sync();
    return;
  }
  const rawUrl = overlayUrl(`${location.origin}/overlay/`, { channel, settings, platform: source.platform, both: names });
  linkInput.value = source.platform === "tiktok" || both ? appendPlusCode(rawUrl) : rawUrl;
  copyBtn.disabled = false;
  cloud.sync();
  // Through the site’s relay a link works anywhere. A link made with the helper points at the helper on this PC, so it only works here.
  linkHint.replaceChildren((source.platform === "tiktok" || source.platform === "both") && !source.usesRelay ? "Paste it into a Browser source in your streaming app on this PC. It only works while the Frills helper is running. " : "Paste it into a Browser source in your streaming app. ");
  const guide = document.createElement("a");
  guide.href = "/guides/obs/";
  guide.textContent = "Step by step";
  const test = document.createElement("a");
  test.href = "/guides/test/";
  test.textContent = "Not LIVE yet? Test it first";
  linkHint.append(guide, ". ", test, ".");
}
linkInput.addEventListener("focus", () => linkInput.select());
source.onChange(() => {
  savePlatformPref({
    platform: source.platform,
    tiktok: source.platform === "tiktok" || source.platform === "both" ? source.channel : undefined,
    twitch: source.platform === "twitch" ? source.channel : source.platform === "both" ? source.twitchChannel : undefined,
  });
  refreshLink();
  save();
});
// When one chat reads TikTok and Twitch together, each message gets a small platform icon (unless the look turns it off).
const syncMark = () => feed.configure({ markPlatform: source.platform === "both" && settings.source !== "none" });
source.onChange(syncMark);
syncMark();

function save() {
  try { localStorage.setItem(STORE, JSON.stringify({ settings, channel: source.channel, twitch: source.twitchChannel, platform: source.platform })); } catch { /* storage can be blocked; the editor still works */ }
}

// ── The preview itself: what sits behind the chat, and how wide it is ─────────────────────────────────────────────────
$("backdrop").addEventListener("change", (event) => { preview.dataset.back = event.target.value; });
let chatPreviewW = 440;
let chatPreviewH = 800;
let sizeGuide = null;
const width = buildControl({ key: "previewW", type: "range", label: "Width", min: 280, max: 720, step: 10, unit: " px" }, chatPreviewW, (value) => {
  chatPreviewW = value;
  $("chat").style.setProperty("--preview-w", value + "px");
  sizeGuide?.sync();
}, { id: "c-previewW" });
$("preview-width").append(width.row);

sizeGuide = mountSizeGuide({
  mode: "chat",
  anchor: linkInput.closest(".linkfield"),
  copyBtn,
  getSize: () => ({
    width: chatPreviewW,
    height: chatPreviewH,
    appHint: source.platform === "twitch" ? "obs" : "tiktok",
  }),
  onPreset: (preset) => {
    chatPreviewW = preset.width;
    chatPreviewH = preset.height;
    width.write(preset.width);
    $("chat").style.setProperty("--preview-w", preset.width + "px");
  },
});

paint();
refreshLink();
