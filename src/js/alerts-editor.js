// The alerts editor: pick a look, write the words, choose sounds and effects, try every kind of alert, connect a TikTok or Twitch account, copy one link.

import { AlertQueue, makeAlert } from "./alerts.js";
import { createAlertView } from "./alerts-view.js";
import { CONTROLS, DEFAULTS, KINDS, LOOKS, PLATFORM_KINDS, SECRET_CARDS, SEASONAL_DECO_IDS, TWITCH_CHAT_KINDS, alertsUrl, currentLook, fromParams, looksFor, mediaUrl, publicDecoControl, sanitize } from "./alerts-settings.js";
import { activeSeason } from "./season.js";
import { mountMediaPicker } from "./alerts-media.js";
import { createSounds } from "./sounds.js";
import { fakeAlert, fakeCrowd } from "./fake-alerts.js";
import { buildControl, chips, copyButton } from "./ui.js";
import { mountSource } from "./source.js";
import { fontsReady, generalFaces } from "./look.js";
import { luminance } from "./color.js";
import { mountFollowBox } from "./twitch-follow-box.js";
import { appendPlusCode } from "./plus-relay.js";
import { mountCloudSave } from "./cloud-save.js";
import { mountSetupCheck } from "./setup-check.js";
import { showMatches } from "./match-next.js";
import { mountEditorMode } from "./editor-mode.js";
import { mountSizeGuide } from "./size-guide.js";
import { loadPlatformPref, savePlatformPref } from "./platform-pref.js";
import { resolveTwitchEventAvatar } from "./twitch-avatars.js";

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

// The private Matcha alerts editor (/matcha/alerts/) is this same editor, starting from the Matcha look with the frog pond card, offering that card
// (the public editor never does), and keeping its own saved settings apart from the public one.
const MATCHA = $("main")?.dataset.mode === "matcha";
const BASE = MATCHA ? { ...DEFAULTS, ...LOOKS.matcha, deco: "frog2" } : DEFAULTS;
// The public editor leaves out what is private to the Matcha editor, except the pictures choice, which it offers only as the season's pack (or none).
const CONTROL_LIST = MATCHA ? CONTROLS : CONTROLS.filter((c) => !c.secret || c.key === "deco").map((c) => (c.key === "deco" ? publicDecoControl(c) : c));

// What is remembered in this browser: the settings and the account. Nothing leaves the page.
const STORE = MATCHA ? "frills:alerts:matcha:v1" : "frills:alerts:v1";
const load = () => { try { return JSON.parse(localStorage.getItem(STORE) ?? "null"); } catch { return null; } };
const saved = load();

let settings = sanitize({ ...BASE, ...saved?.settings, ...fromParams(params) });
if (MATCHA && SECRET_CARDS.includes(settings.card)) {
  // an older link or saved setting with the "frogpond" card: the simple card, wearing the frog pond pictures, which are their own choice now
  settings.card = DEFAULTS.card;
  if (settings.deco === "none") settings.deco = "frog2";
}
if (!MATCHA) {
  // what only the Matcha editor offers is not shown here, even from an old link or a saved setting
  if (SECRET_CARDS.includes(settings.card)) settings.card = DEFAULTS.card;
  if (!SEASONAL_DECO_IDS.includes(settings.deco)) settings.deco = DEFAULTS.deco; // only a season's pictures can stay
}
if (MATCHA) {
  const note = document.createElement("p");
  note.className = "note note--warm";
  note.setAttribute("role", "note");
  const lead = document.createElement("strong");
  lead.textContent = "Matcha alerts. ";
  note.append(lead, "A private editor, not listed on the site. It starts with the Matcha look and the frog pond pictures, which stay on whichever card style you pick, and keeps its settings apart from the public alerts editor.");
  document.querySelector(".panel")?.prepend(note);
}

// ── The stage: alerts drawn over the preview, with sound ─────────────────────────────────────────────────────────
const view = createAlertView($("alerts"));
const sounds = createSounds();
const queue = new AlertQueue(settings, {
  onShow: (item) => {
    view.show(item);
    // the person's own sound when there is one, else the built-in one
    if (item.mySound) sounds.playUrl(mediaUrl(item.mySound), { volume: settings.volume, tier: item.tier });
    else sounds.play(item.sound, { volume: settings.volume, tier: item.tier });
    showSoundState();
  },
  onHide: (item) => view.hide(item),
});
const send = (event) => {
  const alert = makeAlert(event, settings);
  if (alert) queue.push(alert);
};
const sendLive = (event, fromTwitchFollow = false) => {
  const isTwitch = fromTwitchFollow || TWITCH_CHAT_KINDS.includes(event?.kind);
  if (!settings.avatar || !isTwitch || event?.avatar) { send(event); return; }
  let queued = null;
  resolveTwitchEventAvatar(event, {
    onLate: (url) => {
      if (!queued) return;
      queued.avatar = url;
      view.setAvatar(queued.key, url);
    },
  }).then((enriched) => {
    const alert = makeAlert(enriched, settings);
    if (alert) { queued = alert; queue.push(alert); }
  });
};

function showSoundState() {
  const state = sounds.state;
  $("sound-state").textContent = settings.volume === 0 ? "Sound is off (volume 0)"
    : state === "running" ? "Sound is on"
    : state === "none" ? "This browser can't play sound"
    : "Press a test button to turn sound on";
}

// ── Step 1: the look, and all the options ────────────────────────────────────────────────────────────────────────
const swatch = (p) => (luminance(p.accent) < 0.08 ? p.bg : p.accent);
const writers = {};
let lookChips;
/** Fetch the uploaded sounds ahead of time, so the first alert is not late. */
const preloadSounds = () => { for (const key of Object.keys(settings)) if (key.endsWith("MySound") && settings[key]) sounds.preload(mediaUrl(settings[key])); };
const paint = () => { view.apply(settings); queue.setConfig(settings); preloadSounds(); };

function change(key, value) {
  settings[key] = value;
  if (key === "font") fontsReady(generalFaces(settings), 600).then(paint);
  else paint();
  lookChips.set(currentLook(settings));
  if (key === "volume") showSoundState();
  refreshLink();
  save();
}
function syncControls() {
  for (const control of CONTROL_LIST) writers[control.key](settings[control.key]);
  lookChips.set(currentLook(settings));
}

// The season's looks come first while it lasts (Halloween, Christmas), then the usual ones.
const looks = looksFor(activeSeason());
lookChips = chips(
  $("looks"),
  looks.map((l) => ({ id: l.id, name: l.name, season: l.season, dot: swatch(l.look) })),
  currentLook(settings),
  (item) => {
    Object.assign(settings, looks.find((l) => l.id === item.id).look);
    syncControls();
    fontsReady(generalFaces(settings), 600).then(paint);
    refreshLink();
    save();
  },
  { dot: true },
);

const editorMode = mountEditorMode({ kind: "alerts" });
const HOLDERS = { look: "look-controls", move: "move-controls", queue: "queue-controls", ...Object.fromEntries(KINDS.map((kind) => [kind, `${kind}-controls`])) };
const alertRows = [];
for (const control of CONTROL_LIST) {
  const { row, write } = control.type === "media"
    ? mountMediaPicker({ consentBox: $("media-ok"), kind: control.media, label: control.label, hint: control.hint, value: settings[control.key], onSet: (value) => change(control.key, value) })
    : buildControl(control, settings[control.key], (value) => change(control.key, value));
  writers[control.key] = write;
  alertRows.push({ control, row });
  $(HOLDERS[control.section]).append(row);
}
editorMode.markControls(alertRows);
$("s2")?.closest(".step-card")?.classList.add("ed-adv");
$("s3")?.closest(".step-card")?.classList.add("ed-adv");
if ($("look-controls")) editorMode.addAdvancePrompt($("look-controls"), "Colors, sounds & motion →");

$("reset").addEventListener("click", () => {
  settings = { ...BASE };
  syncControls();
  paint();
  refreshLink();
  save();
});

// ── Trying an alert ──────────────────────────────────────────────────────────────────────────────────────────────
const TESTS = {
  follow: () => send(fakeAlert("follow")),
  "gift-1": () => send(fakeAlert("gift", { size: 1 })),
  "gift-3": () => send(fakeAlert("gift", { size: 3 })),
  share: () => send(fakeAlert("share")),
  box: () => send(fakeAlert("box")),
  crowd: () => fakeCrowd("follow", 6).forEach(send),
  sub: () => send(fakeAlert("sub")),
  resub: () => send(fakeAlert("sub", { resub: true })),
  subgift: () => send(fakeAlert("subgift")),
  bits: () => send(fakeAlert("bits", { size: 1 })),
  "bits-big": () => send(fakeAlert("bits", { size: 3 })),
  raid: () => send(fakeAlert("raid")),
  redeem: () => send(fakeAlert("redeem")),
};
for (const button of document.querySelectorAll("[data-test]")) {
  button.addEventListener("click", async () => {
    await sounds.unlock(); // this click is what the browser needs to allow sound
    showSoundState();
    TESTS[button.dataset.test]();
  });
}

// ── Step 4: the account, and what arrives ────────────────────────────────────────────────────────────────────────
const seen = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
const showSeen = (kind) => {
  const dd = $(`seen-${kind}`);
  dd.textContent = String(seen[kind]);
  dd.removeAttribute("data-bump");
  void dd.offsetWidth; // so the same animation can run again
  dd.dataset.bump = "";
};

const pref = loadPlatformPref();
const askedBoth = Boolean(params.get("tiktok") && params.get("twitch"));
const channelFromLink = params.get("tiktok") || params.get("channel") || "";
const twitchFromLink = params.get("twitch") || "";
// TikTok, Twitch, or Both: the address says, else what was used last, else global preference, else TikTok.
const VALID_PLATFORMS = ["tiktok", "twitch", "both"];
let platform = askedBoth ? "both"
  : VALID_PLATFORMS.includes(params.get("platform")) ? params.get("platform")
  : VALID_PLATFORMS.includes(saved?.platform) ? saved.platform
  : VALID_PLATFORMS.includes(pref.platform) ? pref.platform
  : "tiktok";
const prefPrimary = platform === "twitch" ? pref.twitch : pref.tiktok;
const savedMatches = !saved?.platform || saved.platform === platform || (platform === "both" && saved.platform === "tiktok");
const source = mountSource($("source"), {
  feeds: [],
  pace: () => [2000, 4000],
  channel: channelFromLink || (savedMatches ? saved?.channel : "") || prefPrimary || "",
  twitch: twitchFromLink || saved?.twitch || pref.twitch || "",
  platform,
  platforms: ["tiktok", "twitch", "both"],
  autoconnect: Boolean(channelFromLink),
  waitlistUrl: document.body.dataset.waitlist || "",
  tools: false,
  idleHint: "Type your name (or both names in Both mode). On TikTok, frills_demo gives you made-up follows, gifts, shares and treasure boxes. The test buttons above work without connecting.",
  events: () => (platform === "twitch" ? TWITCH_CHAT_KINDS : platform === "both" ? [...PLATFORM_KINDS.tiktok, ...TWITCH_CHAT_KINDS] : PLATFORM_KINDS.tiktok), // Twitch follows arrive via the follow box
  onAlert: (event) => {
    seen[event.kind] += 1;
    showSeen(event.kind);
    sendLive(event);
  },
  onState: (state) => {
    if (state === "connecting") {
      for (const kind of Object.keys(seen)) { seen[kind] = 0; $(`seen-${kind}`).textContent = "0"; }
    }
  },
  onFound: (found) => {
    $("seen-note").textContent = !found ? ""
      : found.features.includes("alerts") ? "The relay you are connected to can send alerts."
      : "The relay is an older version that can only send chat. It needs an update before alerts will arrive.";
  },
});

// ── Step 5: the link ─────────────────────────────────────────────────────────────────────────────────────────────
const linkInput = $("link");
const copyBtn = $("copy-link");
const linkHint = $("link-hint");
copyButton(copyBtn, () => linkInput.value, { onResult: (ok) => { if (ok && !MATCHA) showMatches(linkInput.closest(".linkfield"), { kind: "alerts", source, settings }); } }); // (the Matcha page lists its own set)
mountSetupCheck({ link: linkInput });
const cloud = mountCloudSave({ kind: "alerts", storeKey: STORE, anchor: linkInput.closest(".linkfield"), getUrl: () => linkInput.value, defaultName: "Stream alerts" });

function refreshLink() {
  const isBoth = platform === "both";
  const both = isBoth ? source.cleanChannels() : null;
  const channel = isBoth ? (both.tiktok && both.twitch ? both.tiktok : "") : source.cleanChannel();
  if (!channel) {
    linkInput.value = "";
    copyBtn.disabled = true;
    linkHint.textContent = isBoth
      ? "Your link appears here once you have typed both your TikTok and Twitch names in step 4."
      : "Your link appears here once you have typed your name in step 4.";
    cloud.sync();
    return;
  }
  const rawUrl = alertsUrl(`${location.origin}/overlay/alerts/`, { channel, settings, platform, both, follows: followBox.codeFor(platform) });
  linkInput.value = platform === "tiktok" || isBoth ? appendPlusCode(rawUrl) : rawUrl;
  copyBtn.disabled = false;
  cloud.sync();
  linkHint.replaceChildren(
    isBoth
      ? "Paste one Browser source link into OBS or Streamlabs — shows TikTok LIVE and Twitch alerts together. "
      : platform === "twitch"
        ? "Paste it into a Browser source in OBS or Streamlabs. For a PC stream use 1920 wide by 1080 high. "
        : "Paste it into a Browser source in your streaming app, next to your chat. For a vertical LIVE use 1080 wide by 1920 high. ",
  );
  const guide = document.createElement("a");
  guide.href = "/guides/alerts/";
  guide.textContent = "How to set up and test alerts";
  linkHint.append(guide, ".");
}
linkInput.addEventListener("focus", () => linkInput.select());

const followBox = mountFollowBox({
  getPlatform: () => platform,
  points: true, // this editor also shows redeemed channel point rewards
  onFollow: (event, { fromWatcher }) => {
    sendLive(event, true);
    if (fromWatcher) {
      seen.follow += 1;
      showSeen("follow");
    }
  },
  onRedeem: (event, { fromWatcher }) => {
    sendLive(event, true);
    if (fromWatcher) {
      seen.redeem += 1;
      showSeen("redeem");
    }
  },
  onChanged: () => refreshLink(),
});

/** Shows what belongs to the chosen place you stream (its test buttons, its sections, its counters) and hides the rest. */
function showPlatform() {
  for (const node of document.querySelectorAll("[data-platform]")) node.hidden = !node.dataset.platform.split(" ").includes(platform);
  followBox.sync();
}

source.onChange(() => {
  if (source.platform !== platform) { platform = source.platform; showPlatform(); }
  savePlatformPref({
    platform: source.platform,
    tiktok: source.platform === "tiktok" || source.platform === "both" ? source.channel : undefined,
    twitch: source.platform === "twitch" ? source.channel : source.platform === "both" ? source.twitchChannel : undefined,
  });
  refreshLink();
  save();
});
showPlatform();

function save() {
  try { localStorage.setItem(STORE, JSON.stringify({ settings, channel: source.channel, twitch: source.twitchChannel, platform, canvas })); } catch { /* storage can be blocked; the editor still works */ }
}

// ── The preview itself ───────────────────────────────────────────────────────────────────────────────────────────
$("backdrop").addEventListener("change", (event) => { $("preview").dataset.back = event.target.value; });
// The preview is a true copy of the page your streaming app will show (a vertical LIVE is 1080 x 1920), shrunk to fit the panel, so
// sizes, distances and wrapping are exactly what you will get.
const CANVASES = { vertical: [1080, 1920], landscape: [1920, 1080], square: [1080, 1080] };
let canvas = CANVASES[saved?.canvas] ? saved.canvas : platform === "twitch" ? "landscape" : "vertical";
let sizeGuide = null;
function fit() {
  const [w, h] = CANVASES[canvas];
  const room = $("stage").getBoundingClientRect();
  const k = Math.max(0.05, Math.min(room.width / w, room.height / h));
  const host = $("alerts");
  host.style.width = w + "px";
  host.style.height = h + "px";
  host.style.transform = `translate(-50%, -50%) scale(${k.toFixed(4)})`;
}
const canvasControl = buildControl(
  { key: "canvas", type: "select", label: "Preview as", options: [{ id: "vertical", name: "Vertical LIVE, 1080 x 1920" }, { id: "landscape", name: "Landscape, 1920 x 1080" }, { id: "square", name: "Square, 1080 x 1080" }], hint: "Set your streaming app's source to the same size." },
  canvas,
  (value) => { canvas = value; fit(); sizeGuide?.sync(); save(); },
);
$("preview-canvas").append(canvasControl.row);
new ResizeObserver(fit).observe($("stage"));
fit();

sizeGuide = mountSizeGuide({
  mode: "scene",
  anchor: linkInput.closest(".linkfield"),
  copyBtn,
  getSize: () => {
    const [w, h] = CANVASES[canvas] ?? CANVASES.vertical;
    return {
      width: w,
      height: h,
      canvas,
      appHint: canvas === "landscape" || platform === "twitch" ? "obs" : "tiktok",
    };
  },
  onPreset: (preset) => {
    if (!CANVASES[preset.id]) return;
    canvas = preset.id;
    canvasControl.write(canvas);
    fit();
    save();
  },
});

fontsReady(generalFaces(settings), 900).then(paint);
paint();
refreshLink();
showSoundState();
