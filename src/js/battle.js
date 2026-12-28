// The battle scoreboard: a TikTok battle (LIVE Match, one host against another) as a bar with both scores, the clock and the winner. The settings, the check of what the relay
// sends, and the board that keeps the battle. No page and no clock of its own, so it is tested without a browser.

import { defineWidget, number, text, toggle } from "./widget-settings.js";
import { isAvatarUrl } from "./tiktok.js";

export const BATTLE = defineWidget({
  defaults: { showPictures: true, showClock: true, winText: "{name} wins!", drawText: "It’s a draw!", confetti: true, winnerSeconds: 15, align: "center" },
  controls: [
    { section: "show", ...toggle("showPictures", "Show both profile pictures") },
    { section: "show", ...toggle("showClock", "Show the clock") },
    { section: "words", ...text("winText", "Words when someone wins", 40, "{name} is the winner’s name.") },
    { section: "words", ...text("drawText", "Words when it is a draw", 40) },
    { section: "words", ...number("winnerSeconds", "Seconds the result stays", 3, 180) },
    { section: "words", ...toggle("confetti", "Confetti when you win") },
  ],
});

const whole = (value, max) => Math.max(0, Math.min(max, Math.round(Number(value) || 0)));

/** The relay's battle event -> { id, state: "on" | "done" | "off", left (ms), sides: [you, them] } with every field checked, or null. */
export function acceptBattle(raw) {
  if (raw?.kind !== "battle" || !["on", "done", "off"].includes(raw.state) || !Array.isArray(raw.sides) || raw.sides.length !== 2) return null;
  const sides = raw.sides.map((s, i) => ({
    name: String(s?.name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 40) || (i ? "Opponent" : "You"),
    avatar: isAvatarUrl(s?.avatar) ? s.avatar : "",
    score: whole(s?.score, 1e9),
  }));
  return { id: String(raw.id ?? "").slice(0, 60), state: raw.state, left: whole(raw.left, 3600000), sides };
}

const SMALLEST = 22; // the least a side gets of the bar (percent), so its number always fits inside its own color
const NO_END_MS = 15000; // a battle whose end never came (the LIVE stopped) goes away this long after 0:00

/**
 * Keeps the battle and says what to draw: `onChange(null)` for nothing, or { state, clock, last (the final ten seconds), sides, share (your part of the bar in percent),
 * winner (-1 not yet, 0 you, 1 them, 2 a draw) }. `tick()` has to be called a few times a second.
 */
export class BattleBoard {
  constructor(settings, { onChange, now = () => Date.now() }) {
    Object.assign(this, { settings, onChange, now, battle: null, drawn: "" });
  }

  take(raw) {
    const battle = acceptBattle(raw);
    if (!battle) return;
    const until = this.now() + (battle.state === "on" ? battle.left : this.settings.winnerSeconds * 1000);
    this.battle = battle.state === "off" ? null : { ...battle, until };
    this.tick();
  }

  clear() {
    this.battle = null;
    this.tick();
  }

  tick() {
    const b = this.battle;
    if (b && this.now() > b.until + (b.state === "on" ? NO_END_MS : 0)) this.battle = null;
    const next = this.picture();
    const key = JSON.stringify(next);
    if (key === this.drawn) return;
    this.drawn = key;
    this.onChange(next);
  }

  picture() {
    if (!this.battle) return null;
    const { state, sides, until } = this.battle;
    const [you, them] = sides.map((s) => s.score);
    const seconds = state === "on" ? Math.max(0, Math.ceil((until - this.now()) / 1000)) : 0;
    const share = you + them ? Math.round((you / (you + them)) * 100) : 50;
    return {
      state,
      clock: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
      last: state === "on" && seconds <= 10,
      sides,
      share: Math.max(SMALLEST, Math.min(100 - SMALLEST, share)),
      winner: state === "on" ? -1 : you === them ? 2 : you > them ? 0 : 1,
    };
  }
}
