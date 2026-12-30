// Public Live Server & Relay Status page (/status/): probes same-origin /api/status (Cloudflare edge + both TikTok relays)
// and Twitch WebSocket reachability directly from the visitor's browser without triggering CORS errors.
// Everything dynamic is written via textContent/dataset — never HTML.

import { initNav } from "./nav.js";

const $ = (id) => document.getElementById(id);

function uptimeText(s) {
  if (typeof s !== "number" || s < 0) return "—";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return ""; }
}

// What the free relay's two numbers mean together, in plain words: a new TikTok LIVE needs a free spot AND a daily room (when the rooms are used up, a relay that says `signing.guest` joins it as a guest, which TikTok allows for most LIVEs). Spots are how many LIVEs
// are connected right now; daily rooms are how many different LIVE rooms may start in a day (the signing service keeps that count; its day is its own window). One can be plentiful while the other is gone,
// so "43 spots free" alone must never read as "you can connect".
function relayAnswer(r) {
  if (!r) return { level: "unknown", reason: "unknown", title: "Not checked", text: "The free relay could not be asked just now. Check again in a moment." };
  if (!r.ok) {
    return { level: "down", reason: "down", title: "New TikTok LIVEs can’t connect right now", text: "The free relay is offline. Twitch does not use it, and the free PC Helper still works for TikTok." };
  }
  const slots = r.slots ?? { used: 0, max: 30, waiting: 0 };
  const max = Math.max(1, Number(slots.max) || 30);
  const free = typeof r.free === "number" ? r.free : Math.max(0, max - Math.max(0, Number(slots.used) || 0));
  const waiting = Number(slots.waiting) || 0;
  const rooms = r.rooms && Number(r.rooms.cap) > 0 ? r.rooms : null;
  const cap = rooms ? Number(rooms.cap) : 0;
  const left = rooms ? Math.max(0, Number(rooms.available) || 0) : 0;
  const roomsFull = Boolean(rooms && (rooms.exhausted || left <= 0));
  const roomsLow = Boolean(rooms && !roomsFull && left <= Math.max(10, Math.round(cap * 0.2)));
  const guest = Boolean(r.signing?.guest);
  const roomsUsed = `${rooms && Number(rooms.used) < cap ? "All the free daily rooms" : `All ${cap} daily rooms`} are in use`;
  const spots = (n) => `${n} free spot${n === 1 ? "" : "s"}`;
  const roomsWord = (n) => `${n} daily room${n === 1 ? "" : "s"}`;
  if (roomsFull && !guest) {
    return {
      level: "full",
      reason: "rooms",
      title: "New TikTok LIVEs can’t connect right now",
      text: `${roomsUsed}, so the ${spots(free)} don’t help a new LIVE: it needs a daily room too. A LIVE that already connected today can still reconnect, and LIVEs already connected keep running. New rooms open up when the signing service’s daily count resets.`,
    };
  }
  if (free === 0) {
    return {
      level: "low",
      reason: "spots",
      title: "The free relay is full: new LIVEs wait in line",
      text: `Every spot is in use${waiting ? ` (${waiting} waiting)` : ""}, so a new LIVE waits for one to free up.${rooms ? ` ${roomsWord(left)} left.` : ""}`,
    };
  }
  if (r.signing?.busy) {
    return { level: "low", reason: "busy", title: "New TikTok LIVEs may be slow to connect", text: `The signing service is busy and retrying. There are ${spots(free)}${rooms ? ` and ${roomsWord(left)} left` : ""}. Wait a minute and try again.` };
  }
  if (roomsFull) {
    return {
      level: "low",
      reason: "guest",
      title: "Most new TikTok LIVEs can connect",
      text: `${roomsUsed}, so a new LIVE now joins TikTok as a guest, like a viewer who is not signed in. That works for most LIVEs. TikTok keeps some closed to guests: those wait until the daily count resets. LIVEs already connected keep running.`,
    };
  }
  if (roomsLow) {
    return {
      level: "low",
      reason: "low",
      title: `Only ${roomsWord(left)} left`,
      text: `New LIVEs can still connect while rooms last (${spots(free)}, ${roomsWord(left)} left). Rooms are separate from spots: when the rooms run out, ${guest ? "new LIVEs join as a guest, which works for most of them" : "new LIVEs wait even if spots are free"}.`,
    };
  }
  return {
    level: "ok",
    reason: "ok",
    title: "New TikTok LIVEs can connect",
    text: rooms ? `${spots(free)} and ${roomsWord(left)} left.${guest ? "" : " A new LIVE needs both."}` : `${spots(free)}. The daily room count is not reported right now.`,
  };
}

let relayNow = null; // the free relay's latest answer (relayAnswer), for the headline at the top

function applyRelayCard(r, ids, fallbackHost) {
  const card = $(ids.card);
  const pill = $(ids.pill);
  const verdict = ids.verdict ? $(ids.verdict) : null;
  const say = (answer) => {
    if (!verdict) return;
    relayNow = answer;
    // while the free relay is full, low or down, the card may point to Frills Plus (shown only where Plus is sold)
    if (["low", "full", "down"].includes(answer.level)) card.dataset.pressure = "on";
    else delete card.dataset.pressure;
    verdict.dataset.level = answer.level;
    verdict.querySelector("b").textContent = answer.title;
    verdict.querySelector("span").textContent = answer.text;
  };
  const spotsBox = ids.spotsBox ? $(ids.spotsBox) : null;
  const setSpotsLevel = (level) => {
    if (!spotsBox) return;
    if (level) spotsBox.dataset.level = level;
    else delete spotsBox.dataset.level;
  };
  const setRooms = (level, text) => {
    if (!ids.rooms) return;
    const box = ids.roomsBox ? $(ids.roomsBox) : null;
    if (box) {
      if (level) box.dataset.level = level;
      else delete box.dataset.level;
    }
    $(ids.rooms).textContent = text;
  };
  if (!r) {
    card.dataset.state = "warn";
    pill.textContent = "Not checked";
    $(ids.spots).textContent = "—";
    $(ids.queue).textContent = "—";
    $(ids.signing).textContent = "—";
    $(ids.uptime).textContent = "—";
    setRooms("", "—");
    setSpotsLevel("");
    say(relayAnswer(null));
    return "warn";
  }
  $(ids.host).textContent = r.host || fallbackHost;
  if (!r.ok) {
    card.dataset.state = "down";
    pill.textContent = r.status ? `Offline (${r.status})` : "Unreachable";
    $(ids.spots).textContent = "Server offline";
    $(ids.queue).textContent = "—";
    $(ids.signing).textContent = "Offline";
    $(ids.uptime).textContent = r.latencyMs ? `${r.latencyMs} ms (down)` : "Timeout / Error";
    $(ids.fill).style.width = "0%";
    setRooms("", "Offline");
    setSpotsLevel("");
    say(relayAnswer(r));
    return "down";
  }
  const slots = r.slots ?? { used: 0, max: 30, waiting: 0 };
  const max = Math.max(1, Number(slots.max) || 30);
  const used = Math.max(0, Number(slots.used) || 0);
  const free = typeof r.free === "number" ? r.free : Math.max(0, max - used);
  const waiting = Number(slots.waiting) || 0;
  const rooms = r.rooms && Number(r.rooms.cap) > 0 ? r.rooms : null;
  const roomsFull = Boolean(rooms && (rooms.exhausted || Number(rooms.available) <= 0));
  const roomsLow = Boolean(rooms && !roomsFull && Number(rooms.available) <= Math.max(10, Math.round(rooms.cap * 0.2)));
  const guest = Boolean(r.signing?.guest);
  const fillPct = rooms
    ? Math.min(100, Math.round((Math.max(0, Number(rooms.used) || 0) / Math.max(1, Number(rooms.cap) || 100)) * 100))
    : Math.min(100, Math.round((used / max) * 100));
  $(ids.fill).style.width = Math.max(fillPct, used > 0 || (rooms && rooms.used > 0) ? 4 : 0) + "%";

  const busy = Boolean(r.signing?.busy);
  const state = roomsFull || roomsLow || free === 0 || busy || r.level === "low" ? "warn" : "ok";
  card.dataset.state = state;
  pill.textContent = roomsFull && !(guest && free === 0)
    ? guest ? "Joining as guest" : "Daily limit full"
    : roomsLow
      ? "Daily rooms low"
      : free === 0
        ? "Full (Queue open)"
        : r.level === "low" || busy
          ? "Busy"
          : "Operational";
  // Free spots that a new LIVE cannot use are said so, right in the box: it is the number people read first.
  $(ids.spots).textContent = roomsFull && !guest && free > 0 ? `${free} of ${max} free, but not usable by a new LIVE (daily rooms full)` : `${free} of ${max} free`;
  setSpotsLevel(roomsFull && !guest && free > 0 ? "low" : "");
  say(relayAnswer(r));
  $(ids.queue).textContent = waiting ? `${waiting} waiting` : "No wait";
  $(ids.signing).textContent = roomsFull ? "24h room limit reached" : busy ? "Busy (retrying)" : r.signing?.busyRecently ? "Recovering" : "Healthy";
  $(ids.uptime).textContent = `${r.latencyMs ?? "—"} ms · up ${uptimeText(r.uptimeS)}`;
  if (rooms) {
    setRooms(
      roomsFull && !guest ? "full" : roomsFull || roomsLow ? "low" : "",
      roomsFull
        ? `${rooms.used} of ${rooms.cap} used · full (new LIVEs ${guest ? "join as a guest" : "wait for rollover"})`
        : rooms.source === "euler"
          ? `${rooms.available} of ${rooms.cap} left (${rooms.used} used, counted by the signing service)`
          : rooms.source === "relay"
            ? `${rooms.available} of ${rooms.cap} left (about ${rooms.used} used in 24h, the relay’s own estimate)`
            : `${rooms.available} of ${rooms.cap} left (${rooms.used} used in 24h)`,
    );
  } else {
    setRooms("", "Not capped / not reported");
  }
  return state;
}

async function probeServerAndRelay(relayUrl) {
  const relayIds = {
    card: "svc-relay",
    host: "relay-host",
    pill: "relay-pill",
    fill: "relay-fill",
    spots: "relay-spots",
    queue: "relay-queue",
    signing: "relay-signing",
    uptime: "relay-uptime",
    rooms: "relay-rooms",
    roomsBox: "relay-rooms-box",
    spotsBox: "relay-spots-box",
    verdict: "relay-verdict",
  };
  const rHost = hostOf(relayUrl);
  const t0 = performance.now();

  try {
    const res = await fetch("/api/status", { headers: { accept: "application/json" }, cache: "no-store" });
    const latency = Math.max(1, Math.round(performance.now() - t0));
    if (!res.ok) {
      $("svc-edge").dataset.state = "down";
      $("edge-pill").textContent = `HTTP ${res.status}`;
      $("edge-latency").textContent = `${latency} ms`;
      $("edge-api").textContent = "Error";
      return ["down", applyRelayCard(null, relayIds, rHost)];
    }
    const data = await res.json();
    $("svc-edge").dataset.state = "ok";
    $("edge-pill").textContent = "Operational";
    $("edge-latency").textContent = `${latency} ms`;
    $("edge-api").textContent = "Edge + Worker ready";

    const list = Array.isArray(data.relays) ? data.relays : [];
    const mainRelay = list.find((r) => r.host === rHost) ?? list[0];
    return ["ok", applyRelayCard(mainRelay, relayIds, rHost)];
  } catch {
    $("svc-edge").dataset.state = "down";
    $("edge-pill").textContent = "Unreachable";
    $("edge-latency").textContent = "—";
    $("edge-api").textContent = "Offline";
    return ["down", applyRelayCard(null, relayIds, rHost)];
  }
}

function probeTwitch() {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let settled = false;
    const finish = (state, pillText, detail, latency) => {
      if (settled) return;
      settled = true;
      $("svc-twitch").dataset.state = state;
      $("twitch-pill").textContent = pillText;
      $("twitch-state").textContent = detail;
      $("twitch-latency").textContent = latency;
      resolve(state);
    };
    if (typeof WebSocket !== "function") {
      finish("down", "No WebSocket", "Blocked in browser", "—");
      return;
    }
    let ws;
    const timer = setTimeout(() => {
      try { ws?.close(); } catch { /* ignore */ }
      finish("warn", "Slow", "Timed out (>4s)", ">4,000 ms");
    }, 4000);
    try {
      ws = new WebSocket("wss://irc-ws.chat.twitch.tv");
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        const ms = Math.max(1, Math.round(performance.now() - t0));
        try { ws.close(); } catch { /* ignore */ }
        finish("ok", "Operational", "WebSocket connected", `${ms} ms`);
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        finish("down", "Blocked", "Connection refused", "—");
      });
    } catch {
      clearTimeout(timer);
      finish("down", "Error", "WebSocket failed", "—");
    }
  });
}

let checking = false;
async function runChecks() {
  if (checking) return;
  checking = true;
  const board = document.querySelector(".status-board");
  const relayUrl = board?.dataset.relayUrl || "";
  const btn = $("status-refresh");
  if (btn) btn.disabled = true;

  const [serverStates, twitchState] = await Promise.all([
    probeServerAndRelay(relayUrl),
    probeTwitch(),
  ]);
  const results = [...serverStates, twitchState];
  const down = results.filter((s) => s === "down").length;
  const warn = results.filter((s) => s === "warn").length;
  const hero = $("status-hero");
  const headline = $("status-headline");
  const sub = $("status-sub");

  if (down > 0) {
    hero.dataset.state = "down";
    headline.textContent = down === 1 ? "One server needs attention" : `${down} servers are unreachable`;
    sub.textContent = "One or more components failed to respond. Check the cards below for details.";
  } else if (warn > 0) {
    hero.dataset.state = "warn";
    // Say which thing is tight, because "busy" hid the difference between full spots and full daily rooms.
    const reason = results[1] === "warn" ? relayNow?.reason : "";
    if (reason === "rooms") {
      headline.textContent = "Servers online — the free relay’s daily room limit is full";
      sub.textContent = "New TikTok LIVEs can’t start on the free relay until rooms free up, even though it still has free spots. Twitch is not affected, and the free PC Helper has no room limit.";
    } else if (reason === "guest") {
      headline.textContent = "Servers online — new TikTok LIVEs are joining as guests";
      sub.textContent = "Today’s daily rooms are used up, but most new TikTok LIVEs can still connect. Twitch is not affected, and the free PC Helper has no room limit.";
    } else if (reason === "spots") {
      headline.textContent = "Servers online — the free relay has no free spots";
      sub.textContent = "New TikTok LIVEs wait in line for a spot. LIVEs already connected keep running, and Twitch is not affected.";
    } else if (reason === "low") {
      headline.textContent = "Servers online — daily rooms are running low";
      sub.textContent = `${relayNow.text}`;
    } else if (reason === "busy") {
      headline.textContent = "Servers online — the signing service is busy";
      sub.textContent = "New TikTok LIVEs may take a little longer to connect. Wait a minute and try again.";
    } else if (results[2] === "warn") {
      headline.textContent = "Servers online — Twitch answered slowly";
      sub.textContent = "Frills’ servers are up, but Twitch chat took a long time to answer from your browser. This is usually your connection.";
    } else {
      headline.textContent = "Systems online — something is slow";
      sub.textContent = "All servers are up, but at least one answered slowly. See the cards below.";
    }
  } else {
    hero.dataset.state = "ok";
    headline.textContent = "All systems operational";
    sub.textContent = relayNow?.reason === "ok" ? `New TikTok LIVEs can connect. ${relayNow.text}` : "Cloudflare edge, the TikTok relay and Twitch direct sockets are responding normally.";
  }

  $("status-time").textContent = "Checked " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  if (btn) btn.disabled = false;
  checking = false;
}

initNav();
$("status-refresh")?.addEventListener("click", runChecks);
runChecks();
setInterval(() => {
  if (!document.hidden) runChecks();
}, 15000);
