// Alerts are plain data, like chat looks: one list of options builds the editor, checks anything that arrives (saved in the browser, or in
// a link), and writes the link. Everything here is pure, so it is tested without a page.

import { HEX, inkFor, rgba } from "./color.js";
import { FONTS } from "./settings.js";
import { SEASONAL_NAMES } from "./seasonal-looks.js";
import { DECOS } from "./decor.js";

/** An uploaded file is named by 16 random characters (made by the Worker); "" means none. */
export const MEDIA_ID = /^[A-Za-z0-9_-]{16}$/;
export const mediaUrl = (id) => `/api/media/${id}`;

export const KINDS = ["follow", "gift", "share", "box", "sub", "subgift", "bits", "raid", "redeem"];
export const KIND_NAMES = { follow: "Follow", gift: "Gift", share: "Share", box: "Treasure box", sub: "Sub", subgift: "Gifted subs", bits: "Bits", raid: "Raid", redeem: "Channel points" };
/** Which kinds each place you stream can send. TikTok's come from the relay; Twitch's arrive in Twitch's public chat connection, with no login. */
export const PLATFORM_KINDS = { tiktok: ["follow", "gift", "share", "box"], twitch: ["follow", "sub", "subgift", "bits", "raid", "redeem"] };
/** The Twitch kinds that arrive in Twitch's public chat connection. Follows and redeemed channel point rewards are not among them: Twitch gives those only to the logged-in streamer (see worker/follows.mjs). */
export const TWITCH_CHAT_KINDS = ["sub", "subgift", "bits", "raid"];

/** The sounds, by id. The sounds themselves are made in sounds.js. */
export const SOUNDS = [
  { id: "none", name: "No sound" },
  { id: "chime", name: "Chime" },
  { id: "pop", name: "Pop" },
  { id: "bell", name: "Bell" },
  { id: "sparkle", name: "Sparkle" },
  { id: "levelup", name: "Level up" },
  { id: "coin", name: "Coin" },
  { id: "boop", name: "Boop" },
  { id: "bubble", name: "Bubble" },
  { id: "fanfare", name: "Fanfare" },
];

export const FX = [
  { id: "none", name: "None" },
  { id: "hearts", name: "Hearts" },
  { id: "sparkles", name: "Sparkles" },
  { id: "confetti", name: "Confetti" },
  { id: "bubbles", name: "Bubbles" },
];

/** The starting looks. A look sets only these settings. */
const solid = (looks) => Object.fromEntries(Object.entries(looks).map(([id, look]) => [id, { bgAlpha: 100, ...look }])); // a look that does not say how solid its card is has a solid one
export const LOOKS = solid({
  sticker: { font: "Baloo 2", size: 40, text: "#2b1d00", accent: "#ffd23f", pop: "#d93a78", bg: "#fff6d6", border: 3, radius: 22, shadow: "hard" },
  matcha: { font: "Fredoka", size: 40, text: "#33432a", accent: "#8dae5f", pop: "#c4572f", bg: "#f5f0e1", border: 2, radius: 28, shadow: "soft" },
  night: { font: "Plus Jakarta Sans", size: 36, text: "#f4f6fa", accent: "#9db4ff", pop: "#ffd166", bg: "#10131a", border: 2, radius: 18, shadow: "glow" },
  bubblegum: { font: "Bricolage Grotesque", size: 40, text: "#fff0fa", accent: "#ff5fc8", pop: "#58f0ff", bg: "#1a0a1f", border: 2, radius: 16, shadow: "glow" },
  arcade: { font: "Press Start 2P", size: 24, text: "#e8f6ff", accent: "#59ffa0", pop: "#ffd23f", bg: "#101a2e", border: 3, radius: 0, shadow: "hard" },
  // the clean ones: no card to look at, or a quiet one. White words get a soft shadow by themselves when the card is mostly see-through (see alertVars).
  minimal: { font: "Geist", size: 34, text: "#ffffff", accent: "#ffffff", pop: "#9ee7ff", bg: "#000000", bgAlpha: 0, border: 0, radius: 0, shadow: "none" },
  glass: { font: "Geist", size: 32, text: "#ffffff", accent: "#ffffff", pop: "#9ee7ff", bg: "#0b0f17", bgAlpha: 55, border: 1, radius: 14, shadow: "none" },
  paper: { font: "Geist", size: 32, text: "#14161a", accent: "#14161a", pop: "#d6336c", bg: "#ffffff", bgAlpha: 92, border: 0, radius: 10, shadow: "soft" },
});
export const LOOK_NAMES = { sticker: "Sticker", matcha: "Matcha", night: "Night", bubblegum: "Bubblegum", arcade: "Arcade", minimal: "Minimal", glass: "Glass", paper: "Paper" };
export const LOOK_KEYS = Object.keys(LOOKS.sticker);

/**
 * Seasonal looks for the alert cards (the same moods as the chat's seasonal looks, in the colors and sizes an alert card uses, and with the season's pictures). The editors offer a season's looks
 * first while it lasts (see season.js); every one is understood all year, so a link that names one, or an overlay saved with one, keeps working.
 */
const SEASONAL_RAW = {
  halloween: {
    pumpkin: { font: "Baloo 2", size: 40, text: "#fff3e0", accent: "#ff8a1f", pop: "#b6ff5a", bg: "#1c0f06", border: 4, radius: 24, shadow: "hard", deco: "halloween" },
    ghost: { font: "Fredoka", size: 40, text: "#2a2350", accent: "#b9a8ff", pop: "#7a4dff", bg: "#f4f0ff", border: 3, radius: 32, shadow: "glow", deco: "halloween" },
    witch: { font: "Bricolage Grotesque", size: 38, text: "#f3e8ff", accent: "#7dff4a", pop: "#ff7a1a", bg: "#1b0b33", border: 3, radius: 16, shadow: "glow", deco: "halloween" },
    bloodmoon: { font: "Space Grotesk", size: 36, text: "#f4f1f6", accent: "#ff3b4a", pop: "#ffd166", bg: "#08070d", border: 3, radius: 6, shadow: "hard", deco: "halloween" },
  },
  christmas: {
    candycane: { font: "Baloo 2", size: 40, text: "#ffffff", accent: "#ffffff", pop: "#ffe27a", bg: "#c0152f", border: 4, radius: 26, shadow: "hard", deco: "christmas" },
    pine: { font: "Plus Jakarta Sans", size: 36, text: "#fff8e7", accent: "#ffd24a", pop: "#ff6a78", bg: "#0f3d2a", border: 3, radius: 20, shadow: "soft", deco: "christmas" },
    snowfall: { font: "Fredoka", size: 40, text: "#ffffff", accent: "#8fd8ff", pop: "#ffd24a", bg: "#0b2540", border: 3, radius: 32, shadow: "glow", deco: "christmas" },
    cozy: { font: "Baloo 2", size: 40, text: "#3a1d12", accent: "#c1272d", pop: "#1f7a4d", bg: "#fff4e0", border: 4, radius: 20, shadow: "hard", deco: "christmas" },
  },
};
export const SEASONAL_LOOKS = Object.fromEntries(Object.entries(SEASONAL_RAW).map(([season, looks]) => [season, solid(looks)])); // (a season's look is solid too, so choosing one resets a see-through card like every other look)
/** Every seasonal look by its id, whatever the season. */
export const SEASON_LOOKS = Object.assign({}, ...Object.values(SEASONAL_LOOKS));
const ANY_LOOKS = { ...LOOKS, ...SEASON_LOOKS };

/** The starting looks an alert editor offers in a season (null: between seasons): that season's first, then the usual ones. Each is { id, name, look, season? }. */
export const looksFor = (season) => [
  ...Object.entries(Object.prototype.hasOwnProperty.call(SEASONAL_LOOKS, season) ? SEASONAL_LOOKS[season] : {}).map(([id, look]) => ({ id, name: SEASONAL_NAMES[id], look, season })),
  ...Object.keys(LOOKS).map((id) => ({ id, name: LOOK_NAMES[id], look: LOOKS[id] })),
];

const list = (...pairs) => pairs.map(([id, name]) => ({ id, name }));

/** The formats an alert card can come in (the "Card style" choice). Each is drawn by alerts.css; the colors, roundness and edge still apply to all of them. */
export const CARDS = list(["card", "Simple"], ["trading", "Trading card"], ["profile", "Profile card"], ["ticket", "Ticket"], ["polaroid", "Polaroid"], ["stack", "Card stack"], ["note", "Sticky note"], ["capsule", "Capsule"], ["banner", "Banner"], ["bubble", "Bubble"], ["neon", "Neon"], ["text", "Text only"]);
/** Card styles that work from a link but are not offered in the editor (the Matcha page offers them): a link that names one is believed. */
export const SECRET_CARDS = ["frogpond"];


/** What each placeholder in a text means, for the editor's hint and for filling a template. */
export const PLACEHOLDERS = ["name", "gift", "count", "diamonds", "total", "others", "reward", "cost", "input"];

export const DEFAULTS = {
  ...LOOKS.sticker,
  // the format of the card (see CARDS)
  card: "card",
  // little pictures on the card (a pack from decor.js); only the private Matcha editor offers them
  deco: "none",
  // how solid the card is: 100 is the card colour as it is, 0 shows nothing of it, so only the words (and the edge, if there is one) sit over the game
  bgAlpha: 100,
  // the space between letters, in pixels (negative pulls them closer)
  letterSpacing: 0,
  // text alignment: left, center or right
  align: "left",
  // where it sits
  vpos: "top", hpos: "center", offset: 8,
  // how it moves
  enter: "pop", leave: "fade", idle: "float", speed: 500,
  // how many, and how a crowd is handled
  maxShown: 2, maxWaiting: 8, merge: true,
  // sound, VIP tier spotlight, and pictures
  volume: 70, avatar: true, giftPicture: true, imageMode: "beside", vipSpotlight: true,
  // each kind
  followOn: true, followText: "{name} just followed!", followCrowd: "{name} and {others} others followed!", followSound: "chime", followTime: 4, followFx: "hearts", followImage: "", followMySound: "",
  giftOn: true, giftText: "{name} sent {gift} ×{count}", giftBigText: "{name} sent {gift} ×{count}!!", giftSound: "coin", giftTime: 5, giftFx: "confetti", giftMid: 100, giftBig: 1000, giftMin: 0, giftImage: "", giftMySound: "", giftBigImage: "", giftBigMySound: "",
  shareOn: true, shareText: "{name} shared the LIVE!", shareCrowd: "{name} and {others} others shared!", shareSound: "pop", shareTime: 4, shareFx: "sparkles", shareImage: "", shareMySound: "",
  boxOn: true, boxText: "{name} sent a treasure box!", boxSound: "fanfare", boxTime: 6, boxFx: "confetti", boxImage: "", boxMySound: "",
  // Twitch
  subOn: true, subText: "{name} subscribed!", resubText: "{name} resubscribed for {count} months!", subSound: "levelup", subTime: 5, subFx: "hearts", subImage: "", subMySound: "",
  subgiftOn: true, subgiftText: "{name} gifted {count} subs!", subgiftOneText: "{name} gifted a sub!", subgiftSound: "fanfare", subgiftTime: 6, subgiftFx: "confetti", subgiftImage: "", subgiftMySound: "", subgiftBigImage: "", subgiftBigMySound: "",
  bitsOn: true, bitsText: "{name} cheered {count} bits!", bitsBigText: "{name} cheered {count} bits!!", bitsSound: "coin", bitsTime: 5, bitsFx: "sparkles", bitsMin: 0, bitsMid: 100, bitsBig: 1000, bitsImage: "", bitsMySound: "", bitsBigImage: "", bitsBigMySound: "",
  raidOn: true, raidText: "{name} is raiding with {count} viewers!", raidSound: "fanfare", raidTime: 8, raidFx: "confetti", raidImage: "", raidMySound: "",
  redeemOn: true, redeemText: "{name} redeemed {reward}", redeemSound: "pop", redeemTime: 6, redeemFx: "sparkles", redeemImage: "", redeemMySound: "",
};

const text = (key, label, hint) => ({ key, type: "text", label, max: 80, hint });
const range = (key, label, min, max, step, unit, extra = {}) => ({ key, type: "range", label, min, max, step, unit, ...extra });
const toggle = (key, label, hint) => ({ key, type: "toggle", label, hint });
const select = (key, label, options, hint) => ({ key, type: "select", label, options, hint });
const chipsOf = (key, label, options) => ({ key, type: "chips", label, options });
const media = (key, label, what, hint) => ({ key, type: "media", media: what, label, hint });

/**
 * One entry per option. `section` says where the editor puts it: look, move, queue, or the kind it belongs to (follow, gift, share, box).
 */
export const CONTROLS = [
  // look
  { section: "look", ...chipsOf("card", "Card style", CARDS), hint: "The shape of the alert. Your colors, roundness and edge thickness still apply to every one." },
  // `secret`: the public editor does not show it, and strips it from a link or a saved setting; the overlay draws it from a link
  { section: "look", ...chipsOf("deco", "Pictures on the card", [{ id: "none", name: "None" }, ...DECOS.filter((d) => d.id !== "none").map((d) => ({ id: d.id, name: d.name, ...(d.season ? { season: d.season } : {}) }))]), hint: "Little pictures on any card style: a friend peeking over the top, a scene on a corner, sparkles.", secret: true },
  { section: "look", key: "accent", type: "color", label: "Accent color" },
  { section: "look", key: "bg", type: "color", label: "Card color" },
  { section: "look", ...range("bgAlpha", "Card opacity", 0, 100, 5, " %", { hint: "100 is a solid card. Lower it to let your game show through, and at 0 only the words are left. The edge and the shadow have their own settings below." }) },
  { section: "look", key: "text", type: "color", label: "Text color" },
  { section: "look", key: "pop", type: "color", label: "Highlight color", hint: "The color of the name and the gift." },
  { section: "look", key: "font", type: "select", label: "Font", options: Object.keys(FONTS).map((f) => ({ id: f, name: f })) },
  { section: "look", ...range("size", "Text size", 16, 96, 1, " px", { hint: "In pixels of the page your streaming app shows. A vertical LIVE is 1080 wide." }) },
  { section: "look", ...range("letterSpacing", "Letter spacing", -2, 10, 0.5, " px", { hint: "The space between letters. 0 is the font's own spacing; a little more reads easier from far away, a little less fits more in." }) },
  { section: "look", ...chipsOf("align", "Text alignment", list(["left", "Left"], ["center", "Center"], ["right", "Right"])) },
  { section: "look", ...range("radius", "Roundness", 0, 60, 1, " px") },
  { section: "look", ...range("border", "Edge thickness", 0, 12, 1, " px") },
  { section: "look", ...chipsOf("shadow", "Shadow", list(["none", "None"], ["soft", "Soft"], ["hard", "Hard"], ["glow", "Glow"])) },
  { section: "look", ...toggle("avatar", "Show the person's picture") },
  { section: "look", ...toggle("giftPicture", "Show the gift's picture") },
  { section: "look", ...toggle("vipSpotlight", "Golden VIP spotlight on big gifts, big cheers & sub bombs", "Shows a golden VIP badge and spotlight ring on tier-3 jackpot alerts.") },
  { section: "look", ...select("imageMode", "Where your own image goes", list(["beside", "Beside the words"], ["avatar", "In place of the person's picture"], ["sticker", "A big sticker on the corner"]), "Used when you upload an image for an alert below.") },
  // where and how it moves
  { section: "move", ...chipsOf("vpos", "Up and down", list(["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"])) },
  { section: "move", ...chipsOf("hpos", "Left and right", list(["left", "Left"], ["center", "Middle"], ["right", "Right"])) },
  { section: "move", ...range("offset", "Distance from the edge", 0, 40, 1, " %", { hint: "TikTok's own buttons cover the bottom and the right edge of a vertical LIVE." }) },
  { section: "move", ...select("enter", "How it arrives", list(["pop", "Pop"], ["bounce", "Bounce"], ["slide", "Slide in"], ["drop", "Drop down"], ["zoom", "Zoom"], ["fade", "Fade"])) },
  { section: "move", ...select("leave", "How it leaves", list(["fade", "Fade"], ["slide", "Slide away"], ["shrink", "Shrink"])) },
  { section: "move", ...select("idle", "While it shows", list(["none", "Still"], ["float", "Float"], ["wiggle", "Wiggle"], ["pulse", "Pulse"])) },
  { section: "move", ...range("speed", "Animation speed", 250, 1000, 50, " ms") },
  // the queue
  { section: "queue", ...range("maxShown", "Alerts at once", 1, 3, 1, "") },
  { section: "queue", ...range("maxWaiting", "Waiting in line", 1, 20, 1, "", { hint: "When more are waiting, the oldest follows and shares are dropped first. Gifts are kept longest." }) },
  { section: "queue", ...toggle("merge", "Join a crowd into one alert", "Many follows in a row become “Mochi and 5 others followed!”.") },
  { section: "queue", ...range("volume", "Volume", 0, 100, 5, " %") },
  // follow
  { section: "follow", ...toggle("followOn", "Show follows") },
  { section: "follow", ...text("followText", "Text") },
  { section: "follow", ...text("followCrowd", "Text for a crowd") },
  { section: "follow", ...select("followSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "follow", ...select("followFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "follow", ...range("followTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "follow", ...media("followImage", "Your own image or GIF", "image") },
  { section: "follow", ...media("followMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  // gift
  { section: "gift", ...toggle("giftOn", "Show gifts") },
  { section: "gift", ...text("giftText", "Text") },
  { section: "gift", ...text("giftBigText", "Text for a big gift") },
  { section: "gift", ...select("giftSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "gift", ...select("giftFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "gift", ...range("giftTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "gift", ...media("giftImage", "Your own image or GIF", "image") },
  { section: "gift", ...media("giftMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  { section: "gift", ...media("giftBigImage", "Your own image for a big gift", "image", "Used for big gifts instead of the one above.") },
  { section: "gift", ...media("giftBigMySound", "Your own sound for a big gift", "sound", "Used for big gifts instead of the one above.") },
  { section: "gift", ...range("giftMin", "Smallest gift to show", 0, 1000, 1, " diamonds", { zero: "every gift" }) },
  { section: "gift", ...range("giftMid", "A medium gift is at least", 1, 5000, 1, " diamonds", { hint: "Medium gifts stay longer, get a bigger effect and a higher sound." }) },
  { section: "gift", ...range("giftBig", "A big gift is at least", 1, 50000, 1, " diamonds", { hint: "Big gifts get the biggest effect, the longest time and the big-gift text." }) },
  // share
  { section: "share", ...toggle("shareOn", "Show shares") },
  { section: "share", ...text("shareText", "Text") },
  { section: "share", ...text("shareCrowd", "Text for a crowd") },
  { section: "share", ...select("shareSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "share", ...select("shareFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "share", ...range("shareTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "share", ...media("shareImage", "Your own image or GIF", "image") },
  { section: "share", ...media("shareMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  // treasure box
  { section: "box", ...toggle("boxOn", "Show treasure boxes", "A box a viewer pays for and leaves in your LIVE for others to open. TikTok’s own boxes are left out.") },
  { section: "box", ...text("boxText", "Text", "{diamonds} is the number TikTok gives for what is inside.") },
  { section: "box", ...select("boxSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "box", ...select("boxFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "box", ...range("boxTime", "Seconds on screen", 2, 15, 1, " s", { hint: "A box worth as much as your medium or big gift stays longer and gets a bigger effect." }) },
  { section: "box", ...media("boxImage", "Your own image or GIF", "image") },
  { section: "box", ...media("boxMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  // sub
  { section: "sub", ...toggle("subOn", "Show new subs and resubs") },
  { section: "sub", ...text("subText", "Text for a new sub") },
  { section: "sub", ...text("resubText", "Text for a resub", "{count} is how many months in a row.") },
  { section: "sub", ...select("subSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "sub", ...select("subFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "sub", ...range("subTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "sub", ...media("subImage", "Your own image or GIF", "image") },
  { section: "sub", ...media("subMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  // gifted subs
  { section: "subgift", ...toggle("subgiftOn", "Show gifted subs") },
  { section: "subgift", ...text("subgiftText", "Text", "{count} is how many subs they gave. A whole batch is one alert.") },
  { section: "subgift", ...text("subgiftOneText", "Text for a single sub") },
  { section: "subgift", ...select("subgiftSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "subgift", ...select("subgiftFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "subgift", ...range("subgiftTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "subgift", ...media("subgiftImage", "Your own image or GIF", "image") },
  { section: "subgift", ...media("subgiftMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  { section: "subgift", ...media("subgiftBigImage", "Your own image for 20+ gifted subs", "image", "Used for big sub bombs instead of the one above.") },
  { section: "subgift", ...media("subgiftBigMySound", "Your own sound for 20+ gifted subs", "sound", "Used for big sub bombs instead of the one above.") },
  // bits
  { section: "bits", ...toggle("bitsOn", "Show bits") },
  { section: "bits", ...text("bitsText", "Text") },
  { section: "bits", ...text("bitsBigText", "Text for a big cheer") },
  { section: "bits", ...select("bitsSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "bits", ...select("bitsFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "bits", ...range("bitsTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "bits", ...media("bitsImage", "Your own image or GIF", "image") },
  { section: "bits", ...media("bitsMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  { section: "bits", ...media("bitsBigImage", "Your own image for a big cheer", "image", "Used for big cheers instead of the one above.") },
  { section: "bits", ...media("bitsBigMySound", "Your own sound for a big cheer", "sound", "Used for big cheers instead of the one above.") },
  { section: "bits", ...range("bitsMin", "Smallest cheer to show", 0, 1000, 1, " bits", { zero: "every cheer" }) },
  { section: "bits", ...range("bitsMid", "A medium cheer is at least", 1, 5000, 1, " bits", { hint: "Medium cheers stay longer and get a bigger effect." }) },
  { section: "bits", ...range("bitsBig", "A big cheer is at least", 1, 50000, 1, " bits", { hint: "Big cheers get the biggest effect, the longest time and the big-cheer text." }) },
  // raid
  { section: "raid", ...toggle("raidOn", "Show raids") },
  { section: "raid", ...text("raidText", "Text", "{count} is how many viewers came with them.") },
  { section: "raid", ...select("raidSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "raid", ...select("raidFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "raid", ...range("raidTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "raid", ...media("raidImage", "Your own image or GIF", "image") },
  { section: "raid", ...media("raidMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
  // channel points (Twitch rewards a viewer redeems)
  { section: "redeem", ...toggle("redeemOn", "Show redeemed rewards") },
  { section: "redeem", ...text("redeemText", "Text", "{reward} is the reward's name, {cost} what it cost in channel points, and {input} the words the viewer typed (if the reward asks for them).") },
  { section: "redeem", ...select("redeemSound", "Sound", SOUNDS.map(({ id, name }) => [id, name])) },
  { section: "redeem", ...select("redeemFx", "Effect", FX.map(({ id, name }) => [id, name])) },
  { section: "redeem", ...range("redeemTime", "Seconds on screen", 2, 15, 1, " s") },
  { section: "redeem", ...media("redeemImage", "Your own image or GIF", "image") },
  { section: "redeem", ...media("redeemMySound", "Your own sound", "sound", "Plays instead of the sound above.") },
].map((c) => (Array.isArray(c.options) && Array.isArray(c.options[0]) ? { ...c, options: list(...c.options) } : c));

const byKey = Object.fromEntries(CONTROLS.map((c) => [c.key, c]));

/** One value, checked against its control. Returns undefined if it isn't acceptable. */
export function coerce(control, value) {
  if (control.type === "color") return typeof value === "string" && HEX.test(value) ? value.toLowerCase() : undefined;
  if (control.type === "range") {
    const n = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
    return Number.isFinite(n) ? Math.min(control.max, Math.max(control.min, Math.round(n / control.step) * control.step)) : undefined;
  }
  if (control.type === "toggle") return typeof value === "boolean" ? value : undefined;
  if (control.type === "media") return value === "" || (typeof value === "string" && MEDIA_ID.test(value)) ? value : undefined;
  if (control.type === "text") {
    if (typeof value !== "string") return undefined;
    return value.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, control.max);
  }
  if (control.key === "card" && SECRET_CARDS.includes(value)) return value;
  return control.options.some((o) => o.id === value) ? value : undefined;
}

/** Anything that comes in (saved in the browser, or in a link) goes through here first. Unknown keys and bad values are dropped. */
export function sanitize(raw) {
  const out = { ...DEFAULTS };
  if (!raw || typeof raw !== "object") return out;
  for (const control of CONTROLS) {
    const value = coerce(control, raw[control.key]);
    if (value !== undefined) out[control.key] = value;
  }
  // A medium gift can't be bigger than a big one, nor a medium cheer than a big one.
  if (out.giftMid > out.giftBig) out.giftMid = out.giftBig;
  if (out.bitsMid > out.bitsBig) out.bitsMid = out.bitsBig;
  return out;
}

/** A link's query -> raw settings. `look=night` (or any starting look) sets the base; individual settings win over it. */
export function fromParams(params) {
  const raw = {};
  const asked = params.get("look");
  if (Object.prototype.hasOwnProperty.call(ANY_LOOKS, asked)) Object.assign(raw, ANY_LOOKS[asked]);
  for (const control of CONTROLS) {
    if (!params.has(control.key)) continue;
    const value = params.get(control.key);
    raw[control.key] = control.type === "toggle" ? value === "1" : control.type === "range" ? Number(value) : value;
  }
  return raw;
}

/** Settings -> the part of a link that differs from the defaults, in a fixed order. */
export function toParams(settings, params = new URLSearchParams()) {
  for (const control of CONTROLS) {
    const value = settings[control.key];
    if (value === DEFAULTS[control.key]) continue;
    params.set(control.key, typeof value === "boolean" ? (value ? "1" : "0") : String(value));
  }
  return params;
}

/** The address a streamer pastes into their streaming app. `base` is the alerts overlay page's address; `platform` is "tiktok", "twitch", or "both"; `both` carries `{ tiktok, twitch }`; `follows` is the post box code for Twitch follows. */
export function alertsUrl(base, { channel = "", settings = DEFAULTS, platform = "tiktok", both = null, follows = "" } = {}) {
  const params = new URLSearchParams();
  if (both?.tiktok && both?.twitch) {
    params.set("tiktok", both.tiktok);
    params.set("twitch", both.twitch);
    if (/^[A-Za-z0-9_-]{16}$/.test(follows)) params.set("follows", follows);
  } else if (channel) {
    params.set("channel", channel);
    params.set("platform", platform === "twitch" ? "twitch" : "tiktok");
    // The code of the post box that the streamer's Twitch follows page fills (only a Twitch or Both link has one).
    if (platform === "twitch" && /^[A-Za-z0-9_-]{16}$/.test(follows)) params.set("follows", follows);
  }
  return base + "?" + toParams(settings, params);
}

/** The name of the starting look these settings still match exactly, or null once they've been changed. */
export const currentLook = (settings) => Object.keys(ANY_LOOKS).find((id) => LOOK_KEYS.every((k) => settings[k] === ANY_LOOKS[id][k])) ?? null;

/** The overlay's look as CSS variables (plain colors, so even an old browser draws them). */
export function alertVars(s) {
  const shadows = { none: "none", soft: "0 6px 14px -6px rgba(0,0,0,.55)", hard: `5px 5px 0 ${s.accent}`, glow: `0 0 18px -2px ${s.accent}` };
  return {
    "--a-font": FONTS[s.font],
    "--a-size": s.size + "px",
    "--a-letter": s.letterSpacing + "px",
    "--a-text": s.text,
    "--a-accent": s.accent,
    "--a-accent-ink": inkFor(s.accent),
    "--a-pop": s.pop,
    "--a-pop-ink": inkFor(s.pop),
    "--a-bg": s.bgAlpha < 100 ? rgba(s.bg, s.bgAlpha / 100) : s.bg,
    // words with little or no card behind them need something to read against: a soft dark shadow, only then
    "--a-ts": s.bgAlpha <= 40 ? "0 1px 4px rgba(0,0,0,.7), 0 0 2px rgba(0,0,0,.5)" : "none",
    "--a-border": s.border + "px",
    "--a-radius": s.radius + "px",
    "--a-shadow": shadows[s.shadow],
    "--a-speed": s.speed + "ms",
    "--a-offset": s.offset + "%",
    "--a-align": s.align || "left",
  };
}

export { byKey as CONTROL_BY_KEY };

/** The pack ids of the seasons ("halloween", "christmas"). */
export const SEASONAL_DECO_IDS = DECOS.filter((d) => d.season).map((d) => d.id);
/**
 * The pictures choice as the public editors offer it: none, or a season's pack (shown only in its season, or while chosen: see ui.js). The other packs stay private to
 * the Matcha editor, which keeps using the full control.
 */
export const publicDecoControl = (control) => ({
  ...control,
  secret: false,
  label: "Seasonal pictures",
  options: control.options.filter((o) => o.id === "none" || o.season),
  hint: "Little pictures from the season you are in (Halloween, Christmas): a friend peeking over the edge, a scene on a corner, sparkles. A seasonal look turns them on; here you can turn them off.",
});
