// "Where does chat come from": made-up practice messages until a real account is connected, TikTok first and Twitch beside it.
// Fills a container and wires it to one or more feeds.

import { PLATFORMS, cleanName, connectTo, statusText } from "./connect.js";
import { relayForPage } from "./tiktok.js";
import { acceptRelayRooms, probeTikTokSource } from "./relay-rooms.js";
import { plusRelayForPage, savedPlusCode } from "./plus-relay.js";
import { fakeSource, testMessage } from "./fake.js";
import { chips } from "./ui.js";
import { PLATFORM_NAMES, noteFor, scoped, takingTurns } from "./both.js";
import { el } from "./feed.js";
import { whyFor } from "./why.js";

const COPY = {
  tiktok: { label: "Your TikTok @name", bad: "TikTok names are letters, numbers, _ and . only.", max: 100 },
  twitch: { label: "Your Twitch channel", bad: "Channel names are letters, numbers and _ only.", max: 26 },
};
const NO_TIKTOK_RELAY = "The free Frills relay isn’t answering right now. Wait a minute and press Connect again.";
const NO_TIKTOK_HELPER = "TikTok chat needs the Frills helper running on this PC. It isn't answering here.";

/**
 * The "where does chat come from" control. `host` is an empty element. Options: feeds, pace (a function giving [min, max] ms between
 * practice messages), platform and channel (to start with), autoconnect, waitlistUrl (shown beside the helper note when set).
 */
export function mountSource(host, { feeds, pace, channel = "", twitch = "", platform = "tiktok", autoconnect = false, waitlistUrl = "", platforms = PLATFORMS, events: eventsOf = [], onAlert, onInfo, onFound, onState, tools: showTools = true, idleHint = "Until you connect, the preview shows made-up messages." } = {}) {
  const list = Array.isArray(feeds) ? feeds : [feeds];
  // "both": one chat that reads a TikTok account and a Twitch channel together (only where the page offers it, with platforms including "both")
  let current = PLATFORMS.includes(platform) || (platform === "both" && platforms.includes("both")) ? platform : "tiktok";
  const firstKey = () => (current === "both" ? "tiktok" : current); // the first box is TikTok's in "both"
  const usesTikTok = () => current === "tiktok" || current === "both";
  const values = { tiktok: "", twitch: "" };
  if (current === "both") { values.tiktok = channel; values.twitch = twitch; } else values[current] = channel;
  let practice = null;
  let conn = null;
  const relay = relayForPage(); // the site’s shared relay for TikTok, when it has one and this is the site itself
  const plusRelay = plusRelayForPage();
  let helper = null; // null until checked; then whether TikTok chat can come from somewhere (the helper on this PC, or the relay)
  let found = null; // where it can come from: { kind: "helper" | "relay", base }
  let probing = false; // prevents overlapping local PC Helper re-checks from focus + visibilitychange
  let lastAutoProbeAt = 0; // debounces background tab-return checks
  let checkNote = ""; // inline honest status after clicking "Check for PC Helper"
  let turn = 0;
  let silence = 0; // the timer that says "nothing has arrived yet" // a click that is still waiting on the helper check gives way to a newer one
  const listeners = new Set();
  const changed = () => listeners.forEach((fn) => fn());
  // What the page waits for besides chat, in words ("follows", "gifts and likes"), so the status says that and not "chat".
  const eventsNow = () => (typeof eventsOf === "function" ? eventsOf() : eventsOf); // a page can change what it wants (the goal's type)
  const WORDS = { follow: "follows", gift: "gifts", share: "shares", like: "likes", battle: "battles", sub: "subs", subgift: "gifted subs", bits: "bits", raid: "raids" };
  const wantsNow = () => {
    const names = eventsNow().map((kind) => WORDS[kind]).filter(Boolean);
    return names.length ? (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]) : "";
  };

  const platformRow = el("div", { className: "chips" });
  platformRow.setAttribute("role", "group");
  platformRow.setAttribute("aria-label", "Where you stream");
  const label = el("label", { className: "ctl__label", htmlFor: "source-channel" });
  const input = el("input", { type: "text", id: "source-channel", placeholder: "yourname", autocomplete: "off", spellcheck: false, value: channel });
  input.setAttribute("autocapitalize", "none");
  input.setAttribute("aria-describedby", "source-status");
  const label2 = el("label", { className: "ctl__label", htmlFor: "source-channel-2", textContent: COPY.twitch.label });
  const input2 = el("input", { type: "text", id: "source-channel-2", placeholder: "yourchannel", autocomplete: "off", spellcheck: false, value: current === "both" ? twitch : "", maxLength: COPY.twitch.max });
  input2.setAttribute("autocapitalize", "none");
  const second = el("div", { className: "source__second" }, label2, el("div", { className: "source__row" }, input2));
  second.hidden = current !== "both";
  const go = el("button", { type: "button", className: "btn btn--soft btn--sm", textContent: "Connect" });
  const status = el("p", { className: "source__status", id: "source-status" });
  status.setAttribute("role", "status");
  // "Why isn't my chat showing?": a short headline, a plain reason and the buttons that help, in place of the status line while real chat can't arrive
  const why = el("div", { className: "source__why", id: "source-why" });
  why.setAttribute("role", "status");
  why.hidden = true;
  const hint = el("p", { className: "source__hint", textContent: idleHint });
  const helperNote = el("p", { className: "source__hint source__helper" }, "TikTok chat comes through the free Frills helper, a small program on your PC (in testing). It isn’t answering at this address, so open the editor from the helper. ");
  helperNote.append(el("a", { href: "/guides/tiktok/", textContent: "How to set it up" }));
  helperNote.append(".");
  helperNote.hidden = true;
  const relayNote = el("div", { className: "source__relay" });
  relayNote.hidden = true;
  const bothNote = el("p", { className: "source__hint source__beta", textContent: "Reading TikTok and Twitch together is in beta. It is new, so if something looks wrong on a real LIVE, please tell us on the feedback page." });
  bothNote.hidden = current !== "both";
  if (waitlistUrl) helperNote.append(" ", el("a", { href: waitlistUrl, textContent: "Join the waitlist", rel: "noopener" }), ".");
  const testBtn = el("button", { type: "button", className: "btn btn--outline btn--sm", textContent: "Send a test message" });
  const burstBtn = el("button", { type: "button", className: "btn btn--outline btn--sm", textContent: "Try a busy chat" });
  const tools = el("div", { className: "source__tools" }, testBtn, burstBtn);

  const resetInWords = (iso) => {
    if (!iso) return "";
    const ms = Date.parse(iso) - Date.now();
    if (!Number.isFinite(ms) || ms <= 60_000) return "soon";
    const mins = Math.round(ms / 60_000);
    if (mins < 60) return `in about ${mins} min`;
    const hours = Math.max(1, Math.round(mins / 60));
    return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
  };

  /** Draws the honest live-room capacity notice for the shared free relay, local PC Helper bridge, or Plus server. */
  const renderRelayNote = (hit) => {
    relayNote.replaceChildren();
    if (!hit) return;
    if (hit.kind === "helper" && hit.bridge) {
      relayNote.dataset.level = "local";
      const dot = el("span", { className: "source__relay-dot" });
      dot.setAttribute("aria-hidden", "true");
      const dashUrl = `${hit.base.replace(/\/+$/, "")}/helper/`;
      const actions = el(
        "div",
        { className: "source__relay-actions" },
        el("a", { className: "source__relay-link", href: dashUrl, target: "_blank", rel: "noopener", textContent: "Helper dashboard" }),
        el("a", { className: "source__relay-link", href: "/guides/tiktok/#pc-helper", textContent: "How it works" }),
      );
      relayNote.append(
        el("p", { className: "source__relay-title" }, dot, el("span", { textContent: "PC Helper active on this PC (unlimited)" })),
        el("p", { className: "source__relay-body", textContent: "TikTok LIVE connects straight through your PC — no daily relay room limit, live editor preview works, and your copied OBS links use it automatically while it runs." }),
        actions,
      );
      return;
    }
    if (hit.kind !== "relay") return;
    if (hit.plus) {
      relayNote.dataset.level = "plus";
      relayNote.append(
        el("p", { className: "source__relay-body" }, "Frills Plus is on. In OBS or TikTok LIVE Studio, your overlay goes first in line on the TikTok relay."),
      );
      return;
    }
    const r = acceptRelayRooms(hit.rooms);
    if (!r) {
      relayNote.dataset.level = "ok";
      relayNote.append(
        el(
          "p",
          { className: "source__relay-body" },
          "TikTok chat comes through the free Frills relay (beta). When spots or daily LIVE rooms fill up, you wait in line or for slots to roll over.",
        ),
        el(
          "div",
          { className: "source__relay-actions" },
          el("a", { className: "source__relay-link", href: "/guides/tiktok/#pc-helper", textContent: "Optional PC Helper" }),
        ),
      );
      return;
    }
    const lowCut = Math.max(10, Math.round(r.cap * 0.2));
    const level = r.exhausted || r.available <= 0 ? "full" : r.available <= lowCut ? "low" : "ok";
    relayNote.dataset.level = level;
    const dot = el("span", { className: "source__relay-dot" });
    dot.setAttribute("aria-hidden", "true");
    const headline =
      level === "full"
        ? `Daily TikTok LIVE room limit reached (${r.used}/${r.cap})`
        : level === "low"
          ? `Free TikTok LIVE rooms running low (${r.available} of ${r.cap} left)`
          : `Shared free TikTok relay · ${r.available} of ${r.cap} daily LIVE rooms left`;
    const when = resetInWords(r.resetAt);
    const bodyText =
      level === "full"
        ? `The free Frills relay (beta) caps at ${r.cap} distinct LIVE rooms per 24h, and today’s are used up. Most new TikTok LIVEs can still join as a guest; the rest wait${when ? ` (next slot opens ${when})` : ""}. The optional free PC Helper has unlimited rooms, and Twitch has no limit.`
        : level === "low"
          ? `The free Frills relay (beta) shares ${r.cap} LIVE rooms per 24h. ${r.editorBlocked ? "Live preview in the editor is paused to save slots — test with frills_demo here, paste into OBS when LIVE, or run the optional PC Helper for unlimited rooms." : "Test with frills_demo first, connect in OBS when LIVE, or run the optional PC Helper."}`
          : `The free Frills relay (beta) shares ${r.cap} LIVE rooms per 24h. ${r.editorBlocked ? "Live preview in the editor is paused — test with frills_demo here, and your copied link connects live in OBS." : "When it is full you wait in line or for daily slots to roll over."}`;

    const actions = el("div", { className: "source__relay-actions" });
    if (level === "full" || level === "low") {
      const helperBtn = el(
        "a",
        {
          className: level === "full" ? "btn btn--sm source__relay-cta" : "btn btn--soft btn--sm source__relay-cta",
          href: "/guides/tiktok/#pc-helper",
        },
        "Get free PC Helper ",
        el("span", { className: "btn__arrow", textContent: "→" }),
      );
      helperBtn.querySelector(".btn__arrow")?.setAttribute("aria-hidden", "true");
      actions.append(helperBtn);

      const recheckBtn = el("button", {
        type: "button",
        className: "btn btn--outline btn--sm source__relay-recheck",
        textContent: probing ? "Checking…" : "Check for PC Helper",
      });
      recheckBtn.disabled = probing;
      recheckBtn.addEventListener("click", () => recheckHelper({ userInitiated: true }));
      actions.append(recheckBtn);
    }
    if ((level === "full" || level === "low") && platforms.includes("twitch") && current !== "twitch") {
      const switchBtn = el("button", { type: "button", className: "btn btn--outline btn--sm source__relay-btn", textContent: "Switch to Twitch" });
      switchBtn.addEventListener("click", () => {
        platformChips.set("twitch");
        setPlatform("twitch");
        input.focus();
      });
      actions.append(switchBtn);
    }
    if (level === "ok") {
      actions.append(el("a", { className: "source__relay-link", href: "/guides/tiktok/#pc-helper", textContent: "Optional PC Helper" }));
    }
    actions.append(el("a", { className: "source__relay-link", href: "/guides/tiktok/#relay-limits", textContent: level === "full" ? "Why this happens" : "Daily limit" }));
    if (level === "full") {
      actions.append(el("a", { className: "source__relay-link", href: "/status/", textContent: "Server status" }));
    }
    relayNote.append(
      el("p", { className: "source__relay-title" }, dot, el("span", { textContent: headline })),
      el("p", { className: "source__relay-body", textContent: bodyText }),
      actions,
    );
    if (checkNote) {
      const msg = el("p", { className: "source__relay-check-msg", textContent: checkNote });
      msg.setAttribute("role", "status");
      relayNote.append(msg);
    }
  };

  /** The status line. `reason` (a connection status) also shows the "why" box when real chat can't arrive; without one the box goes away. */
  const setStatus = (state, text, reason = null) => {
    status.dataset.state = state;
    status.textContent = text;
    explain(reason);
  };

  let whyKey = "";
  /** Draws the "why" box for a connection status, or hides it when nothing is wrong. The same reason again (a relay repeats its status) is left as it is. */
  function explain(reason) {
    const said = reason && usesTikTok() && current !== "both"
      ? whyFor(reason, { rooms: found?.kind === "relay" && !found.plus ? found.rooms : null, hasLink: Boolean(document.getElementById("copy-link")), twitch: platforms.includes("twitch") })
      : null;
    const key = said ? `${said.kind}|${said.title}|${said.body}` : "";
    if (key === whyKey) return;
    whyKey = key;
    why.replaceChildren();
    why.hidden = !said;
    status.toggleAttribute("data-why", Boolean(said));
    if (said) {
      why.dataset.kind = said.kind;
      const actions = el("div", { className: "source__why-actions" });
      said.actions.forEach((name, i) => { const b = whyButton(name, i === 0); if (b) actions.append(b); });
      why.append(el("p", { className: "source__why-title", textContent: said.title }), el("p", { className: "source__why-body", textContent: said.body }));
      if (actions.childElementCount) why.append(actions);
    }
    if (usesTikTok()) relayNote.hidden = relayNote.hidden || !why.hidden;
    if (!said && found && usesTikTok()) showHelperNote();
  }

  /** One button of the "why" box: the first is the main one. */
  function whyButton(name, main) {
    const cls = `btn btn--sm ${main ? "" : "btn--outline "}source__why-btn`;
    const link = (href, text) => el("a", { className: cls, href, textContent: text });
    const button = (text, fn) => { const b = el("button", { type: "button", className: cls, textContent: text }); b.addEventListener("click", fn); return b; };
    switch (name) {
      case "practice": return button("Practice with frills_demo", () => {
        input.value = "frills_demo";
        input.removeAttribute("aria-invalid");
        changed();
        if (conn) disconnect();
        connectNow();
      });
      case "link": return button("Go to your link", () => {
        const copy = document.getElementById("copy-link");
        const target = copy && !copy.disabled ? copy : document.getElementById("link") ?? copy;
        target?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        target?.focus({ preventScroll: true });
      });
      case "helper": return link("/guides/tiktok/#pc-helper", "Get the free PC Helper");
      case "twitch": return button("Switch to Twitch", () => { platformChips.set("twitch"); setPlatform("twitch"); input.focus(); });
      case "reconnect": return button("Reconnect", () => { if (conn) disconnect(); connectNow(); });
      case "fixes": return link("/guides/not-showing/", "Fixes for a blank chat");
      case "status": return link("/status/", "Server status");
      default: return null;
    }
  }
  const turns = new WeakMap(); // for each feed, a stand-in that gives the made-up messages to TikTok and Twitch in turn
  const alternating = (feed) => {
    if (!turns.has(feed)) {
      turns.set(feed, takingTurns(scoped(feed, "tiktok"), scoped(feed, "twitch"), () => feed.clear()));
    }
    return turns.get(feed);
  };
  const practiceFeeds = () => (current === "both" ? list.map(alternating) : list);
  const startPractice = () => { if (!practice) practice = fakeSource(practiceFeeds(), pace); };
  const stopPractice = () => { practice?.stop(); practice = null; };
  const showHelperNote = () => {
    helperNote.hidden = !(usesTikTok() && helper === false && !relay); // with a relay there is no helper to talk about
    const showRelay = usesTikTok() && (found?.kind === "relay" || (found?.kind === "helper" && found?.bridge));
    if (showRelay) renderRelayNote(found);
    relayNote.hidden = !showRelay || !why.hidden; // (the "why" box already says what the room numbers would)
    bothNote.hidden = current !== "both";
  };

  /** Asks the helper whether it is there. */
  async function ensureHelper() {
    if (helper === true) return true;
    lastAutoProbeAt = Date.now();
    found = await probeTikTokSource(relay);
    helper = Boolean(found);
    showHelperNote();
    onFound?.(found);
    return helper;
  }

  /**
   * Re-probes the optional local PC Helper (and live shared relay rooms) when the user clicks
   * "Check for PC Helper" or returns to the editor tab after opening Frills-Helper.exe.
   */
  async function recheckHelper({ userInitiated = false } = {}) {
    if (!usesTikTok()) return false;
    if (!userInitiated && conn) return false;
    if (found?.plus) return false;
    if (probing) return false;
    const now = Date.now();
    if (!userInitiated && now - lastAutoProbeAt < 3000) return false;
    probing = true;
    lastAutoProbeAt = now;
    let detected = false;
    let dirty = userInitiated;
    if (userInitiated) {
      checkNote = "";
      showHelperNote();
    }
    try {
      const fresh = await probeTikTokSource(relay);
      if (!usesTikTok()) return false;
      const isLocalBridge = fresh?.kind === "helper" && fresh?.bridge;
      const wasLocalBridge = found?.kind === "helper" && found?.bridge;
      if (isLocalBridge) {
        detected = true;
        found = fresh;
        helper = true;
        checkNote = "";
        if (!wasLocalBridge) {
          dirty = true;
          onFound?.(fresh);
          if (!conn && (status.dataset.state === "limited" || status.dataset.state === "error" || userInitiated)) {
            setStatus("connected", "PC Helper active on this PC — press Connect to preview live.");
          }
        }
        return true;
      }
      if (fresh) {
        found = fresh;
        helper = true;
        dirty = true;
        if (wasLocalBridge && fresh.kind === "relay") {
          checkNote = "";
          onFound?.(fresh);
        }
      }
      if (userInitiated) {
        checkNote = "PC Helper not detected yet — open Frills-Helper.exe first.";
        dirty = true;
      }
      return false;
    } finally {
      probing = false;
      if (dirty && usesTikTok()) showHelperNote();
      if (userInitiated && !detected) {
        relayNote.querySelector(".source__relay-recheck")?.focus();
      }
    }
  }

  /** Syncs the Step 2 banner whenever a real Connect discovers the local PC Helper, Plus server, or fallback relay. */
  const syncFound = (hit) => {
    if (hit?.plus || (hit?.kind === "helper" && hit?.bridge)) {
      found = hit;
      helper = true;
      showHelperNote();
      onFound?.(hit);
    } else if (hit?.kind === "relay" && found?.bridge) {
      found = hit;
      showHelperNote();
      probeTikTokSource(relay).then((fresh) => {
        if (fresh && found?.kind === "relay" && !found?.plus) {
          found = fresh;
          showHelperNote();
        }
      });
    }
  };

  function disconnect(message = "Disconnected") {
    turn += 1;
    clearTimeout(silence);
    conn?.stop();
    conn = null;
    go.textContent = "Connect";
    burstBtn.hidden = false;
    hint.hidden = false;
    setStatus("idle", message);
    list.forEach((f) => f.clear());
    startPractice();
  }

  async function connectNow() {
    if (current === "both") return connectBoth();
    const name = cleanName(current, input.value);
    if (!name) {
      input.setAttribute("aria-invalid", "true");
      setStatus("error", COPY[current].bad);
      return;
    }
    input.removeAttribute("aria-invalid");
    const mine = ++turn;
    if (current === "tiktok") {
      setStatus("connecting", "Looking for where TikTok chat can come from…");
      const there = await ensureHelper();
      if (mine !== turn) return; // the person changed their mind while we looked
      if (!there) {
        setStatus("error", relay ? NO_TIKTOK_RELAY : NO_TIKTOK_HELPER, relay ? { state: "error", platform: "tiktok", channel: name, detail: NO_TIKTOK_RELAY } : null);
        return;
      }
    }
    conn?.stop();
    stopPractice();
    list.forEach((f) => f.clear());
    burstBtn.hidden = true;
    hint.hidden = true;
    go.textContent = "Disconnect";
    let fatal = false; // the connection gave up for good (Twitch refused the guest login, TikTok name not accepted)
    clearTimeout(silence);
    const events = eventsNow();
    const wants = wantsNow();
    let chatSeen = false;
    const seen = () => {
      chatSeen = true;
      clearTimeout(silence);
      if (current === "tiktok" && !pretend && status.dataset.state !== "error") setStatus("connected", statusText({ state: "reading", platform: current, channel: name, wants }), { state: "reading", platform: "tiktok", channel: name, wants });
    };
    let pretend = false; // the practice account says so itself, and keeps saying it
    let lost = false; // the connection dropped: when it comes back, its "connected" must be shown even though chat had been seen before
    conn = connectTo(list, current, name, (s) => {
      onState?.(s.state);
      if (s.state === "connected" && s.detail) pretend = true;
      if (s.state === "helper-lost" || s.state === "reconnecting") lost = true;
      if (s.state === "connected" && chatSeen && !lost) return; // already reading: a status repeat does not take that back
      if (s.state === "connected") lost = false;
      setStatus(s.state, statusText({ ...s, wants }), pretend ? null : s);
      // TikTok can accept a connection to an account that is not LIVE, and then nothing ever arrives. After a while of nothing, say so.
      clearTimeout(silence);
      if (s.platform === "tiktok" && s.state === "connected" && !s.detail) {
        silence = setTimeout(() => { if (!chatSeen && conn) setStatus("silent", statusText({ state: "silent", wants }), { state: "silent", platform: "tiktok", channel: name }); }, 20000);
      }
      if (s.fatal) {
        fatal = true;
        disconnect(statusText({ ...s, wants }));
        setStatus("error", statusText({ ...s, wants }), { ...s, state: "error" });
      }
    }, {
      relay,
      plusRelay,
      plusCode: savedPlusCode(),
      events,
      onFound: syncFound,
      // TikTok says the room is LIVE: that is reading it, even before anyone says or does anything.
      onInfo: (info) => { if (info?.live === true) seen(); onInfo?.(info); },
      // Anything arriving proves the account is LIVE and we are reading it: a follow or a like counts, not only a chat message.
      onAlert: onAlert && ((event) => { seen(); onAlert(event); }),
      onFirstMessage: seen,
    });
    if (fatal) conn = null;
  }

  /** Both chats at once: each connects on its own into the same feeds, marked as its own, and the status says which one is not ready yet. */
  async function connectBoth() {
    const tiktok = cleanName("tiktok", input.value);
    const twitch = cleanName("twitch", input2.value);
    input.toggleAttribute("aria-invalid", !tiktok);
    input2.toggleAttribute("aria-invalid", !twitch);
    if (!tiktok || !twitch) {
      setStatus("error", !tiktok ? COPY.tiktok.bad : COPY.twitch.bad);
      return;
    }
    const mine = ++turn;
    setStatus("connecting", "Looking for where TikTok chat can come from…");
    const there = await ensureHelper();
    if (mine !== turn) return;
    if (!there) {
      setStatus("error", relay ? NO_TIKTOK_RELAY : NO_TIKTOK_HELPER);
      return;
    }
    conn?.stop();
    stopPractice();
    list.forEach((f) => f.clear());
    burstBtn.hidden = true;
    hint.hidden = true;
    go.textContent = "Disconnect";
    const parts = {};
    let fatal = false;
    const report = () => {
      const problem = noteFor(parts, statusText);
      setStatus(problem ? "connecting" : "connected", problem || "Reading TikTok and Twitch chat. Their messages arrive here together.");
      onState?.(problem ? "connecting" : "connected");
    };
    const events = eventsNow();
    const join = (platform, name) => connectTo(list.map((f) => scoped(f, platform)), platform, name, (s) => {
      parts[platform] = s;
      if (s.fatal) {
        fatal = true;
        disconnect(`${PLATFORM_NAMES[platform]}: ${statusText(s)}`);
        setStatus("error", `${PLATFORM_NAMES[platform]}: ${statusText(s)}`);
        return;
      }
      report();
    }, { relay, plusRelay, plusCode: savedPlusCode(), events, onAlert, onInfo, onFound: syncFound });
    const a = join("tiktok", tiktok);
    const b = join("twitch", twitch);
    conn = { stop() { a.stop(); b.stop(); } };
    if (fatal) conn = null;
  }

  function setPlatform(id) {
    if (id === current) return;
    if (conn) disconnect();
    const wasBoth = current === "both";
    if (current === "both") { values.tiktok = input.value; values.twitch = input2.value; } else values[current] = input.value;
    current = id;
    if (id === "both") { input.value = values.tiktok; input2.value = values.twitch; } else input.value = values[id];
    second.hidden = id !== "both";
    input.removeAttribute("aria-invalid");
    input2.removeAttribute("aria-invalid");
    label.textContent = COPY[firstKey()].label;
    input.maxLength = COPY[firstKey()].max;
    checkNote = "";
    setStatus("idle", "");
    showHelperNote();
    stopPractice();
    if (wasBoth !== (id === "both")) list.forEach((f) => f.clear()); // (the old made-up messages have no platform icon, so they go)
    startPractice(); // (in "both" the made-up messages now take turns being TikTok's and Twitch's)
    if (usesTikTok() && helper !== true) ensureHelper();
    changed();
  }

  const platformChips = chips(
    platformRow,
    [{ id: "tiktok", name: "TikTok" }, { id: "twitch", name: "Twitch" }, { id: "both", name: "Both" }].filter((p) => platforms.includes(p.id)),
    current,
    (item) => setPlatform(item.id),
  );

  go.addEventListener("click", () => (conn ? disconnect() : connectNow()));
  input.addEventListener("keydown", (e) => e.key === "Enter" && (conn ? null : connectNow()));
  input.addEventListener("input", () => { input.removeAttribute("aria-invalid"); changed(); });
  input2.addEventListener("keydown", (e) => e.key === "Enter" && (conn ? null : connectNow()));
  input2.addEventListener("input", () => { input2.removeAttribute("aria-invalid"); changed(); });
  testBtn.addEventListener("click", () => practiceFeeds().forEach((f) => f.add(testMessage())));
  burstBtn.addEventListener("click", () => practice?.burst());

  label.textContent = COPY[firstKey()].label;
  input.maxLength = COPY[firstKey()].max;
  host.classList.add("source");
  if (platforms.length < 2) platformRow.hidden = true; // nothing to choose between
  host.append(platformRow, label, el("div", { className: "source__row" }, input, go), second, status, why, helperNote, relayNote, bothNote, hint, ...(showTools ? [tools] : []));
  startPractice();
  if (usesTikTok()) ensureHelper();
  if (autoconnect && channel) connectNow();

  const onTabReturn = () => {
    if (document.visibilityState === "hidden") return;
    recheckHelper({ userInitiated: false });
  };
  document.addEventListener("visibilitychange", onTabReturn);
  window.addEventListener("focus", onTabReturn);

  return {
    get connected() { return Boolean(conn); },
    get features() { return found?.features ?? null; }, // what the program we found can send (null until we have looked)
    get usesRelay() { return Boolean(relay); }, // TikTok chat comes from the site’s relay, so links work on any PC
    get platform() { return current; },
    get channel() { return input.value; },
    cleanChannel: () => cleanName(firstKey(), input.value),
    /** In "both": the two cleaned names ({ tiktok, twitch }, each "" until it is acceptable). */
    cleanChannels: () => ({ tiktok: cleanName("tiktok", input.value), twitch: cleanName("twitch", input2.value) }),
    get twitchChannel() { return input2.value; },
    onChange: (fn) => listeners.add(fn),
    setPlatform: (id) => { platformChips.set(id); setPlatform(id); },
    /** Connects again (for a page whose settings changed what it waits for). Does nothing when not connected. */
    restart: () => { if (conn) { disconnect(); connectNow(); } },
  };
}
