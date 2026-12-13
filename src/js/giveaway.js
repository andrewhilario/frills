// Giveaways & keyword raffle overlay (TikTok LIVE & Twitch): pure settings and raffle engine,
// testable in Node with no browser required.
//
// Viewers enter by typing the keyword in chat (or by sending a gift / sub / cheer when enabled).
// Subscribers / VIPs / gifters can receive weighted luck (1x, 2x, or 3x tickets).
// The streamer or a moderator can run !raffle open | close | draw | reroll | clear right in chat.

import { defineWidget, chipsOf, range, selectOf, text, toggle } from "./widget-settings.js";

export const GIVEAWAY_LAYOUTS = [
  ["card", "Card"],
  ["ticket", "Ticket"],
  ["glass", "Glass"],
  ["neon", "Neon"],
];

export const GIVEAWAY_WHO = [
  ["all", "Everyone"],
  ["subs", "Subs, VIPs & gifters"],
  ["mods", "Mods & VIPs only"],
];

export const GIVEAWAY_SOUNDS = [
  ["fanfare", "Fanfare"],
  ["levelup", "Level Up"],
  ["sparkle", "Sparkle"],
  ["chime", "Chime"],
  ["coin", "Coin"],
  ["none", "Silent"],
];

export const GIVEAWAY = defineWidget({
  defaults: {
    title: "Stream Giveaway",
    prize: "Mystery Prize",
    keyword: "!enter",
    who: "all",
    subLuck: 2,
    giftEntries: true,
    layout: "card",
    showList: true,
    rollSec: 4,
    tickSound: true,
    winSound: "fanfare",
    confetti: true,
    hideWhenIdle: false,
    openCommand: "!raffle",
    keep: true,
  },
  controls: [
    { section: "options", ...text("title", "Giveaway title", 48, "Shown at the top of the raffle card.") },
    { section: "options", ...text("prize", "Prize", 64, "What the winner gets (for example, $25 Gift Card or VIP Badge).") },
    { section: "options", ...text("keyword", "Entry keyword", 24, "Viewers type this in chat to enter (for example, !enter). Leave blank to let any message enter.") },
    { section: "options", ...chipsOf("layout", "Card style", GIVEAWAY_LAYOUTS) },
    { section: "options", ...selectOf("who", "Who can enter", GIVEAWAY_WHO) },
    { section: "options", ...range("subLuck", "Sub / VIP / gifter luck", 1, 3, 1, "x", { hint: "Extra raffle tickets for subscribers, VIPs, and gifters. 1x gives everyone equal odds." }) },
    { section: "options", ...toggle("giftEntries", "Auto-enter on gifts, subs & bits", "Sending a TikTok gift or Twitch sub / cheer enters the viewer automatically.") },
    { section: "options", ...toggle("showList", "Show recent entrants", "Shows up to 6 recent entrant badges right on the overlay.") },
    { section: "options", ...range("rollSec", "Drum roll length", 2, 8, 1, "s", { hint: "How long the winner slot-reel spins before stopping." }) },
    { section: "options", ...toggle("tickSound", "Play drum ticks", "Soft tick sound as names slow down during the draw.") },
    { section: "options", ...selectOf("winSound", "Winner sound", GIVEAWAY_SOUNDS) },
    { section: "options", ...toggle("confetti", "Winner confetti burst") },
    { section: "options", ...toggle("hideWhenIdle", "Hide when closed with 0 entrants", "Keeps the screen empty between giveaways until you open a new one.") },
    { section: "options", ...text("openCommand", "Host & mod chat command", 20, "Host or mods can type !raffle open, !raffle close, !raffle draw, !raffle reroll, or !raffle clear.") },
    { section: "options", ...toggle("keep", "Remember entrants on reload", "Keeps your current entrant list in this browser if OBS refreshes.") },
  ],
});

const MAX_ENTRIES = 1000;
const MAX_WINNERS = 20;

const cleanText = (value, max = 60) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Normalize the configured control command (always starts with "!"). */
export function controlPrefix(settings) {
  const raw = String(settings?.openCommand ?? "!raffle").trim().toLowerCase().replace(/\s+/g, "");
  const clean = raw.replace(/^[!！]+/, "").replace(/[^a-z0-9_-]/g, "").slice(0, 18);
  return `!${clean || "raffle"}`;
}

/** Normalize the entry keyword (trimmed lowercase, "" means any chat message). */
export function normalizedKeyword(settings) {
  return String(settings?.keyword ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 24);
}

/** True when a chat message matches the configured entry keyword. */
export function matchesKeyword(line, settings) {
  const kw = normalizedKeyword(settings);
  const textLine = cleanText(line, 300).toLowerCase();
  if (!textLine) return false;
  if (!kw) return true;
  if (textLine === kw) return true;
  return textLine.startsWith(`${kw} `);
}

/** Parse a host/mod raffle command: "open" | "close" | "draw" | "reroll" | "clear" | null. */
export function parseRaffleCommand(line, settings) {
  const textLine = cleanText(line, 120).toLowerCase().replace(/^！/, "!");
  const prefix = controlPrefix(settings);
  if (!textLine.startsWith(prefix)) return null;
  const after = textLine.slice(prefix.length);
  if (after && !after.startsWith(" ")) return null;
  const sub = after.trim().split(/\s+/)[0] || "";
  if (sub === "open" || sub === "start") return "open";
  if (sub === "close" || sub === "stop" || sub === "lock") return "close";
  if (sub === "draw" || sub === "pick" || sub === "roll" || sub === "win" || sub === "winner") return "draw";
  if (sub === "reroll" || sub === "redraw") return "reroll";
  if (sub === "clear" || sub === "reset") return "clear";
  return null;
}

const isModOrHost = (msg) => Boolean(msg && (msg.host || msg.broadcaster || msg.mod));
const isSubOrSupporter = (msg) => Boolean(msg && (msg.subscriber || msg.vip || msg.gifter || msg.gift || msg.mod || msg.host || msg.broadcaster));

function canEnterByRole(msg, who) {
  if (who === "mods") return Boolean(msg && (msg.mod || msg.vip || msg.host || msg.broadcaster));
  if (who === "subs") return isSubOrSupporter(msg);
  return true;
}

function userKeyOf(obj) {
  const raw = cleanText(obj?.user || obj?.login || obj?.name || "", 80).toLowerCase();
  return raw;
}

const SAMPLE_ENTRANTS = [
  { user: "mochi_bun", name: "Mochi Bun", subscriber: true },
  { user: "pond_pal", name: "Pond Pal", gifter: true },
  { user: "little_lily", name: "Little Lily" },
  { user: "star_pixel", name: "Star Pixel", vip: true },
  { user: "boba_kat", name: "Boba Kat" },
  { user: "sunny_dew", name: "Sunny Dew", subscriber: true },
  { user: "cozy_owl", name: "Cozy Owl" },
  { user: "mint_fox", name: "Mint Fox", gifter: true },
  { user: "peach_tea", name: "Peach Tea" },
  { user: "kumo_chan", name: "Kumo Chan", subscriber: true },
  { user: "clover_bit", name: "Clover Bit" },
  { user: "yuzu_pop", name: "Yuzu Pop", vip: true },
];

export class GiveawayEngine {
  constructor(settings, { onChange, onDrawStart, now = () => Date.now() } = {}) {
    this.settings = GIVEAWAY.sanitize(settings);
    this.onChange = onChange ?? (() => {});
    this.onDrawStart = onDrawStart ?? (() => {});
    this.now = now;
    this.state = "open"; // "open" | "closed" | "rolling" | "winner"
    this.entries = []; // [{ userKey, name, avatar, tickets, via, enteredAt }]
    this.byKey = new Map();
    this.winner = null;
    this.winners = [];
    this.pendingWinner = null;
    this._sampleCursor = 0;
  }

  setSettings(next) {
    this.settings = GIVEAWAY.sanitize(next);
    // Recalculate boosted ticket counts for existing supporters when subLuck changes
    const luck = this.settings.subLuck || 1;
    for (const entry of this.entries) {
      if (entry.boosted) entry.tickets = luck;
    }
    this._emit();
  }

  get totalTickets() {
    let sum = 0;
    for (const entry of this.entries) sum += entry.tickets;
    return sum;
  }

  get snapshot() {
    return {
      state: this.state,
      entries: this.entries.map((e) => ({ ...e })),
      count: this.entries.length,
      totalTickets: this.totalTickets,
      winner: this.winner ? { ...this.winner } : null,
      winners: this.winners.map((w) => ({ ...w })),
      pendingWinner: this.pendingWinner ? { ...this.pendingWinner } : null,
    };
  }

  _emit() {
    this.onChange(this.snapshot);
  }

  open() {
    if (this.state === "rolling") return false;
    this.state = "open";
    this.winner = null;
    this.pendingWinner = null;
    this._emit();
    return true;
  }

  close() {
    if (this.state === "rolling") return false;
    this.state = "closed";
    this._emit();
    return true;
  }

  clear() {
    this.entries = [];
    this.byKey.clear();
    this.winner = null;
    this.winners = [];
    this.pendingWinner = null;
    this.state = "open";
    this._emit();
    return true;
  }

  /** Directly add or upgrade an entrant. Returns { added, upgraded, entry } or null. */
  addEntry({ user, name, avatar = "", boosted = false, via = "chat" }) {
    if (this.state !== "open") return null;
    const cleanName = cleanText(name || user, 60);
    const key = userKeyOf({ user, name: cleanName });
    if (!key || !cleanName) return null;

    const luck = Math.max(1, Math.min(3, Number(this.settings.subLuck) || 1));
    const tickets = boosted ? luck : 1;
    const existing = this.byKey.get(key);
    if (existing) {
      let upgraded = false;
      if (boosted && !existing.boosted) {
        existing.boosted = true;
        existing.tickets = Math.max(existing.tickets, luck);
        upgraded = true;
      }
      if (avatar && !existing.avatar) existing.avatar = avatar;
      if (upgraded) this._emit();
      return { added: false, upgraded, entry: { ...existing } };
    }

    if (this.entries.length >= MAX_ENTRIES) return null;
    const entry = {
      userKey: key,
      name: cleanName,
      avatar: String(avatar || ""),
      tickets,
      boosted: Boolean(boosted),
      via,
      enteredAt: this.now(),
    };
    this.entries.push(entry);
    this.byKey.set(key, entry);
    this._emit();
    return { added: true, upgraded: false, entry: { ...entry } };
  }

  /** Handle an incoming chat message (host/mod commands OR viewer keyword entry). */
  addChat(msg) {
    if (!msg || typeof msg !== "object") return null;
    const textLine = String(msg.text ?? "");

    // Host / mod control command takes priority
    const cmd = parseRaffleCommand(textLine, this.settings);
    if (cmd) {
      if (!isModOrHost(msg)) return null;
      if (cmd === "open") { this.open(); return { action: "open" }; }
      if (cmd === "close") { this.close(); return { action: "close" }; }
      if (cmd === "draw") { const d = this.draw(); return d ? { action: "draw", draw: d } : null; }
      if (cmd === "reroll") { const d = this.draw({ excludeLastWinner: true }); return d ? { action: "reroll", draw: d } : null; }
      if (cmd === "clear") { this.clear(); return { action: "clear" }; }
      return null;
    }

    if (this.state !== "open") return null;
    if (!canEnterByRole(msg, this.settings.who)) return null;
    if (!matchesKeyword(textLine, this.settings)) return null;

    return this.addEntry({
      user: msg.user || msg.login || msg.name,
      name: msg.name || msg.user,
      avatar: msg.avatar || "",
      boosted: isSubOrSupporter(msg),
      via: "chat",
    });
  }

  /** Handle a live gift / sub / bits alert event when giftEntries is enabled. */
  addEvent(ev) {
    if (!ev || typeof ev !== "object" || !this.settings.giftEntries) return null;
    if (this.state !== "open") return null;
    if (!["gift", "sub", "subgift", "bits"].includes(ev.kind)) return null;
    return this.addEntry({
      user: ev.user || ev.name,
      name: ev.name || ev.user,
      avatar: ev.avatar || "",
      boosted: true,
      via: ev.kind,
    });
  }

  /** Pick a weighted random winner and build a rolling reel ending on them. */
  draw({ excludeLastWinner = false, rand = Math.random } = {}) {
    if (this.state === "rolling" || this.entries.length === 0) return null;

    let pool = this.entries;
    if (excludeLastWinner && this.winner && this.entries.length > 1) {
      const filtered = this.entries.filter((e) => e.userKey !== this.winner.userKey);
      if (filtered.length > 0) pool = filtered;
    }

    const total = pool.reduce((sum, e) => sum + e.tickets, 0);
    let pick = Math.min(total - 1e-9, Math.max(0, rand() * total));
    let chosen = pool[pool.length - 1];
    for (const entry of pool) {
      pick -= entry.tickets;
      if (pick < 0) {
        chosen = entry;
        break;
      }
    }

    // Build an 18-step visual reel of names finishing strictly on `chosen`
    const steps = 18;
    const reel = [];
    for (let i = 0; i < steps - 1; i++) {
      const idx = Math.floor(rand() * this.entries.length) % this.entries.length;
      let item = this.entries[idx];
      if (i === steps - 2 && item.userKey === chosen.userKey && this.entries.length > 1) {
        item = this.entries[(idx + 1) % this.entries.length];
      }
      reel.push({ userKey: item.userKey, name: item.name, avatar: item.avatar, tickets: item.tickets });
    }
    reel.push({ userKey: chosen.userKey, name: chosen.name, avatar: chosen.avatar, tickets: chosen.tickets });

    this.pendingWinner = { ...chosen };
    this.state = "rolling";
    const drawData = {
      winner: { ...chosen },
      reel,
      entriesCount: this.entries.length,
      totalTickets: this.totalTickets,
    };
    this._emit();
    this.onDrawStart(drawData);
    return drawData;
  }

  /** Called when the reel animation completes to reveal and record the winner. */
  finishDraw() {
    if (this.state !== "rolling" || !this.pendingWinner) return null;
    this.winner = { ...this.pendingWinner, wonAt: this.now() };
    this.pendingWinner = null;
    this.state = "winner";
    this.winners = [this.winner, ...this.winners.filter((w) => w.userKey !== this.winner.userKey)].slice(0, MAX_WINNERS);
    this._emit();
    return { ...this.winner };
  }

  /** Add N sample entrants for editor testing and demo mode. */
  addSamples(count = 5) {
    if (this.state !== "open") this.open();
    const added = [];
    for (let i = 0; i < count; i++) {
      const sample = SAMPLE_ENTRANTS[this._sampleCursor % SAMPLE_ENTRANTS.length];
      this._sampleCursor += 1;
      const suffix = this._sampleCursor > SAMPLE_ENTRANTS.length ? ` ${Math.ceil(this._sampleCursor / SAMPLE_ENTRANTS.length)}` : "";
      const res = this.addEntry({
        user: `${sample.user}${suffix ? "_" + suffix.trim() : ""}`,
        name: `${sample.name}${suffix}`,
        boosted: Boolean(sample.subscriber || sample.gifter || sample.vip),
        via: "chat",
      });
      if (res?.added) added.push(res.entry);
    }
    return added;
  }

  exportState() {
    return {
      v: 1,
      state: this.state === "rolling" ? "closed" : this.state,
      entries: this.entries.slice(0, MAX_ENTRIES).map((e) => ({
        userKey: e.userKey,
        name: e.name,
        avatar: e.avatar || "",
        tickets: e.tickets,
        boosted: Boolean(e.boosted),
        via: e.via || "chat",
        enteredAt: e.enteredAt || 0,
      })),
      winner: this.winner ? { ...this.winner } : null,
      winners: this.winners.slice(0, MAX_WINNERS).map((w) => ({ ...w })),
    };
  }

  restoreState(saved) {
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.entries)) return false;
    this.entries = [];
    this.byKey.clear();
    for (const raw of saved.entries.slice(0, MAX_ENTRIES)) {
      const name = cleanText(raw?.name, 60);
      const userKey = cleanText(raw?.userKey || name, 80).toLowerCase();
      if (!name || !userKey || this.byKey.has(userKey)) continue;
      const entry = {
        userKey,
        name,
        avatar: typeof raw.avatar === "string" ? raw.avatar.slice(0, 600) : "",
        tickets: Math.max(1, Math.min(3, Math.round(Number(raw.tickets) || 1))),
        boosted: Boolean(raw.boosted),
        via: cleanText(raw.via || "chat", 16),
        enteredAt: Number(raw.enteredAt) || 0,
      };
      this.entries.push(entry);
      this.byKey.set(userKey, entry);
    }
    this.winner = saved.winner && typeof saved.winner === "object" && saved.winner.name
      ? { userKey: cleanText(saved.winner.userKey || saved.winner.name, 80).toLowerCase(), name: cleanText(saved.winner.name, 60), avatar: String(saved.winner.avatar || ""), tickets: Math.max(1, Math.min(3, Number(saved.winner.tickets) || 1)), wonAt: Number(saved.winner.wonAt) || 0 }
      : null;
    this.winners = Array.isArray(saved.winners)
      ? saved.winners.slice(0, MAX_WINNERS).filter((w) => w && w.name).map((w) => ({ userKey: cleanText(w.userKey || w.name, 80).toLowerCase(), name: cleanText(w.name, 60), avatar: String(w.avatar || ""), tickets: Math.max(1, Math.min(3, Number(w.tickets) || 1)), wonAt: Number(w.wonAt) || 0 }))
      : [];
    this.pendingWinner = null;
    this.state = ["open", "closed", "winner"].includes(saved.state) ? saved.state : "open";
    if (this.state === "winner" && !this.winner) this.state = "open";
    this._emit();
    return true;
  }
}
