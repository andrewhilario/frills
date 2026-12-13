// Transparent Throne King LIVE mini-game overlay for OBS / TikTok LIVE Studio.
//   /overlay/throne/?channel=yourname&layout=royal&mode=cumulative
//   add &demo=1 for a looping crown battle demo.

import { THRONE, ThroneEngine } from "./throne.js";
import { createThroneView } from "./throne-view.js";
import { bothFromParams, channelFromParams, connectEvents, platformFromParams } from "./widget-overlay.js";
import { createSounds } from "./sounds.js";
import { fontsReady, generalFaces } from "./look.js";

const params = new URLSearchParams(location.search);
const platform = platformFromParams(params);
const both = bothFromParams(params);
const settings = THRONE.sanitize(THRONE.fromParams(params));
const channel = channelFromParams(params, platform);
const demo = params.get("demo") === "1";

const note = document.getElementById("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };

const storeKey = !demo && channel && settings.keep ? `frills:throne:${channel}` : "";
const saveState = (snap) => {
  if (!storeKey) return;
  try { localStorage.setItem(storeKey, JSON.stringify(snap)); } catch { /* ignore */ }
};
const loadState = () => {
  if (!storeKey) return null;
  try { return JSON.parse(localStorage.getItem(storeKey) ?? "null"); } catch { return null; }
};

const sounds = createSounds();
const view = createThroneView(document.getElementById("throne"));
view.apply(settings);

const engine = new ThroneEngine(settings, {
  onChange: (snap) => {
    view.render(snap);
    saveState(engine.exportState());
  },
  onDethrone: (ev) => {
    view.celebrate(ev);
    if (settings.dethroneSound && settings.dethroneSound !== "none") {
      sounds.play(settings.dethroneSound, { volume: 70, tier: 3 });
    }
  },
});

const restored = loadState();
if (restored) engine.restoreState(restored);
else view.render(engine.snapshot);

setInterval(() => engine.tick(), 1000);

window.addEventListener("frills:cloud-cmd", (e) => {
  const raw = String(e.detail?.cmd ?? "");
  if (raw === "throne:demo") engine.simulateDethrone();
  else if (raw === "throne:reset") {
    view.clear();
    engine.reset();
    if (storeKey) { try { localStorage.removeItem(storeKey); } catch { /* ignore */ } }
  }
});

if (demo) {
  fontsReady(generalFaces(settings), 1000).then(() => {
    engine.simulateDethrone();
    setInterval(() => {
      if (engine.dethroneCount >= 5) engine.reset();
      engine.simulateDethrone();
    }, 4500);
  });
} else if (!channel) {
  say("Add ?channel=yourname to this link.");
} else {
  const fonts = fontsReady(generalFaces(settings), 1000);
  connectEvents({
    channel,
    platform,
    both,
    events: platform === "twitch" ? ["sub", "subgift", "bits"] : platform === "both" ? ["gift", "sub", "subgift", "bits"] : ["gift"],
    onChat: (msg) => fonts.then(() => engine.addChat(msg)),
    onAlert: (ev) => fonts.then(() => engine.addEvent(ev)),
    say,
  });
}
