// Giveaways & keyword raffle editor page (TikTok LIVE, Twitch, or Both).

import { GIVEAWAY, GiveawayEngine } from "./giveaway.js";
import { createGiveawayView } from "./giveaway-view.js";
import { playWheelTick } from "./widgets-view.js";
import { startWidgetEditor } from "./widget-editor.js";
import { createSounds } from "./sounds.js";

const sounds = createSounds();

startWidgetEditor({
  widget: GIVEAWAY,
  storeKey: "frills:giveaway:editor:v1",
  overlayPath: "/overlay/giveaway/",
  needs: "roles",
  platforms: ["tiktok", "twitch", "both"],
  events: (p) => (p === "twitch" ? ["sub", "subgift", "bits"] : p === "both" ? ["gift", "sub", "subgift", "bits"] : ["gift"]),
  idleHint: (p) => (p === "twitch"
    ? "Type your Twitch channel, or click the test buttons above without connecting."
    : p === "both"
      ? "Type your TikTok @name and Twitch channel to pull raffle entries from both chats at once."
      : "Type your TikTok name, or frills_demo for made-up chat. The test buttons above work without connecting."),
  create(host, settings) {
    let current = settings;
    const view = createGiveawayView(host, {
      onTick: () => { if (current.tickSound) playWheelTick(); },
      onWin: () => {
        if (current.winSound && current.winSound !== "none") {
          sounds.play(current.winSound, { volume: 70, tier: 3 });
        }
      },
    });

    const engine = new GiveawayEngine(settings, {
      onChange: (snap) => view.render(snap),
      onDrawStart: async (drawData) => {
        await view.rollTo(drawData, { rollMs: (current.rollSec || 4) * 1000 });
        engine.finishDraw();
      },
    });

    view.apply(settings);
    // Start the editor preview with 3 sample entrants so the streamer immediately sees how it looks
    engine.addSamples(3);

    return {
      apply(next) {
        current = next;
        view.apply(next);
        engine.setSettings(next);
      },
      onChat: (msg) => engine.addChat(msg),
      onEvent: (ev) => engine.addEvent(ev),
      tests: {
        sample: () => {
          engine.addSamples(5);
        },
        draw: async () => {
          await sounds.unlock();
          if (engine.entries.length === 0) engine.addSamples(5);
          engine.draw();
        },
        reroll: async () => {
          await sounds.unlock();
          if (engine.entries.length < 2) engine.addSamples(5);
          engine.draw({ excludeLastWinner: true });
        },
        toggle: () => {
          if (engine.state === "open") engine.close();
          else engine.open();
        },
        clear: () => {
          view.clear();
          engine.clear();
        },
      },
    };
  },
});
