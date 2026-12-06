// The Follower Goal overlay: what a streaming app opens. A see-through page with one progress bar.
//   /overlay/goal/?channel=yourname&platform=tiktok&type=follow&target=150&step=25      your account (type: follow, gift or like)
//   add &demo=1 to see practice events instead of a real account

import { GOAL, GOAL_TYPES, GoalState, goalAmount, loadGoal, saveGoal } from "./goal.js";
import { createGoalView } from "./widgets-view.js";
import { channelFromParams, connectEvents, bothFromParams, platformFromParams } from "./widget-overlay.js";
import { fontsReady, generalFaces } from "./look.js";
import { createSounds } from "./sounds.js";
import { practiceName } from "./fake-alerts.js";
import { FollowReader, validCode } from "./follow-bridge.js";

const params = new URLSearchParams(location.search);
const platform = platformFromParams(params);
const both = bothFromParams(params);
const settings = GOAL.sanitize(GOAL.fromParams(params));
// ?pace=1500 makes the practice (demo) events come about that many milliseconds apart: handy for trying a look, or for filming it
const demoPace = Number(params.get("pace")) ? Math.min(10000, Math.max(300, Number(params.get("pace")))) : 0; // (no pace, or not a number: the usual speed)

const note = document.getElementById("note");
const say = (text) => { note.hidden = !text; note.textContent = text; };
const channel = channelFromParams(params, platform);
const demo = params.get("demo") === "1";
const persist = !demo && Boolean(channel) && (settings.keep || params.has("_cv"));

const sounds = createSounds();
const view = createGoalView(document.getElementById("goal"));
view.apply(settings);
const remembered = persist ? loadGoal(globalThis.localStorage, channel, settings.type) : null;
const state = new GoalState(settings, {
  gained: remembered?.gained ?? 0,
  target: remembered?.goal,
  onGain: (gain) => view.gain(gain),
  onChange: (snapshot) => {
    view.update(snapshot);
    if (persist) saveGoal(globalThis.localStorage, channel, state);
  },
  onReach: async () => {
    if (settings.celebrate) {
      sounds.play(settings.celebrateSound, { volume: 70, tier: 3 }); // ("No sound" is not a sound, so it plays nothing)
      await view.celebrate(settings.celebrateText);
    }
    state.raise();
  },
});
view.update(state.snapshot);

window.addEventListener("frills:cloud-cmd", (e) => {
  const raw = String(e.detail?.cmd ?? "");
  const val = Math.max(1, Math.round(Number(e.detail?.value) || 1));
  if (raw === "goal:reset") {
    state.reset();
    if (persist) saveGoal(globalThis.localStorage, channel, state);
  } else if (raw === "goal:reach") {
    state.add(Math.max(1, state.goal - state.value), "Stream Deck");
  } else if (raw === "goal:add") {
    state.add(val, "Stream Deck");
  }
});

if (demo) {
  fontsReady(generalFaces(settings), 1000).then(() => {
    const type = GOAL_TYPES[settings.type] ?? GOAL_TYPES.follow;
    const send = () => { state.add(Math.max(1, Math.round(type.small * (1 + Math.random() * 2))), practiceName()); setTimeout(send, demoPace ? demoPace * (0.6 + Math.random() * 0.8) : 1800 + Math.random() * 2500); };
    send();
  });
} else if (!channel) {
  say("Add ?channel=yourname to this link.");
} else {
  const fonts = fontsReady(generalFaces(settings), 1000); // the connection starts at once; only drawing waits for the font
  // Twitch follows do not come in Twitch's chat connection: the streamer's logged-in tab puts them in a small post box and this reads it (as the alerts do).
  const boxCode = settings.type === "follow" && (platform === "twitch" || platform === "both") ? validCode(params.get("follows")) : "";
  if (boxCode) new FollowReader({ code: boxCode, onFollow: (f) => fonts.then(() => state.add(1, f.name)) }).start();
  connectEvents({
    channel,
    platform,
    both,
    events: settings.type === "sub" ? ["sub", "subgift"] : [GOAL_TYPES[settings.type].kind],
    onAlert: (event) => fonts.then(() => { const n = goalAmount(settings.type, event); if (n) state.add(n, event.name); }),
    // The account's real follower count: the bar starts from it instead of from the number typed in the editor.
    onInfo: (info) => { if (info.followers && settings.type === "follow" && settings.fromLive) fonts.then(() => state.setLive(info.followers)); },
    say,
  });
}
