// "Why isn't my chat showing?" (and "it's working!"): turns a TikTok connection state into a short headline, one or two plain sentences, and the buttons that help.
// The editor's connect box shows it under the name field whenever real chat can't arrive, so a streamer is never left with a blank preview and a
// red sentence about relays. Plain data in, plain data out: source.js draws it, and the tests check every case without a page.
//
// The relay says why it held a connection back only in words (its "limited" status has no code), so the words are matched here, with the
// room numbers from /tiktok/ping as a second, sturdier sign.

/** Every button a reason can offer (the "working" box only ever offers the link). source.js knows what each one does. */
export const WHY_ACTIONS = ["practice", "link", "helper", "twitch", "reconnect", "fixes", "status"];

const GUARD = /editor live preview is paused/i;
const FULL = /room limit|rooms? (are|is) (used up|full)|daily slots/i;
const BUSY = /tiktok paused room checks|tiktok['’]?s free connection is busy/i;
const NOT_FOUND = /doesn['’]?t know that name|user not found|check the spelling/i;
const NO_RELAY = /relay isn['’]?t answering|can['’]?t reach the free frills relay/i;

/** "in about 3 hours" from an ISO time, or "" when there is none (or it is in the past). */
export function resetWords(iso, now = Date.now()) {
  const ms = Date.parse(iso ?? "") - now;
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms <= 60_000) return "in a minute";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `in about ${mins} min`;
  const hours = Math.max(1, Math.round(mins / 60));
  return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/**
 * One connection state -> what to tell the streamer, or null when nothing is wrong (connecting, reading, a practice account, Twitch).
 * `s`: { state, detail, platform, channel }. `ctx`: { rooms (from the relay's ping, checked), hasLink, twitch (the page offers Twitch), now }.
 * Returns { kind, title, body, actions }.
 */
export function whyFor(s, ctx = {}) {
  if (!s || s.platform !== "tiktok") return null;
  const detail = typeof s.detail === "string" ? s.detail : "";
  const at = s.channel ? `@${s.channel}` : "This account";
  const link = ctx.hasLink ? ["link"] : [];
  const rooms = ctx.rooms ?? null;
  const pick = (...names) => names.filter((a) => WHY_ACTIONS.includes(a) && (a !== "twitch" || ctx.twitch)); // in the order given: the first is the main button

  switch (s.state) {
    case "reading": {
      // The first real chat message, gift or follow (or TikTok saying the room is LIVE) has come through: say so, and say what is left to do.
      const wants = typeof s.wants === "string" ? s.wants.trim() : "";
      const first = wants ? wants[0].toUpperCase() + wants.slice(1) : "";
      return {
        kind: "working",
        title: `It's working! Frills is reading ${at}'s LIVE.`,
        body: `${wants ? `${first} show up here the moment someone does them.` : "Chat shows up here as people type."}${ctx.hasLink ? " Last step: copy your link and paste it into OBS or TikTok LIVE Studio." : ""}`,
        actions: pick(...link),
      };
    }
    case "offline":
      return {
        kind: "offline",
        title: `${at} isn't LIVE right now.`,
        body: ctx.hasLink
          ? "That's fine. Copy your link into OBS or TikTok LIVE Studio now: it connects by itself when you go LIVE. To see it move first, practice with made-up chat."
          : "That's fine. Your overlay connects by itself when you go LIVE. To see it move first, practice with made-up chat.",
        actions: pick("practice", ...link),
      };
    case "limited": {
      if (GUARD.test(detail)) {
        return {
          kind: "preview-off",
          title: "You're LIVE, but this preview can't show your real chat yet.",
          body: "The free connection saves its 100 TikTok LIVE rooms a day for real streams, so this preview waits. Paste your link into OBS or TikTok LIVE Studio: it connects there now, and then your chat shows here too.",
          actions: pick(...link, "helper", "practice"),
        };
      }
      if (FULL.test(detail) || rooms?.exhausted) {
        const when = resetWords(rooms?.resetAt, ctx.now);
        return {
          kind: "full",
          title: "Today's 100 free TikTok LIVE rooms are all in use.",
          body: `Streams that are already LIVE keep working. New LIVEs can join again${when ? ` ${when}` : " when the count resets"}. The free PC Helper connects from your own PC and has no daily limit.`,
          actions: pick("helper", "twitch"),
        };
      }
      if (BUSY.test(detail)) {
        return {
          kind: "busy",
          title: "TikTok asked us to slow down for a moment.",
          body: "This clears by itself, usually within a minute or two. Leave this page open and it connects as soon as TikTok lets it.",
          actions: [],
        };
      }
      return null; // another kind of wait: the status line says it, and it passes by itself
    }
    case "silent":
      return {
        kind: "silent",
        title: "Nothing has arrived yet.",
        body: "Real chat only comes while you're LIVE. If you just went LIVE, reconnect. If chat is moving on your phone but not here, go through the fixes.",
        actions: pick("reconnect", "fixes"),
      };
    case "error":
      if (NOT_FOUND.test(detail)) {
        return {
          kind: "not-found",
          title: `TikTok can't find ${at}.`,
          body: "Check the spelling. Use the name after the @ on your TikTok profile, not your display name.",
          actions: [],
        };
      }
      if (NO_RELAY.test(detail)) {
        return {
          kind: "no-relay",
          title: "Can't reach the free Frills connection right now.",
          body: "Check your internet, wait a minute, then press Connect again. If it keeps happening, the status page shows whether something is down.",
          actions: pick("status", "practice"),
        };
      }
      return null;
    default:
      return null;
  }
}
