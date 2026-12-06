// The "why isn't my chat showing" box: every connection state a streamer can hit gets a plain reason and the right buttons, and nothing is said
// when nothing is wrong.
import test from "node:test";
import assert from "node:assert/strict";
import { whyFor, resetWords } from "../src/js/why.js";

const tt = (state, detail = "", channel = "pond.pal") => ({ state, detail, channel, platform: "tiktok" });
const GUARD = "Editor live preview is paused on the free relay to save daily TikTok LIVE room slots — test here with frills_demo or the preview buttons, then paste your link into OBS or TikTok LIVE Studio when you go LIVE.";
const FULL = "Today’s free TikTok LIVE room limit (100/day) is full. Active LIVEs stay connected; new LIVE rooms resume automatically as daily slots roll over.";
const RESERVE = "Today’s free TikTok LIVE room limit is full for new free rooms. Active LIVEs stay connected; new LIVE rooms resume automatically as daily slots roll over.";

test("nothing is said while connecting, reading, or on Twitch", () => {
  for (const state of ["connecting", "connected", "queued", "stopped", "helper-lost", "refused", "reconnecting"]) assert.equal(whyFor(tt(state)), null, state);
  assert.equal(whyFor({ ...tt("offline"), platform: "twitch" }), null);
  assert.equal(whyFor(null), null);
  assert.equal(whyFor(tt("limited", "Some other wait.")), null, "an unknown wait is left to the status line");
  assert.equal(whyFor(tt("error", "Couldn't connect")), null);
});

test("not LIVE yet: says it is fine, offers practice first and the link when the page has one", () => {
  const w = whyFor(tt("offline"), { hasLink: true });
  assert.equal(w.kind, "offline");
  assert.equal(w.title, "@pond.pal isn't LIVE right now.");
  assert.match(w.body, /connects by itself when you go LIVE/);
  assert.deepEqual(w.actions, ["practice", "link"]);
  assert.deepEqual(whyFor(tt("offline")).actions, ["practice"], "no link step on the page, no link button");
  assert.doesNotMatch(whyFor(tt("offline")).body, /Copy your link/);
});

test("editor preview held back to save rooms: says the link still works, link first, then the helper", () => {
  const w = whyFor(tt("limited", GUARD), { hasLink: true });
  assert.equal(w.kind, "preview-off");
  assert.match(w.title, /You're LIVE/);
  assert.match(w.body, /100 TikTok LIVE rooms a day/);
  assert.match(w.body, /OBS or TikTok LIVE Studio/);
  assert.deepEqual(w.actions, ["link", "helper", "practice"]);
});

test("daily rooms used up: says when they come back, offers the helper and Twitch (only where the page has Twitch)", () => {
  const now = Date.parse("2026-12-05T10:00:00Z");
  const rooms = { exhausted: true, resetAt: "2026-12-05T13:10:00Z" };
  const w = whyFor(tt("limited", FULL), { rooms, twitch: true, now });
  assert.equal(w.kind, "full");
  assert.match(w.body, /join again in about 3 hours/);
  assert.match(w.body, /no daily limit/);
  assert.deepEqual(w.actions, ["helper", "twitch"]);
  assert.deepEqual(whyFor(tt("limited", RESERVE)).actions, ["helper"], "the reserve wording counts as full too; no Twitch offered without it");
  assert.equal(whyFor(tt("limited", "anything"), { rooms: { exhausted: true } }).kind, "full", "the room numbers alone are enough");
  assert.match(whyFor(tt("limited", FULL)).body, /when the count resets/);
});

test("TikTok slowing us down, nothing arriving, a wrong name, and no connection at all", () => {
  const busy = whyFor(tt("limited", "TikTok paused room checks (HTTP 403). Resuming automatically…"));
  assert.equal(busy.kind, "busy");
  assert.deepEqual(busy.actions, []);
  const silent = whyFor(tt("silent"));
  assert.equal(silent.kind, "silent");
  assert.deepEqual(silent.actions, ["reconnect", "fixes"]);
  const missing = whyFor(tt("error", "TikTok doesn't know that name. Check the spelling."));
  assert.equal(missing.kind, "not-found");
  assert.equal(missing.title, "TikTok can't find @pond.pal.");
  assert.match(missing.body, /not your display name/);
  const down = whyFor(tt("error", "The free Frills relay isn’t answering right now. Wait a minute and press Connect again."));
  assert.equal(down.kind, "no-relay");
  assert.deepEqual(down.actions, ["status", "practice"]);
});

test("the first real chat or event: says it works and what is left (the link), without promising anything the page can't do", () => {
  const chat = whyFor(tt("reading"), { hasLink: true });
  assert.equal(chat.kind, "working");
  assert.equal(chat.title, "It's working! Frills is reading @pond.pal's LIVE.");
  assert.match(chat.body, /^Chat shows up here as people type. Last step: copy your link and paste it into OBS or TikTok LIVE Studio.$/);
  assert.deepEqual(chat.actions, ["link"]);
  const alerts = whyFor({ ...tt("reading"), wants: "gifts and likes" }, { hasLink: true });
  assert.match(alerts.body, /^Gifts and likes show up here the moment someone does them./);
  const noLink = whyFor(tt("reading"));
  assert.doesNotMatch(noLink.body, /Last step/);
  assert.deepEqual(noLink.actions, []);
});

test("reset time in words", () => {
  const now = Date.parse("2026-12-05T10:00:00Z");
  assert.equal(resetWords("2026-12-05T10:00:30Z", now), "in a minute");
  assert.equal(resetWords("2026-12-05T10:25:00Z", now), "in about 25 min");
  assert.equal(resetWords("2026-12-05T11:05:00Z", now), "in about 1 hour");
  assert.equal(resetWords("2026-12-05T09:00:00Z", now), "");
  assert.equal(resetWords("", now), "");
  assert.equal(resetWords(null, now), "");
});
