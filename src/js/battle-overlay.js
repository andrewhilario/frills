// The battle scoreboard overlay: what a streaming app opens. A see-through page that is empty until a battle starts.
//   /overlay/battle/?channel=yourname        your account
//   add &demo=1 to see a practice battle instead of a real account

import { BATTLE, BattleBoard } from "./battle.js";
import { createBattleView } from "./battle-view.js";
import { channelFromParams, connectEvents } from "./widget-overlay.js";
import { fakeBattleSource } from "./fake-alerts.js";
import { fontsReady, generalFaces } from "./look.js";

const params = new URLSearchParams(location.search);
const settings = BATTLE.sanitize(BATTLE.fromParams(params));
const note = document.getElementById("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };
const channel = channelFromParams(params);

const view = createBattleView(document.getElementById("battle"));
view.apply(settings);
const board = new BattleBoard(settings, { onChange: (state) => view.render(state) });
setInterval(() => board.tick(), 250);

const fonts = fontsReady(generalFaces(settings), 1000); // the connection starts at once; only drawing waits for the font
if (params.get("demo") === "1") fonts.then(() => fakeBattleSource((e) => board.take(e)));
else if (!channel) say("Add ?channel=yourname to this link.");
else connectEvents({ channel, events: ["battle"], needs: "battle", onAlert: (event) => fonts.then(() => board.take(event)), say });
