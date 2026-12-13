// Live Chat Polls overlay (TikTok LIVE & Twitch): pure settings and voting engine,
// testable in Node with no browser required.
//
// Viewers vote right in chat (!1–!4, 1–4, or option keywords).
// Host or moderators can run !poll start | close | reset directly in chat.

import { defineWidget, chipsOf, list, parseList, range, selectOf, text, toggle } from "./widget-settings.js";

export const POLL_LAYOUTS = [
  ["card", "Card"],
  ["bar", "Compact"],
  ["glass", "Glass"],
  ["neon", "Neon"],
];

export const POLL_VOTE_STYLES = [
  ["number", "Numbers (!1–!4 or 1–4)"],
  ["word", "Numbers or option words"],
];

export const POLL_SOUNDS = [
  ["chime", "Chime"],
  ["sparkle", "Sparkle"],
  ["levelup", "Level Up"],
  ["fanfare", "Fanfare"],
  ["none", "Silent"],
];

export const POLL = defineWidget({
  defaults: {
    question: "What should we play next?",
    options: "Valorant, Cozy Indie, Just Chatting, Viewer Games",
    layout: "card",
    voteStyle: "word",
    durationSec: 60,
    allowChange: true,
    subWeight: 1,
    showPercent: true,
    winSound: "chime",
    hideWhenIdle: false,
    command: "!poll",
    keep: true,
  },
  controls: [
    { section: "options", ...text("question", "Poll question", 72, "Shown at the top of the poll overlay.") },
    {
      section: "options",
      ...list("options", "Poll choices (2–4)", {
        max: 180,
        minItems: 2,
        maxItems: 4,
        itemMax: 36,
        itemLabel: "Choice",
        placeholder: "Choice name",
        addLabel: "+ Add choice",
        presets: [
          { name: "Next game", items: ["Valorant", "Cozy Indie", "Just Chatting", "Viewer Games"] },
          { name: "Yes / No", items: ["Yes!", "No way"] },
          { name: "Rate the play", items: ["10/10 Clutch", "Lucky", "Needs practice"] },
        ],
      }),
    },
    { section: "options", ...chipsOf("layout", "Card style", POLL_LAYOUTS) },
    { section: "options", ...selectOf("voteStyle", "How viewers vote", POLL_VOTE_STYLES) },
    { section: "options", ...range("durationSec", "Auto-close timer (0 = manual)", 0, 300, 15, "s", { hint: "Set to 0s to keep the poll open until you close it manually." }) },
    { section: "options", ...toggle("allowChange", "Allow viewers to switch votes", "Off locks each viewer's very first vote.") },
    { section: "options", ...range("subWeight", "Sub / VIP / gifter vote weight", 1, 3, 1, "x", { hint: "1x gives every viewer one equal vote." }) },
    { section: "options", ...toggle("showPercent", "Show percentages & counts") },
    { section: "options", ...selectOf("winSound", "Poll close sound", POLL_SOUNDS) },
    { section: "options", ...toggle("hideWhenIdle", "Hide when closed with 0 votes") },
    { section: "options", ...text("command", "Host & mod chat command", 20, "Host or mods can type !poll start, !poll close, or !poll reset.") },
    { section: "options", ...toggle("keep", "Remember votes on reload") },
  ],
});

const clean = (v, max = 80) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function pollOptions(settings) {
  const parsed = parseList(settings?.options, { maxItems: 4, itemMax: 36 });
  if (parsed.length >= 2) return parsed;
  if (parsed.length === 1) return [parsed[0], "Option 2"];
  return ["Option 1", "Option 2"];
}

export function pollPrefix(settings) {
  const raw = String(settings?.command ?? "!poll").trim().toLowerCase().replace(/\s+/g, "");
  const word = raw.replace(/^[!！]+/, "").replace(/[^a-z0-9_-]/g, "").slice(0, 18);
  return `!${word || "poll"}`;
}

export function parsePollCommand(line, settings) {
  const textLine = clean(line, 120).toLowerCase().replace(/^！/, "!");
  const prefix = pollPrefix(settings);
  if (!textLine.startsWith(prefix)) return null;
  const after = textLine.slice(prefix.length);
  if (after && !after.startsWith(" ")) return null;
  const sub = after.trim().split(/\s+/)[0] || "";
  if (sub === "start" || sub === "open") return "open";
  if (sub === "close" || sub === "end" || sub === "stop") return "close";
  if (sub === "reset" || sub === "clear") return "reset";
  return null;
}

/** Match a viewer chat line to an option index (0..N-1), or -1 if it is not a vote. */
export function matchVoteIndex(line, options, voteStyle = "word") {
  const raw = clean(line, 120).toLowerCase().replace(/^！/, "!");
  if (!raw) return -1;

  // Match "!1", "!2", "1", "2", "!vote 1", "!vote 2"
  const numMatch = /^(?:!vote\s+|!|#)?([1-4])(?:\b|$)/.exec(raw);
  if (numMatch) {
    const idx = Number(numMatch[1]) - 1;
    if (idx >= 0 && idx < options.length) return idx;
  }

  if (voteStyle === "word") {
    const stripped = raw.replace(/^!+/, "").trim();
    for (let i = 0; i < options.length; i++) {
      const opt = options[i].toLowerCase().trim();
      if (!opt) continue;
      if (stripped === opt) return i;
      // Also match single first word if >= 3 chars (e.g. "valorant" or "!valorant")
      const firstWord = opt.split(/\s+/)[0];
      if (firstWord.length >= 3 && (stripped === firstWord || stripped.startsWith(`${firstWord} `))) {
        return i;
      }
    }
  }
  return -1;
}

const isModOrHost = (m) => Boolean(m && (m.host || m.broadcaster || m.mod));
const isSupporter = (m) => Boolean(m && (m.subscriber || m.vip || m.gifter || m.gift));

export class PollEngine {
  constructor(settings, { onChange, onClose, now = () => Date.now() } = {}) {
    this.settings = POLL.sanitize(settings);
    this.onChange = onChange ?? (() => {});
    this.onClose = onClose ?? (() => {});
    this.now = now;
    this.state = "open"; // "open" | "closed"
    this.votes = new Map(); // userKey -> { optionIndex, weight }
    this.endsAt = this.settings.durationSec > 0 ? this.now() + this.settings.durationSec * 1000 : 0;
    this._sampleSeq = 0;
  }

  setSettings(next) {
    const prevOpts = pollOptions(this.settings);
    const prevDur = this.settings.durationSec;
    this.settings = POLL.sanitize(next);
    const nextOpts = pollOptions(this.settings);
    if (prevOpts.length !== nextOpts.length) {
      for (const [k, v] of [...this.votes.entries()]) {
        if (v.optionIndex >= nextOpts.length) this.votes.delete(k);
      }
    }
    if (prevDur !== this.settings.durationSec && this.state === "open") {
      this.endsAt = this.settings.durationSec > 0 ? this.now() + this.settings.durationSec * 1000 : 0;
    }
    this._emit();
  }

  get remainingSec() {
    if (this.state !== "open" || !this.endsAt) return 0;
    return Math.max(0, Math.ceil((this.endsAt - this.now()) / 1000));
  }

  tick() {
    if (this.state === "open" && this.endsAt > 0 && this.now() >= this.endsAt) {
      this.close();
      return true;
    }
    if (this.state === "open" && this.endsAt > 0) this._emit();
    return false;
  }

  get snapshot() {
    const opts = pollOptions(this.settings);
    const counts = new Array(opts.length).fill(0);
    let totalWeight = 0;
    for (const v of this.votes.values()) {
      if (v.optionIndex >= 0 && v.optionIndex < opts.length) {
        counts[v.optionIndex] += v.weight;
        totalWeight += v.weight;
      }
    }
    const maxCount = Math.max(0, ...counts);
    const items = opts.map((label, index) => {
      const votes = counts[index];
      const pct = totalWeight > 0 ? Math.round((votes / totalWeight) * 100) : 0;
      return { index, label, votes, pct, leading: maxCount > 0 && votes === maxCount };
    });
    const winners = items.filter((i) => i.leading);
    return {
      state: this.state,
      question: this.settings.question || "Live Poll",
      items,
      totalVotes: totalWeight,
      uniqueVoters: this.votes.size,
      remainingSec: this.remainingSec,
      hasTimer: this.settings.durationSec > 0,
      winners,
    };
  }

  _emit() {
    this.onChange(this.snapshot);
  }

  open({ freshTimer = true } = {}) {
    this.state = "open";
    if (freshTimer) {
      this.endsAt = this.settings.durationSec > 0 ? this.now() + this.settings.durationSec * 1000 : 0;
    }
    this._emit();
    return true;
  }

  close() {
    if (this.state === "closed") return false;
    this.state = "closed";
    this.endsAt = 0;
    const snap = this.snapshot;
    this.onChange(snap);
    this.onClose(snap);
    return true;
  }

  reset() {
    this.votes.clear();
    this.state = "open";
    this.endsAt = this.settings.durationSec > 0 ? this.now() + this.settings.durationSec * 1000 : 0;
    this._emit();
    return true;
  }

  vote(userKey, optionIndex, weight = 1) {
    if (this.state !== "open") return null;
    const key = clean(userKey, 80).toLowerCase();
    const opts = pollOptions(this.settings);
    if (!key || optionIndex < 0 || optionIndex >= opts.length) return null;
    const existing = this.votes.get(key);
    if (existing && !this.settings.allowChange) return null;
    const cleanWeight = Math.max(1, Math.min(3, Math.round(Number(weight) || 1)));
    if (existing && existing.optionIndex === optionIndex && existing.weight === cleanWeight) return null;
    this.votes.set(key, { optionIndex, weight: cleanWeight });
    this._emit();
    return { userKey: key, optionIndex, weight: cleanWeight, changed: Boolean(existing) };
  }

  addChat(msg) {
    if (!msg || typeof msg !== "object") return null;
    const textLine = String(msg.text ?? "");

    const cmd = parsePollCommand(textLine, this.settings);
    if (cmd) {
      if (!isModOrHost(msg)) return null;
      if (cmd === "open") { this.open(); return { action: "open" }; }
      if (cmd === "close") { this.close(); return { action: "close" }; }
      if (cmd === "reset") { this.reset(); return { action: "reset" }; }
      return null;
    }

    if (this.state !== "open") return null;
    const opts = pollOptions(this.settings);
    const idx = matchVoteIndex(textLine, opts, this.settings.voteStyle);
    if (idx < 0) return null;
    const weight = isSupporter(msg) ? (this.settings.subWeight || 1) : 1;
    return this.vote(msg.user || msg.login || msg.name, idx, weight);
  }

  addSampleVotes(count = 6) {
    if (this.state !== "open") this.open();
    const opts = pollOptions(this.settings);
    for (let i = 0; i < count; i++) {
      this._sampleSeq += 1;
      const idx = Math.floor(Math.random() * opts.length);
      this.vote(`viewer_${this._sampleSeq}`, idx, 1);
    }
  }

  exportState() {
    return {
      v: 1,
      state: this.state,
      endsAt: this.endsAt,
      votes: [...this.votes.entries()].slice(0, 2000),
    };
  }

  restoreState(saved) {
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.votes)) return false;
    const opts = pollOptions(this.settings);
    this.votes.clear();
    for (const row of saved.votes.slice(0, 2000)) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const key = clean(row[0], 80).toLowerCase();
      const idx = Math.round(Number(row[1]?.optionIndex));
      const w = Math.max(1, Math.min(3, Math.round(Number(row[1]?.weight) || 1)));
      if (key && idx >= 0 && idx < opts.length) this.votes.set(key, { optionIndex: idx, weight: w });
    }
    this.state = saved.state === "closed" ? "closed" : "open";
    this.endsAt = Number(saved.endsAt) > this.now() ? Number(saved.endsAt) : 0;
    this._emit();
    return true;
  }
}
