// The floating hearts editor page. Practice likes rise in the preview until real ones come.

import { HEARTS } from "./hearts.js";
import { createHeartsView } from "./hearts-view.js";
import { startWidgetEditor } from "./widget-editor.js";
import { fakeLike, fakeLikeSource } from "./fake-alerts.js";

startWidgetEditor({
  widget: HEARTS,
  storeKey: "frills:hearts:v1",
  overlayPath: "/overlay/hearts/",
  events: ["like"],
  idleHint: "Type your TikTok name, or frills_demo to get made-up likes. The test buttons above work without connecting.",
  create(host, settings) {
    const view = createHeartsView(host);
    view.apply(settings);
    let practice = fakeLikeSource((event) => view.add(event), () => [700, 1600]);
    const stop = () => { practice?.stop(); practice = null; };
    return {
      apply: (next) => view.apply(next),
      onEvent(event) { stop(); view.add(event); },
      tests: {
        like: () => view.add(fakeLike({ count: 3 })),
        storm: () => { for (let i = 0; i < 12; i += 1) setTimeout(() => view.add(fakeLike({ count: 15 })), i * 150); },
        clear: () => { stop(); view.clear(); },
      },
    };
  },
});
