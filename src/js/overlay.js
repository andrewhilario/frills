// The overlay page: reads its look and account from the address, draws the chat, and nothing else.
//   /overlay/?channel=yourname&look=frost&accent=%23ff0000      a general look, Twitch chat
//   /overlay/?platform=tiktok&channel=yourname&look=frost       the same, with TikTok chat (needs the Frills helper on this PC)
//   /overlay/?channel=yourname&style=latte&palette=sakura       a matcha style
//   /overlay/?tiktok=yourname&twitch=yourchannel&look=frost    both chats in one, each message marked with its platform
//   add &demo=1 to see practice messages instead of a real chat (and &pace=700 to make them come about that many milliseconds apart)

import { Feed, el } from "./feed.js";
import { sanitize, fromParams } from "./settings.js";
import { isMatchaStyle, sanitizeMatcha, matchaFromParams } from "./matcha.js";
import { fontsReady, generalFaces, matchaFaces, paintGeneral, paintMatcha } from "./look.js";
import { connectTo, statusText } from "./connect.js";
import { noteFor, scoped, sourcesOf, takingTurns } from "./both.js";
import { relayForPage } from "./tiktok.js";
import { plusCodeFromParams, plusRelayForPage } from "./plus-relay.js";
import { fakeSource } from "./fake.js";

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const stage = $("stage");
const feed = new Feed($("chat"));
const note = $("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };

// Optional extras loaded as scripts of their own only when this link uses them, so /overlay/ stays light.
const extra = (src) => {
  if (!src) return;
  globalThis.frillsFeed = feed;
  document.head.append(el("script", { src }));
};
const sound = params.get("sound");
if (sound && sound !== "none") extra(stage.dataset.sounds);

const matcha = isMatchaStyle(params.get("style"));
const settings = matcha ? sanitizeMatcha(matchaFromParams(params)) : sanitize(fromParams(params));
feed.configure((matcha ? paintMatcha : paintGeneral)(stage, settings));
const faces = (matcha ? matchaFaces : generalFaces)(settings);
const mark = settings.source !== "none";

// ?pace=700 makes the practice (demo) messages come about that many milliseconds apart: handy for trying a look, or for filming it
const demoPace = Number(params.get("pace")) ? Math.min(10000, Math.max(300, Number(params.get("pace")))) : 0; // (no pace, or not a number: the usual speed)
const practicePace = () => (demoPace ? [demoPace, demoPace * 1.7] : [1500, 3000]);
// The accounts the link names: one (channel= and platform=, or tiktok= or twitch=) or two (tiktok= and twitch=).
const sources = sourcesOf(params);
const both = sources.length === 2;
feed.configure({ markPlatform: both && mark });
if (!sources.length && params.get("demo") !== "1") say("Add ?channel=yourname to this link.");
// Fetch the look's typeface first (for at most a second), so the first message is drawn in it rather than in a stand-in.
const fonts = fontsReady(faces, 1000);
if (params.get("demo") === "1") {
  fonts.then(() => {
    if (both) {
      // practice for two chats: the made-up messages take turns being TikTok's and Twitch's (gifts are always TikTok's)
      fakeSource(takingTurns(scoped(feed, "tiktok"), scoped(feed, "twitch")), practicePace);
    } else fakeSource(feed, practicePace);
  });
} else if (sources.length) {
  if (feed.pictures && sources.some((s) => s.platform === "twitch")) extra(stage.dataset.av);
  // A real chat starts connecting at once instead of waiting for the typeface (connecting takes seconds, and the typeface is nearly always in by then).
  // What arrives before the typeface is in waits its turn, in order, so the first message is still drawn in the right face.
  let ready = false;
  const waiting = [];
  fonts.then(() => { ready = true; waiting.splice(0).forEach((run) => run()); });
  const later = (run) => (...args) => (ready ? run(...args) : waiting.push(() => run(...args)));
  const held = Object.fromEntries(["add", "removeById", "removeUser", "clear", "clearWhere"].map((k) => [k, later((...a) => feed[k](...a))]));
  const opts = { relay: relayForPage(), plusRelay: plusRelayForPage(), plusCode: plusCodeFromParams(params), assumeRelay: true, keepTrying: true };
  if (both) {
    const parts = {};
    for (const { platform, channel } of sources) {
      connectTo([scoped(held, platform)], platform, channel, (status) => {
        parts[platform] = status;
        say(noteFor(parts, statusText));
      }, opts);
    }
  } else {
    const [{ platform, channel }] = sources;
    connectTo([held], platform, channel, (status) => {
      say(status.state === "connected" || status.state === "stopped" ? "" : statusText(status));
    }, opts);
  }
}
