// Transparent Live Chat Polls overlay for OBS / TikTok LIVE Studio.
//   /overlay/poll/?channel=yourname&question=Next+game%3F&options=Valorant,Cozy+Indie
//   add &demo=1 for a live looping demo.

import { POLL, PollEngine } from "./poll.js";
import { createPollView } from "./poll-view.js";
import { bothFromParams, channelFromParams, connectEvents, platformFromParams } from "./widget-overlay.js";
import { createSounds } from "./sounds.js";
import { fontsReady, generalFaces } from "./look.js";

const params = new URLSearchParams(location.search);
const platform = platformFromParams(params);
const both = bothFromParams(params);
const settings = POLL.sanitize(POLL.fromParams(params));
const channel = channelFromParams(params, platform);
const demo = params.get("demo") === "1";

const note = document.getElementById("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };

const storeKey = !demo && channel && settings.keep ? `frills:poll:${channel}` : "";
const saveState = (snap) => {
  if (!storeKey) return;
  try { localStorage.setItem(storeKey, JSON.stringify(snap)); } catch { /* ignore */ }
};
const loadState = () => {
  if (!storeKey) return null;
  try { return JSON.parse(localStorage.getItem(storeKey) ?? "null"); } catch { return null; }
};

const sounds = createSounds();
const view = createPollView(document.getElementById("poll"));
view.apply(settings);

const engine = new PollEngine(settings, {
  onChange: (snap) => {
    view.render(snap);
    saveState(engine.exportState());
  },
  onClose: () => {
    if (settings.winSound && settings.winSound !== "none") {
      sounds.play(settings.winSound, { volume: 65, tier: 2 });
    }
  },
});

const restored = loadState();
if (restored) engine.restoreState(restored);
else view.render(engine.snapshot);

setInterval(() => engine.tick(), 1000);

window.addEventListener("frills:cloud-cmd", (e) => {
  const raw = String(e.detail?.cmd ?? "");
  if (raw === "poll:open") engine.open();
  else if (raw === "poll:close") engine.close();
  else if (raw === "poll:reset") {
    engine.reset();
    if (storeKey) { try { localStorage.removeItem(storeKey); } catch { /* ignore */ } }
  }
});

if (demo) {
  fontsReady(generalFaces(settings), 1000).then(() => {
    let phase = 0;
    const step = () => {
      if (phase === 0) { engine.reset(); engine.addSampleVotes(5); }
      else if (phase === 1 || phase === 2) engine.addSampleVotes(4);
      else engine.close();
      phase = (phase + 1) % 4;
    };
    step();
    setInterval(step, 3500);
  });
} else if (!channel) {
  say("Add ?channel=yourname to this link.");
} else {
  const fonts = fontsReady(generalFaces(settings), 1000);
  connectEvents({
    channel,
    platform,
    both,
    events: [],
    onChat: (msg) => fonts.then(() => engine.addChat(msg)),
    onAlert: () => {},
    say,
  });
}
