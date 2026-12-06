// Shared Twitch follower auth + EventSub watcher + follow-bridge widget used by editors that support Twitch follows
// (Alerts and Rotating Highlights). Binds to #tw-status, #tw-login-btn, #tw-logout-btn, #tw-test-follower, #follows-on,
// #follows-state, and reads data-client / data-ticker from #main. An editor that also shows redeemed channel point rewards
// (Alerts) passes `points: true`, which turns on #points-box: #points-on, #points-state, #tw-points-btn and #tw-test-redeem.

import { FollowPublisher, FollowReader, followIdentity, followsOn, pointsOn, setFollowsOn, setPointsOn } from "./follow-bridge.js";
import { FollowWatcher, REDIRECT_PATH, beginLogin, clearLogin, hasPoints, loadLogin, validate } from "./twitch-follows.js";

const $ = (id) => document.getElementById(id);
const hasTwitch = (p) => p === "twitch" || p === "both";

function startClock(tickerJs, fn, every) {
  try {
    if (tickerJs) {
      const worker = new Worker(tickerJs);
      worker.onmessage = fn;
      worker.postMessage({ every });
      return { stop: () => worker.terminate() };
    }
  } catch {}
  const id = setInterval(fn, every);
  return { stop: () => clearInterval(id) };
}

/**
 * Wires the Twitch follows bridge box in an editor.
 * `getPlatform()` returns `"tiktok"` or `"twitch"`.
 * `onFollow(event, { fromWatcher })` receives `{ kind: "follow", id, user, name, avatar: "" }` when a new or test follower arrives.
 * `onRedeem(event, { fromWatcher })` (with `points: true`) receives `{ kind: "redeem", id, user, name, reward, cost, input, avatar: "" }` for a redeemed channel point reward.
 * `onChanged()` is called whenever the checkbox state changes and the copied link may need updating.
 */
export function mountFollowBox({ getPlatform, onFollow, onRedeem, onChanged, points = false } = {}) {
  const mainEl = $("main");
  const clientId = mainEl?.dataset?.client || "";
  const tickerJs = mainEl?.dataset?.ticker || "";
  const redirectUri = location.origin + REDIRECT_PATH;

  const twStatus = $("tw-status");
  const twLoginBtn = $("tw-login-btn");
  const twLogoutBtn = $("tw-logout-btn");
  const twTestFollowerBtn = $("tw-test-follower");
  const followsBox = $("follows-on");
  const followsNote = $("follows-state");
  const pointsBox = points ? $("points-box") : null; // the channel points part: only for an editor that asked for it
  const pointsCheck = $("points-on");
  const pointsNote = $("points-state");
  const pointsAllowBtn = $("tw-points-btn");
  const twTestRedeemBtn = $("tw-test-redeem");
  if (pointsBox) pointsBox.hidden = false;
  const wantsPoints = () => Boolean(pointsBox && pointsCheck?.checked);
  let granted = false; // whether the Twitch login on this browser may see channel points (known after it is checked)

  const identity = followIdentity();
  let lastError = 0;
  const publisher = new FollowPublisher({
    code: identity.code,
    key: identity.key,
    onError: (status) => { lastError = status; },
  });

  let watcher = null;
  let watcherState = ""; // what the listener last said: connecting, listening, reconnecting...
  let watcherDetail = "";
  let watcherClock = null;
  let followsTimer = 0;
  let followReader = null;
  const seenFollowIds = new Set();

  function stopWatcher() {
    watcher?.stop();
    watcher = null;
    watcherState = "";
    watcherDetail = "";
    watcherClock?.stop();
    watcherClock = null;
  }

  /** What to say while the listener has not got Twitch's yes: the reason it gave, or that it is still connecting. */
  function reconnectingNote() {
    if (watcherState === "reconnecting") return `${watcherDetail || "Lost the connection to Twitch."} Trying again by itself. New followers are not seen until this says it is running.`;
    return "Connecting to Twitch… New followers are not seen until this says it is running.";
  }

  function deliver(follow, fromWatcher) {
    if (follow.id && seenFollowIds.has(follow.id)) return;
    if (follow.id) seenFollowIds.add(follow.id);
    onFollow?.({ kind: "follow", id: follow.id, user: follow.user, name: follow.name, avatar: "" }, { fromWatcher });
  }

  async function onTwitchFollow(follow) {
    await publisher.send(follow);
    deliver(follow, true);
  }

  /** A redeemed channel point reward: shown here, and (from Twitch itself) put in the post box for the overlay. */
  function deliverRedeem(r, fromWatcher) {
    if (r.id && seenFollowIds.has(r.id)) return;
    if (r.id) seenFollowIds.add(r.id);
    onRedeem?.({ kind: "redeem", id: r.id, user: r.user, name: r.name, reward: r.reward, cost: r.cost, input: r.input, avatar: "" }, { fromWatcher });
  }

  async function onTwitchRedeem(r) {
    await publisher.send({ ...r, kind: "redeem" });
    deliverRedeem(r, true);
  }

  /** What the channel points part says: nothing while it is off, what is missing, or that it is on. */
  function showPoints(state = "", detail = "") {
    if (!pointsBox) return;
    const login = loadLogin();
    const want = wantsPoints();
    const extra = $("follows-on-extra");
    if (extra) extra.textContent = want ? " and channel points" : "";
    if (pointsAllowBtn) pointsAllowBtn.hidden = !(want && login && !granted);
    if (twTestRedeemBtn) twTestRedeemBtn.hidden = !(want && login);
    if (!pointsNote) return;
    pointsNote.dataset.state = "";
    if (!want) pointsNote.textContent = "";
    else if (!login) pointsNote.textContent = "Log in with Twitch above and Twitch will ask for this permission too.";
    else if (!granted) { pointsNote.textContent = "Twitch needs one more yes to see channel points. Press Allow channel points."; pointsNote.dataset.state = "error"; }
    else if (state === "error") { pointsNote.textContent = detail || "Twitch would not start channel points."; pointsNote.dataset.state = "error"; }
    else if (state === "on") pointsNote.textContent = "Channel points are on: a redeemed reward shows up here and in your overlay.";
    else pointsNote.textContent = "Connecting to Twitch for channel points…";
  }

  function onWatcherStatus(s) {
    const before = watcherState;
    watcherState = s.state;
    watcherDetail = s.detail || "";
    // "Still here" goes to the overlay only once Twitch has said yes, so a window that cannot hear Twitch does not look as if it can.
    if (s.state === "listening" && before !== "listening") publisher.ping();
    if (!followsNote) return;
    if (s.state === "listening") {
      followsNote.textContent = "The Twitch follows page is running, so new followers will show up in your overlay.";
      followsNote.dataset.state = "";
    } else if (s.state === "connecting" || s.state === "reconnecting") {
      followsNote.textContent = reconnectingNote();
      followsNote.dataset.state = s.state === "reconnecting" ? "error" : "";
    } else if (s.state === "expired") {
      followsNote.textContent = "Your Twitch login has ended. Log in again.";
      followsNote.dataset.state = "error";
      stopWatcher();
      clearLogin();
      syncTwitchAuth();
    } else if (s.state === "error") {
      followsNote.textContent = s.detail || "Could not connect to Twitch.";
      followsNote.dataset.state = "error";
    }
  }

  async function startWatcher(login) {
    if (watcher || !clientId) return;
    watcher = new FollowWatcher({
      token: login.token,
      clientId,
      userId: login.userId,
      onFollow: onTwitchFollow,
      onStatus: onWatcherStatus,
      points: wantsPoints() && granted,
      onRedeem: onTwitchRedeem,
      onPoints: (p) => showPoints(p.state, p.detail),
    });
    watcher.start();
    watcherClock = startClock(tickerJs, async () => {
      if (watcherState === "listening") publisher.ping();
      if (Date.now() - (login.checkedAt ?? 0) > 3600 * 1000) {
        login.checkedAt = Date.now();
        const who = await validate(login.token);
        if (who.expired) onWatcherStatus({ state: "expired", detail: who.error });
      }
    }, 30000);
  }

  async function syncTwitchAuth() {
    if (!twStatus) return;
    const login = loadLogin();
    if (!login) {
      twStatus.textContent = clientId ? "Not logged in with Twitch." : "This site has no Twitch app set up yet.";
      twStatus.dataset.state = "";
      if (twLoginBtn) { twLoginBtn.hidden = false; twLoginBtn.disabled = !clientId; }
      if (twLogoutBtn) twLogoutBtn.hidden = true;
      if (twTestFollowerBtn) twTestFollowerBtn.hidden = true;
      granted = false;
      showPoints();
      stopWatcher();
      return;
    }
    twStatus.textContent = `Logged in as @${login.login}.`;
    twStatus.dataset.state = "";
    if (twLoginBtn) twLoginBtn.hidden = true;
    if (twLogoutBtn) twLogoutBtn.hidden = false;
    if (twTestFollowerBtn) twTestFollowerBtn.hidden = false;

    if (followsBox && !followsBox.checked) {
      followsBox.checked = true;
      setFollowsOn(true);
      onChanged?.();
    }

    const who = await validate(login.token);
    if (who.expired) {
      clearLogin();
      syncTwitchAuth();
      twStatus.textContent = who.error || "The Twitch login has ended. Log in again.";
      twStatus.dataset.state = "error";
      return;
    }

    granted = !who.error && hasPoints(who.scopes);
    showPoints();
    if (hasTwitch(getPlatform?.())) startWatcher(login);
  }

  async function checkFollows() {
    clearTimeout(followsTimer);
    if (!followsNote) return;
    if (!hasTwitch(getPlatform?.()) || !followsBox?.checked) { followsNote.textContent = ""; return; }
    const login = loadLogin();
    if (login && watcher) {
      const listening = watcherState === "listening";
      followsNote.textContent = listening ? "The Twitch follows page is running, so new followers will show up in your overlay." : reconnectingNote();
      followsNote.dataset.state = watcherState === "reconnecting" ? "error" : "";
      followsTimer = setTimeout(checkFollows, 10000);
      return;
    }
    try {
      const res = await fetch("/api/follows/" + identity.code, { cache: "no-store" });
      const data = await res.json();
      const alive = data.updatedAt > 0 && data.now - data.updatedAt < 180000;
      followsNote.textContent = alive
        ? "The Twitch follows page is running, so new followers will show up in your overlay."
        : "The Twitch follows page is not running. Open it, log in, and keep it open while you stream.";
      followsNote.dataset.state = "";
    } catch {
      followsNote.textContent = "";
    }
    followsTimer = setTimeout(checkFollows, 10000);
  }

  function syncFollowReader() {
    followReader?.stop();
    followReader = null;
    if (!hasTwitch(getPlatform?.()) || !followsBox?.checked) return;
    followReader = new FollowReader({
      code: identity.code,
      onFollow: (f) => deliver(f, false),
      onRedeem: (r) => deliverRedeem(r, false), // (only an editor that shows channel points asks for them; any other ignores them)
    }).start();
  }

  if (followsBox) followsBox.checked = followsOn();

  twLoginBtn?.addEventListener("click", () => {
    if (!clientId) return;
    twLoginBtn.disabled = true;
    try { sessionStorage.setItem("frills:twitch:return", location.pathname + location.search); } catch {}
    location.assign(beginLogin({ clientId, redirectUri, points: wantsPoints() }));
  });

  pointsAllowBtn?.addEventListener("click", () => {
    if (!clientId) return;
    pointsAllowBtn.disabled = true;
    try { sessionStorage.setItem("frills:twitch:return", location.pathname + location.search); } catch {}
    location.assign(beginLogin({ clientId, redirectUri, points: true }));
  });

  if (pointsCheck) pointsCheck.checked = pointsOn();
  pointsCheck?.addEventListener("change", () => {
    setPointsOn(pointsCheck.checked);
    stopWatcher(); // it starts again with or without channel points
    showPoints();
    syncTwitchAuth();
    onChanged?.();
  });

  twTestRedeemBtn?.addEventListener("click", async () => {
    const test = { id: `test-${Date.now()}`, user: "frills_test", name: "Frills Test", reward: "Hydrate!", cost: 500, input: "" };
    const sent = await publisher.send({ ...test, kind: "redeem" });
    deliverRedeem(test, true);
    if (pointsNote) {
      pointsNote.textContent = sent
        ? "Test reward sent! It pops up here in the preview and in your live overlay. This checks only the link to your overlay, not Twitch: to try a real one, redeem a reward yourself."
        : "Sent to preview. (Could not reach bridge server: " + lastError + ")";
      pointsNote.dataset.state = "";
    }
  });

  twLogoutBtn?.addEventListener("click", () => {
    stopWatcher();
    clearLogin();
    syncTwitchAuth();
    checkFollows();
  });

  twTestFollowerBtn?.addEventListener("click", async () => {
    const testFollow = { id: `test-${Date.now()}`, user: "frills_test", name: "Frills Test" };
    const sent = await publisher.send(testFollow);
    deliver(testFollow, true);
    if (followsNote) {
      followsNote.textContent = sent
        ? "Test follower sent! It pops up here in the preview and in your live overlay. This checks only the link to your overlay, not Twitch: to try a real one, follow your channel from a second Twitch account."
        : "Sent to preview. (Could not reach bridge server: " + lastError + ")";
      followsNote.dataset.state = "";
    }
  });

  followsBox?.addEventListener("change", () => {
    setFollowsOn(followsBox.checked);
    onChanged?.();
    checkFollows();
    syncFollowReader();
  });

  function sync() {
    if (hasTwitch(getPlatform?.())) syncTwitchAuth();
    else stopWatcher();
    showPoints();
    checkFollows();
    syncFollowReader();
  }

  return {
    sync,
    codeFor: (platform) => (hasTwitch(platform) && followsOn() ? identity.code : ""),
    stop() {
      stopWatcher();
      clearTimeout(followsTimer);
      followReader?.stop();
      followReader = null;
    },
  };
}
