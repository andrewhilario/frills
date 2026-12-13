// Transparent Giveaways & Keyword Raffle overlay for OBS / TikTok LIVE Studio.
//   /overlay/giveaway/?channel=yourname&keyword=!enter&prize=Gift+Card
//   add &demo=1 for a looping preview with sample entrants and automatic draws.

import { GIVEAWAY, GiveawayEngine } from "./giveaway.js";
import { createGiveawayView } from "./giveaway-view.js";
import { playWheelTick } from "./widgets-view.js";
import { channelFromParams, connectEvents, bothFromParams, platformFromParams } from "./widget-overlay.js";
import { createSounds } from "./sounds.js";
import { fontsReady, generalFaces } from "./look.js";

const params = new URLSearchParams(location.search);
const platform = platformFromParams(params);
const both = bothFromParams(params);
const settings = GIVEAWAY.sanitize(GIVEAWAY.fromParams(params));
const channel = channelFromParams(params, platform);
const demo = params.get("demo") === "1";

const note = document.getElementById("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };

const storeKey = !demo && channel && settings.keep ? `frills:giveaway:${channel}` : "";
const saveState = (snap) => {
  if (!storeKey) return;
  try { localStorage.setItem(storeKey, JSON.stringify(snap)); } catch { /* private or full */ }
};
const loadState = () => {
  if (!storeKey) return null;
  try { return JSON.parse(localStorage.getItem(storeKey) ?? "null"); } catch { return null; }
};

const sounds = createSounds();
const view = createGiveawayView(document.getElementById("giveaway"), {
  onTick: () => { if (settings.tickSound) playWheelTick(); },
  onWin: () => {
    if (settings.winSound && settings.winSound !== "none") {
      sounds.play(settings.winSound, { volume: 70, tier: 3 });
    }
  },
});
view.apply(settings);

const engine = new GiveawayEngine(settings, {
  onChange: (snap) => {
    view.render(snap);
    saveState(engine.exportState());
  },
  onDrawStart: async (drawData) => {
    await view.rollTo(drawData, { rollMs: (settings.rollSec || 4) * 1000 });
    engine.finishDraw();
  },
});

const restored = loadState();
if (restored) engine.restoreState(restored);
else view.render(engine.snapshot);

window.addEventListener("frills:cloud-cmd", (e) => {
  const raw = String(e.detail?.cmd ?? "");
  if (raw === "giveaway:open") {
    engine.open();
  } else if (raw === "giveaway:close") {
    engine.close();
  } else if (raw === "giveaway:draw") {
    if (engine.entries.length > 0) engine.draw({ excludeLastWinner: engine.state === "winner" });
  } else if (raw === "giveaway:clear") {
    view.clear();
    engine.clear();
    if (storeKey) { try { localStorage.removeItem(storeKey); } catch { /* ignore */ } }
  }
});

if (demo) {
  fontsReady(generalFaces(settings), 1000).then(() => {
    let phase = 0;
    const step = () => {
      if (phase === 0) {
        engine.clear();
        engine.addSamples(3);
      } else if (phase === 1) {
        engine.addSamples(2);
      } else if (phase === 2) {
        engine.draw();
      }
      phase = (phase + 1) % 4;
    };
    step();
    setInterval(step, 4200);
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
