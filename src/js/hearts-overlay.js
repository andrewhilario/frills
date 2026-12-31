// The floating hearts overlay: what a streaming app opens. A see-through page where hearts rise when viewers tap like.
//   /overlay/hearts/?channel=yourname        your account
//   add &demo=1 to see practice likes instead of a real account

import { HEARTS } from "./hearts.js";
import { createHeartsView } from "./hearts-view.js";
import { channelFromParams, connectEvents } from "./widget-overlay.js";
import { fakeLikeSource } from "./fake-alerts.js";

const params = new URLSearchParams(location.search);
const note = document.getElementById("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };
const channel = channelFromParams(params);

const view = createHeartsView(document.getElementById("hearts"));
view.apply(HEARTS.sanitize(HEARTS.fromParams(params)));

if (params.get("demo") === "1") fakeLikeSource((event) => view.add(event));
else if (!channel) say("Add ?channel=yourname to this link.");
else connectEvents({ channel, events: ["like"], onAlert: (event) => view.add(event), say });
