// The battle scoreboard editor page. A practice battle runs in the preview until a real one starts.

import { BATTLE, BattleBoard } from "./battle.js";
import { createBattleView } from "./battle-view.js";
import { startWidgetEditor } from "./widget-editor.js";
import { fakeBattleSource } from "./fake-alerts.js";

startWidgetEditor({
  widget: BATTLE,
  storeKey: "frills:battle:v1",
  overlayPath: "/overlay/battle/",
  needs: "battle",
  events: ["battle"],
  idleHint: "Type your TikTok name, or frills_demo to get a made-up battle. The test buttons above work without connecting.",
  create(host, settings) {
    const view = createBattleView(host);
    const board = new BattleBoard(settings, { onChange: (state) => view.render(state) });
    view.apply(settings);
    setInterval(() => board.tick(), 250);
    let practice = null;
    const stop = () => { practice?.stop(); practice = null; };
    const start = () => { stop(); practice = fakeBattleSource((e) => board.take(e), { seconds: 90, scores: [1240, 980] }); return practice; };
    start();
    return {
      apply(next) { board.settings = next; view.apply(next); },
      onEvent(event) { stop(); board.take(event); },
      tests: {
        start,
        you: () => (practice ?? start()).score(0),
        them: () => (practice ?? start()).score(1),
        finish: () => (practice ?? start()).finish(),
        clear: () => { stop(); board.clear(); },
      },
    };
  },
});
