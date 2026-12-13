// Live Chat Polls editor page (TikTok LIVE, Twitch, or Both).

import { POLL, PollEngine } from "./poll.js";
import { createPollView } from "./poll-view.js";
import { startWidgetEditor } from "./widget-editor.js";
import { createSounds } from "./sounds.js";

const sounds = createSounds();

startWidgetEditor({
  widget: POLL,
  storeKey: "frills:poll:editor:v1",
  overlayPath: "/overlay/poll/",
  needs: "roles",
  platforms: ["tiktok", "twitch", "both"],
  events: () => [],
  idleHint: (p) => (p === "twitch"
    ? "Type your Twitch channel, or click the test buttons above without connecting."
    : p === "both"
      ? "Type your TikTok @name and Twitch channel to collect votes from both chats at once."
      : "Type your TikTok name, or frills_demo for made-up chat. The test buttons above work without connecting."),
  create(host, settings) {
    let current = settings;
    const view = createPollView(host);
    const engine = new PollEngine(settings, {
      onChange: (snap) => view.render(snap),
      onClose: () => {
        if (current.winSound && current.winSound !== "none") {
          sounds.play(current.winSound, { volume: 65, tier: 2 });
        }
      },
    });
    view.apply(settings);
    engine.addSampleVotes(9);
    setInterval(() => engine.tick(), 1000);

    return {
      apply(next) {
        current = next;
        view.apply(next);
        engine.setSettings(next);
      },
      onChat: (msg) => engine.addChat(msg),
      onEvent: () => {},
      tests: {
        votes: () => engine.addSampleVotes(6),
        toggle: async () => {
          await sounds.unlock();
          if (engine.state === "open") engine.close();
          else engine.open();
        },
        reset: () => engine.reset(),
      },
    };
  },
});
