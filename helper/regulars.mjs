// The streamers who use Frills the most, so the relay can hold one of the signing service's daily LIVE rooms for each of them.
// A regular's last REGULAR.lives LIVEs each had REGULAR.overlays or more different overlays open. Kept in one small file on the relay: the @name and,
// for each LIVE of the last 30 days, when it was and how many overlays were open. Never chat, gifts or viewers.

import { readFileSync, renameSync, writeFileSync } from "node:fs";

export const REGULAR = { overlays: 5, lives: 5, max: 10, keepMs: 30 * 86400000, gapMs: 6 * 3600000 };

export function trackRegulars(path, { now = () => Date.now() } = {}) {
  const all = new Map(); // @name -> its LIVEs, oldest first: { at: last seen, overlays: the most open at once }
  try {
    for (const [user, lives] of Object.entries(JSON.parse(readFileSync(path, "utf8")))) {
      const good = Array.isArray(lives) ? lives.filter((l) => Number.isFinite(l?.at) && Number.isFinite(l?.overlays)) : [];
      if (good.length) all.set(user, good);
    }
  } catch { /* the first start, or an unreadable file: the count begins again */ }
  return {
    /** Called every minute for an account that is LIVE. A restream within 6 hours is still the same LIVE. */
    see(user, overlays) {
      const lives = all.get(user) ?? [];
      const last = lives.at(-1);
      if (last && now() - last.at < REGULAR.gapMs) Object.assign(last, { at: now(), overlays: Math.max(last.overlays, overlays) });
      else lives.push({ at: now(), overlays });
      all.set(user, lives);
    },
    /** Everyone seen in the last 30 days, the most regular first. The first REGULAR.max who qualify are the VIPs. */
    list() {
      const rows = [];
      for (const [user, kept] of all) {
        const lives = kept.filter((l) => now() - l.at < REGULAR.keepMs);
        if (!lives.length) { all.delete(user); continue; }
        all.set(user, lives);
        const last = lives.at(-1);
        // A LIVE that is still filling up (its overlays open one by one) does not break a run.
        const starting = last.overlays < REGULAR.overlays && now() - last.at < REGULAR.gapMs;
        const past = starting ? lives.slice(0, -1) : lives;
        const inRow = past.length - 1 - past.findLastIndex((l) => l.overlays < REGULAR.overlays);
        rows.push({ user, lives: lives.length, inRow, overlays: last.overlays, lastAt: last.at });
      }
      rows.sort((a, b) => b.inRow - a.inRow || b.lives - a.lives || b.overlays - a.overlays || a.user.localeCompare(b.user));
      return rows.map((r, i) => ({ ...r, vip: i < REGULAR.max && r.inRow >= REGULAR.lives }));
    },
    save() {
      try {
        writeFileSync(`${path}.new`, JSON.stringify(Object.fromEntries(all)), { mode: 0o600 });
        renameSync(`${path}.new`, path); // (in one step, so a stop halfway never leaves half a file)
      } catch { /* the next minute tries again */ }
    },
  };
}
