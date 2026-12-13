// Throne King LIVE mini-game overlay (TikTok LIVE & Twitch): pure settings and throne engine,
// testable in Node with no browser required.
//
// The top gifter / cheerer claims the crown. Anyone who beats the reigning total dethrones them
// with an animated celebration, confetti burst, and fanfare.

import { defineWidget, chipsOf, number, selectOf, text, toggle } from "./widget-settings.js";

export const THRONE_LAYOUTS = [
  ["royal", "Royal"],
  ["card", "Card"],
  ["glass", "Glass"],
  ["neon", "Neon"],
];

export const THRONE_MODES = [
  ["cumulative", "Cumulative total (builds over the stream)"],
  ["single", "Single biggest drop (one gift / cheer)"],
];

export const THRONE_SOUNDS = [
  ["fanfare", "Fanfare"],
  ["levelup", "Level Up"],
  ["sparkle", "Sparkle"],
  ["chime", "Chime"],
  ["coin", "Coin"],
  ["none", "Silent"],
];

export const THRONE = defineWidget({
  defaults: {
    title: "Throne King",
    crownLabel: "Reigning Monarch",
    unitLabel: "pts",
    layout: "royal",
    mode: "cumulative",
    minDiamonds: 10,
    subValue: 500,
    showChallenger: true,
    showReignTime: true,
    dethroneSound: "fanfare",
    confetti: true,
    hideWhenEmpty: false,
    command: "!throne",
    keep: true,
  },
  controls: [
    { section: "options", ...text("title", "Overlay title", 40, "Shown in the top badge (e.g. Throne King or Crown Battle).") },
    { section: "options", ...text("crownLabel", "Monarch subtitle", 36, "Label above the reigning viewer's name.") },
    { section: "options", ...text("unitLabel", "Score unit", 16, "Shown next to the score (e.g. diamonds, pts, or coins).") },
    { section: "options", ...chipsOf("layout", "Throne style", THRONE_LAYOUTS) },
    { section: "options", ...selectOf("mode", "How the crown is won", THRONE_MODES) },
    { section: "options", ...number("minDiamonds", "Minimum gift / bits to claim", 1, 100000, { hint: "Gifts or cheers smaller than this are ignored." }) },
    { section: "options", ...number("subValue", "Points per Twitch sub / gifted sub", 50, 10000, { hint: "Used on Twitch or Both mode so subs compete fairly alongside gifts and bits." }) },
    { section: "options", ...toggle("showChallenger", "Show “Beat X to dethrone” bar") },
    { section: "options", ...toggle("showReignTime", "Show live reign clock") },
    { section: "options", ...selectOf("dethroneSound", "Dethrone sound", THRONE_SOUNDS) },
    { section: "options", ...toggle("confetti", "Dethrone confetti burst") },
    { section: "options", ...toggle("hideWhenEmpty", "Hide until someone claims the throne") },
    { section: "options", ...text("command", "Host & mod chat command", 20, "Host or mods can type !throne reset to clear the throne.") },
    { section: "options", ...toggle("keep", "Remember the reigning king on reload") },
  ],
});

const clean = (v, max = 60) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function thronePrefix(settings) {
  const raw = String(settings?.command ?? "!throne").trim().toLowerCase().replace(/\s+/g, "");
  const word = raw.replace(/^[!！]+/, "").replace(/[^a-z0-9_-]/g, "").slice(0, 18);
  return `!${word || "throne"}`;
}

export function parseThroneCommand(line, settings) {
  const textLine = clean(line, 100).toLowerCase().replace(/^！/, "!");
  const prefix = thronePrefix(settings);
  if (!textLine.startsWith(prefix)) return null;
  const after = textLine.slice(prefix.length);
  if (after && !after.startsWith(" ")) return null;
  const sub = after.trim().split(/\s+/)[0] || "";
  if (sub === "reset" || sub === "clear") return "reset";
  return null;
}

/** Extract score points from a normalized TikTok or Twitch alert event. */
export function eventScore(ev, settings) {
  if (!ev || typeof ev !== "object") return 0;
  if (ev.kind === "gift") {
    const total = Number(ev.total);
    if (Number.isFinite(total) && total > 0) return Math.round(total);
    const d = Math.max(0, Number(ev.diamonds) || 0);
    const c = Math.max(1, Number(ev.count) || 1);
    return Math.round(d * c);
  }
  if (ev.kind === "bits") {
    return Math.max(0, Math.round(Number(ev.count) || Number(ev.bits) || 0));
  }
  if (ev.kind === "sub" || ev.kind === "subgift") {
    const qty = Math.max(1, Math.round(Number(ev.count) || 1));
    const per = Math.max(1, Math.round(Number(settings?.subValue) || 500));
    return qty * per;
  }
  return 0;
}

const SAMPLE_DROPS = [
  { user: "mochi_bun", name: "Mochi Bun", gift: "Doughnut", score: 120 },
  { user: "pond_pal", name: "Pond Pal", gift: "Corgi", score: 299 },
  { user: "star_pixel", name: "Star Pixel", gift: "Money Gun", score: 500 },
  { user: "boba_kat", name: "Boba Kat", gift: "Galaxy", score: 1000 },
  { user: "sunny_dew", name: "Sunny Dew", gift: "Whale Diving", score: 2150 },
];

export class ThroneEngine {
  constructor(settings, { onChange, onDethrone, now = () => Date.now() } = {}) {
    this.settings = THRONE.sanitize(settings);
    this.onChange = onChange ?? (() => {});
    this.onDethrone = onDethrone ?? (() => {});
    this.now = now;
    this.scores = new Map(); // userKey -> { userKey, name, avatar, score, lastGift, updatedAt }
    this.king = null; // { userKey, name, avatar, score, claimedAt, lastGift }
    this.lastDethrone = null; // { kingName, prevName, at }
    this.dethroneCount = 0;
    this._sampleIdx = 0;
  }

  setSettings(next) {
    this.settings = THRONE.sanitize(next);
    this._emit();
  }

  _ranked() {
    return [...this.scores.values()].sort((a, b) => b.score - a.score || a.updatedAt - b.updatedAt);
  }

  get snapshot() {
    const ranked = this._ranked();
    const challenger = this.king
      ? ranked.find((r) => r.userKey !== this.king.userKey) || null
      : null;
    const reignSec = this.king ? Math.max(0, Math.floor((this.now() - this.king.claimedAt) / 1000)) : 0;
    return {
      king: this.king ? { ...this.king } : null,
      challenger: challenger ? { ...challenger } : null,
      neededToDethrone: this.king ? this.king.score + 1 : Math.max(1, this.settings.minDiamonds || 1),
      reignSec,
      dethroneCount: this.dethroneCount,
      lastDethrone: this.lastDethrone ? { ...this.lastDethrone } : null,
      contenders: ranked.length,
    };
  }

  _emit() {
    this.onChange(this.snapshot);
  }

  tick() {
    if (this.king && this.settings.showReignTime) this._emit();
  }

  reset() {
    this.scores.clear();
    this.king = null;
    this.lastDethrone = null;
    this.dethroneCount = 0;
    this._sampleIdx = 0;
    this._emit();
    return true;
  }

  addChat(msg) {
    if (!msg || typeof msg !== "object") return null;
    const cmd = parseThroneCommand(msg.text, this.settings);
    if (cmd === "reset" && (msg.host || msg.broadcaster || msg.mod)) {
      this.reset();
      return { action: "reset" };
    }
    return null;
  }

  /** Record a viewer's gift/bits/sub contribution. Returns { dethroned, king, score } or null. */
  addDrop({ user, name, avatar = "", score = 0, label = "" }) {
    const pts = Math.round(Number(score) || 0);
    const min = Math.max(1, Number(this.settings.minDiamonds) || 1);
    if (pts < min) return null;

    const cleanName = clean(name || user, 60);
    const key = clean(user || cleanName, 80).toLowerCase();
    if (!key || !cleanName) return null;

    const existing = this.scores.get(key);
    const nextScore = this.settings.mode === "single"
      ? Math.max(existing?.score || 0, pts)
      : (existing?.score || 0) + pts;

    const rec = {
      userKey: key,
      name: cleanName,
      avatar: String(avatar || existing?.avatar || ""),
      score: nextScore,
      lastGift: clean(label, 40) || existing?.lastGift || "",
      updatedAt: this.now(),
    };
    this.scores.set(key, rec);

    let dethroned = false;
    let previousKing = null;
    if (!this.king) {
      this.king = { ...rec, claimedAt: this.now() };
      dethroned = true;
      this.dethroneCount += 1;
      this.lastDethrone = { kingName: rec.name, prevName: "", at: this.now() };
    } else if (this.king.userKey === key) {
      // Reigning king defends / extends their lead
      this.king = { ...this.king, name: rec.name, avatar: rec.avatar, score: rec.score, lastGift: rec.lastGift };
    } else if (rec.score > this.king.score) {
      previousKing = { ...this.king };
      this.king = { ...rec, claimedAt: this.now() };
      dethroned = true;
      this.dethroneCount += 1;
      this.lastDethrone = { kingName: rec.name, prevName: previousKing.name, at: this.now() };
    }

    this._emit();
    if (dethroned) {
      this.onDethrone({ king: { ...this.king }, previousKing });
    }
    return { dethroned, king: { ...this.king }, score: rec.score };
  }

  addEvent(ev) {
    if (!ev || typeof ev !== "object") return null;
    if (!["gift", "bits", "sub", "subgift"].includes(ev.kind)) return null;
    const pts = eventScore(ev, this.settings);
    if (pts <= 0) return null;
    const label = ev.gift || (ev.kind === "bits" ? `${ev.count} Bits` : ev.kind === "subgift" ? "Gifted Sub" : "Sub");
    return this.addDrop({
      user: ev.user || ev.name,
      name: ev.name || ev.user,
      avatar: ev.avatar || "",
      score: pts,
      label,
    });
  }

  /** Trigger a guaranteed sample dethrone for editor testing / demo loop. */
  simulateDethrone() {
    const sample = SAMPLE_DROPS[this._sampleIdx % SAMPLE_DROPS.length];
    this._sampleIdx += 1;
    const targetScore = this.king ? Math.max(sample.score, this.king.score + 150) : Math.max(sample.score, this.settings.minDiamonds || 10);
    const suffix = this._sampleIdx > SAMPLE_DROPS.length ? ` ${Math.ceil(this._sampleIdx / SAMPLE_DROPS.length)}` : "";
    return this.addDrop({
      user: `${sample.user}${suffix ? "_" + suffix.trim() : ""}`,
      name: `${sample.name}${suffix}`,
      score: targetScore,
      label: sample.gift,
    });
  }

  exportState() {
    return {
      v: 1,
      king: this.king ? { ...this.king } : null,
      dethroneCount: this.dethroneCount,
      scores: this._ranked().slice(0, 50),
    };
  }

  restoreState(saved) {
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.scores)) return false;
    this.scores.clear();
    for (const raw of saved.scores.slice(0, 50)) {
      const name = clean(raw?.name, 60);
      const userKey = clean(raw?.userKey || name, 80).toLowerCase();
      const score = Math.max(0, Math.round(Number(raw?.score) || 0));
      if (!name || !userKey || score <= 0) continue;
      this.scores.set(userKey, {
        userKey,
        name,
        avatar: typeof raw.avatar === "string" ? raw.avatar.slice(0, 600) : "",
        score,
        lastGift: clean(raw?.lastGift, 40),
        updatedAt: Number(raw?.updatedAt) || this.now(),
      });
    }
    this.king = saved.king && saved.king.name
      ? {
          userKey: clean(saved.king.userKey || saved.king.name, 80).toLowerCase(),
          name: clean(saved.king.name, 60),
          avatar: typeof saved.king.avatar === "string" ? saved.king.avatar.slice(0, 600) : "",
          score: Math.max(1, Math.round(Number(saved.king.score) || 1)),
          claimedAt: Number(saved.king.claimedAt) || this.now(),
          lastGift: clean(saved.king.lastGift, 40),
        }
      : null;
    this.dethroneCount = Math.max(0, Math.round(Number(saved.dethroneCount) || 0));
    this._emit();
    return true;
  }
}
