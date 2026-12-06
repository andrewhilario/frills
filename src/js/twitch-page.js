// The private Twitch follows page (/twitch/) and the page Twitch sends the person back to (/twitch/callback/). Nothing here is public: the pages are
// not listed. The Twitch login stays in this browser; only each new follower's name goes to Frills (the post box), so the alerts overlay can show it.
// With "channel points" ticked, the name and reward of each redeemed channel point reward go the same way.

import { FollowWatcher, REDIRECT_PATH, beginLogin, clearLogin, finishLogin, hasPoints, loadLogin, saveLogin, validate } from "./twitch-follows.js";
import { FollowPublisher, followIdentity, pointsOn, setPointsOn } from "./follow-bridge.js";

const root = document.getElementById("twitch");
const $ = (id) => document.getElementById(id);
const clientId = root.dataset.client || "";
const redirectUri = location.origin + REDIRECT_PATH;
const say = (el, text, bad = false) => { el.textContent = text; el.dataset.state = bad ? "error" : ""; };

async function callback() {
  const status = $("tw-status");
  if (!clientId) return say(status, "This site has no Twitch app set up yet.", true);
  const result = finishLogin(location.hash, location.search);
  history.replaceState(null, "", REDIRECT_PATH); // the login in the address is used once and is not left there
  if (result.error) return say(status, result.error, true);
  const who = await validate(result.token);
  if (who.error) return say(status, who.error, true);
  if (!who.scopes.includes("moderator:read:followers")) return say(status, "Twitch did not allow seeing your followers. Try again and say yes to that.", true);
  if (who.clientId !== clientId) return say(status, "That login belongs to a different app, so it was ignored.", true);
  saveLogin({ token: result.token, login: who.login, userId: who.userId, savedAt: Date.now() });
  say(status, "Connected. Taking you back…");
  let returnTo = "/alerts/?platform=twitch";
  try {
    returnTo = sessionStorage.getItem("frills:twitch:return") || returnTo;
    sessionStorage.removeItem("frills:twitch:return");
  } catch {}
  setTimeout(() => location.replace(returnTo), 600);
}

function main() {
  const loginBtn = $("tw-login-btn");
  const logoutBtn = $("tw-logout-btn");
  const listenCard = $("tw-listen-card");
  const identity = followIdentity();
  let lastError = 0; // the answer that stopped the last send: 0 means no connection
  const publisher = new FollowPublisher({ code: identity.code, key: identity.key, onError: (status) => { lastError = status; } });
  let watcher = null;
  let clock = null;
  let factsTimer = 0;
  let login = loadLogin();
  let granted = false; // whether this login may see channel points (known once it has been checked)
  let pointsState = { state: "", detail: "" };
  const pointsCheck = $("tw-points-on");
  const wantsPoints = () => Boolean(pointsCheck?.checked);
  let state = { state: "idle", detail: "" };
  let last = null; // the last thing sent to the post box
  const recent = [];

  /** A clock from a worker, which browsers do not slow down in a background tab; the page's own timer is the fallback. */
  function startClock(fn, every) {
    try {
      const worker = new Worker(root.dataset.ticker);
      worker.onmessage = fn;
      worker.postMessage({ every });
      return { stop: () => worker.terminate() };
    } catch {
      const id = setInterval(fn, every);
      return { stop: () => clearInterval(id) };
    }
  }

  /** What went wrong with a send, in words: the post box's own answers, not just "try again". */
  function problem(status) {
    if (status === 0) return "Could not reach Frills. Check your connection and try again.";
    if (status === 503) return "Frills' server is not ready for follows yet: its database is missing the follows tables. (The owner has to add them once; see worker/schema.sql.)";
    if (status === 507) return "Frills has too many follow boxes right now. Try again later.";
    if (status === 429) return "Too many follows at once. It will be sent in a moment.";
    if (status === 403) return "Frills did not accept this browser's key for your box. Reload this page and try again.";
    return `Could not send it (answer ${status}). Try again in a moment.`;
  }

  function facts() {
    const confirmed = watcher?.confirmedAt ? `yes, at ${new Date(watcher.confirmedAt).toLocaleTimeString()}` : login ? "not yet" : "-";
    const heard = watcher?.heard ? `${Math.max(0, Math.round((Date.now() - watcher.heard) / 1000))} seconds ago` : "-";
    const rows = [
      ["Twitch app (Client ID)", clientId ? clientId.slice(0, 6) + "…" : "not set"],
      ["Redirect address to register", redirectUri],
      ["Logged in as", login?.login || "-"],
      ["Allowed to", login ? (granted ? "see who follows your channel and which rewards are redeemed" : "see who follows your channel") : "-"],
      ["Channel points", wantsPoints() ? (watcher?.pointsConfirmedAt ? `yes, at ${new Date(watcher.pointsConfirmedAt).toLocaleTimeString()}` : granted ? "not yet" : "not allowed yet") : "off"],
      ["Listening", state.state],
      ["Twitch said yes to follow notifications", confirmed],
      ["Last message from Twitch", heard],
      ["Last sent to your alerts", last ?? "-"],
    ];
    $("tw-facts").replaceChildren(...rows.flatMap(([k, v]) => {
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = k;
      dd.textContent = v;
      return [dt, dd];
    }));
  }

  function drawRecent() {
    $("tw-recent").replaceChildren(...recent.map((r) => { const li = document.createElement("li"); li.textContent = r.reward ? `${r.name} redeemed ${r.reward} (${r.cost.toLocaleString("en-US")}) at ${r.when}` : `${r.name} followed at ${r.when}`; return li; }));
  }

  /** What the channel points part says: off, what is missing, or that it is on. */
  function showPoints() {
    const want = wantsPoints();
    $("tw-points-btn").hidden = !(want && login && !granted);
    $("tw-test-redeem").hidden = !(want && login);
    const note = $("tw-points-state");
    note.dataset.state = "";
    if (!want) note.textContent = "";
    else if (!login) note.textContent = "Log in with Twitch above and Twitch will ask for this permission too.";
    else if (!granted) { note.textContent = "Twitch needs one more yes to see channel points. Press Allow channel points."; note.dataset.state = "error"; }
    else if (pointsState.state === "error") { note.textContent = pointsState.detail; note.dataset.state = "error"; }
    else if (pointsState.state === "on") note.textContent = "Channel points are on: a redeemed reward shows up in the list below and in your alerts.";
    else note.textContent = "Connecting to Twitch for channel points…";
  }

  const words = {
    connecting: "Connecting to Twitch…",
    listening: "Listening. A new follower will show up here and in your alerts.",
    reconnecting: "Lost the connection to Twitch. Trying again by itself…",
    expired: "The Twitch login has ended. Log in again.",
    error: "Something went wrong.",
    stopped: "Stopped.",
  };

  function onStatus(s) {
    const before = state.state;
    state = s;
    say($("tw-listen-status"), s.detail && s.state !== "listening" ? s.detail : (s.state === "listening" && wantsPoints() && granted ? "Listening. A new follower or a redeemed reward will show up here and in your alerts." : words[s.state]) ?? "", s.state === "expired" || s.state === "error");
    if (s.state === "expired") { stopListening(); clearLogin(); login = null; show(); say($("tw-status"), s.detail || words.expired, true); }
    // The alerts are told "still here" only once Twitch has said yes: a tab that cannot hear Twitch must not look as if it can.
    else if (s.state === "listening" && before !== "listening") checkBox();
    facts();
  }

  async function onRedeem(r) {
    recent.unshift({ name: r.name, reward: r.reward, cost: r.cost, when: new Date().toLocaleTimeString() });
    recent.length = Math.min(recent.length, 8);
    drawRecent();
    const sent = await publisher.send({ ...r, kind: "redeem" });
    last = `${r.name} redeemed ${r.reward} (${sent ? "sent" : "waiting to be sent"})`;
    facts();
  }

  async function onFollow(follow) {
    recent.unshift({ name: follow.name, when: new Date().toLocaleTimeString() });
    recent.length = Math.min(recent.length, 8);
    drawRecent();
    const sent = await publisher.send(follow);
    last = `${follow.name} (${sent ? "sent" : "waiting to be sent"})`;
    facts();
  }

  function stopListening() {
    watcher?.stop();
    watcher = null;
    clock?.stop();
    clock = null;
    clearInterval(factsTimer);
  }

  /** Says "still here" to the post box, and tells the person if the box cannot be reached (so a broken box is not found out only when a follower is lost). */
  async function checkBox() {
    lastError = 0;
    const ok = await publisher.ping();
    const note = $("tw-test-note");
    if (!ok) say(note, problem(lastError), true);
    else if (note.dataset.state === "error") say(note, "The link to your alerts is working.");
  }

  async function startListening() {
    stopListening();
    pointsState = { state: "", detail: "" };
    watcher = new FollowWatcher({ token: login.token, clientId, userId: login.userId, onFollow, onStatus, points: wantsPoints() && granted, onRedeem, onPoints: (p) => { pointsState = p; showPoints(); facts(); } });
    watcher.start();
    factsTimer = setInterval(facts, 3000); // keeps "last message from Twitch" moving
    clock = startClock(async () => {
      if (state.state === "listening") checkBox(); // "still here", so the alerts editor can tell something is really listening
      if (Date.now() - (login.checkedAt ?? 0) > 3600 * 1000) { // Twitch asks apps to check the login once an hour
        login.checkedAt = Date.now();
        const who = await validate(login.token);
        if (who.expired) onStatus({ state: "expired", detail: who.error });
      }
    }, 30000);
  }

  async function show() {
    const on = Boolean(login);
    loginBtn.hidden = on;
    logoutBtn.hidden = !on;
    listenCard.hidden = !on;
    if (!on) {
      say($("tw-status"), clientId ? "Not logged in." : "This site has no Twitch app set up yet.", !clientId);
      loginBtn.disabled = !clientId;
      granted = false;
      showPoints();
      facts();
      return;
    }
    say($("tw-status"), `Logged in as ${login.login}.`);
    facts();
    const who = await validate(login.token);
    if (who.expired) { clearLogin(); login = null; return show().then(() => say($("tw-status"), who.error, true)); }
    if (who.error) say($("tw-status"), `Logged in as ${login.login}. ${who.error}`, true);
    granted = !who.error && hasPoints(who.scopes);
    showPoints();
    startListening();
    return undefined;
  }

  loginBtn.addEventListener("click", () => {
    if (!clientId) return;
    loginBtn.disabled = true;
    location.assign(beginLogin({ clientId, redirectUri, points: wantsPoints() }));
  });
  $("tw-points-btn").addEventListener("click", () => {
    if (!clientId) return;
    $("tw-points-btn").disabled = true;
    location.assign(beginLogin({ clientId, redirectUri, points: true }));
  });
  pointsCheck.checked = pointsOn();
  pointsCheck.addEventListener("change", () => {
    setPointsOn(pointsCheck.checked);
    showPoints();
    if (login) { stopListening(); show(); } // it starts again with or without channel points
  });
  $("tw-test-redeem").addEventListener("click", async () => {
    const note = $("tw-test-note");
    lastError = -1;
    const sent = await publisher.send({ id: `test-${Date.now()}`, user: "frills_test", name: "Frills Test", kind: "redeem", reward: "Hydrate!", cost: 500, input: "" });
    say(note, sent ? "Sent. A test reward shows up within a few seconds in an alerts overlay (or the alerts editor with Twitch picked and the follows box ticked) that was already open." : problem(lastError), !sent);
  });
  logoutBtn.addEventListener("click", () => { stopListening(); clearLogin(); login = null; show(); });
  $("tw-test").addEventListener("click", async () => {
    const note = $("tw-test-note");
    lastError = -1;
    const sent = await publisher.send({ id: `test-${Date.now()}`, user: "frills_test", name: "Frills Test" });
    say(note, sent ? "Sent. It shows up within a few seconds in an alerts overlay, or in the alerts editor (Twitch picked, follows ticked), that was already open. One opened after this is not shown the old follower." : problem(lastError), !sent);
  });
  show();
}

if (root.dataset.callback === "1") callback();
else main();
