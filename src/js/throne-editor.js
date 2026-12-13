// Throne King LIVE mini-game editor page (TikTok LIVE, Twitch, or Both).

import { THRONE, ThroneEngine } from "./throne.js";
import { createThroneView } from "./throne-view.js";
import { startWidgetEditor } from "./widget-editor.js";
import { createSounds } from "./sounds.js";

const sounds = createSounds();

startWidgetEditor({
  widget: THRONE,
  storeKey: "frills:throne:editor:v1",
  overlayPath: "/overlay/throne/",
  needs: "roles",
  platforms: ["tiktok", "twitch", "both"],
  events: (p) => (p === "twitch" ? ["sub", "subgift", "bits"] : p === "both" ? ["gift", "sub", "subgift", "bits"] : ["gift"]),
  idleHint: (p) => (p === "twitch"
    ? "Type your Twitch channel, or click the test buttons above without connecting."
    : p === "both"
      ? "Type your TikTok @name and Twitch channel so supporters from both platforms battle for the crown."
      : "Type your TikTok name, or frills_demo for made-up gifts. The test buttons above work without connecting."),
  create(host, settings) {
    let current = settings;
    const view = createThroneView(host);
    const engine = new ThroneEngine(settings, {
      onChange: (snap) => view.render(snap),
      onDethrone: (ev) => {
        view.celebrate(ev);
        if (current.dethroneSound && current.dethroneSound !== "none") {
          sounds.play(current.dethroneSound, { volume: 70, tier: 3 });
        }
      },
    });
    view.apply(settings);
    // Start preview with a reigning monarch so the streamer immediately sees the crown card
    engine.addDrop({ user: "mochi_bun", name: "Mochi Bun", score: 500, label: "Money Gun" });
    setInterval(() => engine.tick(), 1000);

    return {
      apply(next) {
        current = next;
        view.apply(next);
        engine.setSettings(next);
      },
      onChat: (msg) => engine.addChat(msg),
      onEvent: (ev) => engine.addEvent(ev),
      tests: {
        dethrone: async () => {
          await sounds.unlock();
          engine.simulateDethrone();
        },
        defend: () => {
          const king = engine.king;
          if (king) engine.addDrop({ user: king.userKey, name: king.name, score: 150, label: "Boost" });
          else engine.simulateDethrone();
        },
        reset: () => {
          view.clear();
          engine.reset();
        },
      },
    };
  },
});
