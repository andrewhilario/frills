// OBS & Stream Actions overlay (/overlay/actions/): transparent Browser Source for OBS Studio.
// Listens to TikTok LIVE, Twitch, or Both chat commands & stream events and runs configured OBS WebSocket v5
// actions (clips, instant replay cam, scenes, sources, filters, mute, media, text, hotkeys) plus Frills sounds/banners.
// Free links run up to 10 actions; Frills Plus cloud overlays (/o/<id>) and Plus links unlock unlimited actions.

import {
  ACTIONS,
  ActionEngine,
  FREE_ACTIONS_LIMIT,
  FREE_STICKY_NOTES_LIMIT,
  PLUS_ACTIONS_LIMIT,
  createObsStepExecutor,
  createVtsStepExecutor,
  createWebhookStepExecutor,
  decodeRules,
  hasFreeVtsSteps,
  hasVtsSteps,
} from "./actions.js";
import { ObsClient, localSecretsFromHash } from "./obs-ws.js";
import { SlobsClient } from "./slobs-ws.js";
import { VtsClient } from "./vts-ws.js";
import { createActionsView } from "./widgets-view.js";
import { bothFromParams, channelFromParams, connectEvents, platformFromParams } from "./widget-overlay.js";
import { isPlusCode, plusCodeFromParams } from "./plus-relay.js";
import { createSounds } from "./sounds.js";
import { fontsReady, generalFaces } from "./look.js";
import { FollowReader, validCode } from "./follow-bridge.js";

const params = new URLSearchParams(location.search);
const platform = platformFromParams(params);
const both = bothFromParams(params);
const settings = ACTIONS.sanitize(ACTIONS.fromParams(params));
const isPlus = params.has("_cv") || isPlusCode(plusCodeFromParams(params));
const limit = isPlus ? PLUS_ACTIONS_LIMIT : FREE_ACTIONS_LIMIT;
const rules = decodeRules(settings.rules, { limit });
const VTS_OVERLAY_TOKEN_KEY = "frills:vts:overlay-token:v1";
function readStoredToken() {
  try { return String(localStorage.getItem(VTS_OVERLAY_TOKEN_KEY) ?? "").trim(); } catch { return ""; }
}
function writeStoredToken(tok) {
  try {
    const clean = String(tok ?? "").trim();
    if (clean) localStorage.setItem(VTS_OVERLAY_TOKEN_KEY, clean);
    else localStorage.removeItem(VTS_OVERLAY_TOKEN_KEY);
  } catch { /* storage blocked */ }
}

const { obsPass: obsPassword, vtsToken: hashVtsToken } = localSecretsFromHash(location.hash);
const initialVtsToken = hashVtsToken || readStoredToken();

const note = document.getElementById("note");
const noteLocal = document.getElementById("note-local");
const say = (text) => { if (!note) return; note.hidden = !text; note.textContent = text; };
let obsNote = "";
let vtsNote = "";
const syncLocalNote = () => {
  if (!noteLocal) return;
  const combined = [obsNote, vtsNote].filter(Boolean).join(" · ");
  noteLocal.hidden = !combined;
  noteLocal.textContent = combined;
};
const channel = channelFromParams(params, platform);
const demo = params.get("demo") === "1";

const sounds = createSounds();
const view = createActionsView(document.getElementById("actions"));
view.apply(settings);

const needsObs = rules.some((r) => r.enabled && r.steps.some((s) => s.type.startsWith("obs.")));
const isSlobs = settings.obsApp === "slobs";
let obs = null;
if (!demo && needsObs) {
  const onStudioStatus = async ({ state, detail }) => {
    if (state === "connected") {
      obsNote = "";
      syncLocalNote();
      if (settings.obsAutoStart) {
        const st = await obs.call("GetReplayBufferStatus").catch(() => null);
        if (st && !st.outputActive) obs.call("StartReplayBuffer").catch(() => {});
      }
    } else if (state === "auth-error") {
      obsNote = detail || (isSlobs ? "Streamlabs API token was rejected." : "OBS WebSocket password was rejected.");
      syncLocalNote();
    } else if (state === "error") {
      obsNote = detail || (isSlobs ? "Could not reach Streamlabs Desktop." : "Could not reach OBS WebSocket.");
      syncLocalNote();
    }
  };
  obs = isSlobs
    ? new SlobsClient({ port: settings.obsPort, token: obsPassword, reconnect: true, onStatus: onStudioStatus })
    : new ObsClient({ port: settings.obsPort, password: obsPassword, reconnect: true, onStatus: onStudioStatus });
  obs.connect().catch(() => {});
}

// Free links connect to VTube Studio for live automatic named sticky notes (up to 10 on screen at once);
// Frills Plus unlocks unlimited automatic sticky notes plus all other VTS actions (hotkeys, props, expressions, moves, tints).
// Self-pairs via VTube Studio's native Allow dialog if #vtsToken was stripped (e.g. cloud /o/<id> links or streaming apps that drop URL hashes)
// and caches the granted token inside this streaming app's localStorage so sticky notes keep running with the browser closed.
const needsVts = isPlus ? hasVtsSteps(rules) : hasFreeVtsSteps(rules);
let vts = null;
if (!demo && needsVts) {
  vts = new VtsClient({
    port: settings.vtsPort,
    token: initialVtsToken,
    reconnect: true,
    interactiveAuth: true,
    onToken: (tok) => writeStoredToken(tok),
    onStatus: ({ state, detail }) => {
      if (state === "connected") {
        if (vts?.token) writeStoredToken(vts.token);
        vtsNote = "";
      } else if (state === "connecting" && /Allow/i.test(detail)) {
        vtsNote = detail;
      } else if (state === "auth-error") {
        writeStoredToken("");
        vtsNote = detail || "VTube Studio permission denied. Reload this source and click Allow in VTube Studio.";
      } else if (state === "error") {
        vtsNote = detail
          ? `${detail} (If VTube Studio API is already on, this streaming app may block local PC connections.)`
          : `Could not reach VTube Studio on port ${settings.vtsPort}.`;
      }
      syncLocalNote();
    },
  });
  vts.connect().catch(() => {});
}

const obsExecutor = createObsStepExecutor(obs, {
  defaultReplaySource: () => settings.replaySource || (isSlobs ? "Instant Replay" : "Frills Replay Cam"),
  replayLayout: () => (settings.replayFrame === "full" ? "full" : "pip"),
  previewFallback: demo,
  onReplayStart: (info) => view.showReplay(info),
  onReplayEnd: () => view.hideReplay(),
  onToast: (t) => view.showToast(t),
});

const vtsExecutor = createVtsStepExecutor(vts, {
  previewFallback: demo,
  maxStickyNotes: isPlus ? 0 : FREE_STICKY_NOTES_LIMIT,
  allowPlusShapes: isPlus || demo,
  onToast: (t) => view.showToast(t),
});

const webhookExecutor = createWebhookStepExecutor({
  previewFallback: demo,
  onToast: (t) => view.showToast(t),
});

const engine = new ActionEngine({
  rules,
  limit,
  allowVts: isPlus || demo,
  channel: both ? both.tiktok : channel,
  runObs: (step, runCtx) => obsExecutor.run(step, runCtx),
  runVts: (step, runCtx) => vtsExecutor.run(step, runCtx),
  runWebhook: (step, runCtx) => webhookExecutor.run(step, runCtx),
  playSound: (soundId, opts) => { if (soundId && soundId !== "none") sounds.play(soundId, { volume: opts?.volume ?? 75, tier: 2 }); },
  showBanner: (banner) => view.showToast(banner),
});

window.addEventListener("frills:cloud-cmd", (e) => {
  const raw = String(e.detail?.cmd ?? "");
  if (raw.startsWith("actions:run:")) {
    const ruleId = raw.slice("actions:run:".length).trim();
    if (ruleId) engine.runRule(ruleId, { who: "Stream Deck", label: "Remote tap" });
  } else if (raw === "actions:clear") {
    obsExecutor.clear();
    vtsExecutor.clear();
    engine.clear();
    view.clear();
  }
});

window.addEventListener("pagehide", () => {
  obsExecutor.clear();
  vtsExecutor.clear();
  engine.clear();
  obs?.close();
  vts?.close();
});

if (demo) {
  fontsReady(generalFaces(settings), 1000).then(() => {
    let step = 0;
    const cycle = () => {
      if (step % 2 === 0) {
        view.showToast({ title: "Clip saved", text: "Pond Pal · !clip", fx: "sparkles", ms: 3200 });
      } else {
        view.showReplay({ badge: "REPLAY", who: "Mochi Bun", label: "Galaxy", durationSec: 3.2 });
        setTimeout(() => view.hideReplay(), 3200);
      }
      step += 1;
    };
    cycle();
    setInterval(cycle, 5000);
  });
} else if (!channel) {
  say("Add ?channel=yourname to this link.");
} else {
  const fonts = fontsReady(generalFaces(settings), 1000);
  const events = platform === "twitch"
    ? ["follow", "sub", "subgift", "bits", "raid"]
    : platform === "both"
      ? ["follow", "gift", "share", "like", "sub", "subgift", "bits", "raid"]
      : ["follow", "gift", "share", "like"];
  // Twitch follows and redeemed channel point rewards reach this page another way: the streamer's logged-in tab puts each one in a small post box
  // and this reads the box (the same one the alerts use). Without it a Twitch "new follower" or "channel point reward" action could never run.
  const boxCode = (platform === "twitch" || platform === "both") ? validCode(params.get("follows")) : "";
  if (boxCode) {
    new FollowReader({
      code: boxCode,
      onFollow: (f) => fonts.then(() => engine.handleEvent({ kind: "follow", id: f.id, user: f.user, name: f.name })),
      onRedeem: (r) => fonts.then(() => engine.handleEvent({ kind: "redeem", id: r.id, user: r.user, name: r.name, reward: r.reward, cost: r.cost, input: r.input })),
    }).start();
  }
  connectEvents({
    channel,
    platform,
    both,
    events,
    onChat: (msg) => fonts.then(() => engine.handleChat(msg)),
    onAlert: (ev) => fonts.then(() => engine.handleEvent(ev)),
    say,
  });
}
