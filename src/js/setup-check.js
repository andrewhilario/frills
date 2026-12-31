// "Check my setup": a button beside "Copy link" that answers "did my overlay open in OBS or TikTok LIVE Studio?". It asks the Frills server whether an overlay of this account
// opened in the last hour (the server notes each opening, see worker/seen.mjs) and says so in plain words, or says what to look at when it did not. It can tell that an overlay opened,
// not that it is still running, and the words never claim more.
//
// `setupReply` is the plain part (no page needed): the link and the server's answer in, the words and the state out. `mountSetupCheck` puts the button on the page.

import { accountOf, loadOf } from "./stats-events.js";
import { el } from "./feed.js";

/** What each overlay is called in a sentence. */
export const KIND_NAMES = {
  chat: "chat",
  alerts: "alerts",
  gifts: "last gifts",
  jar: "gift jar",
  goal: "goal",
  likers: "top likers",
  gifters: "top gifters",
  labels: "labels",
  counter: "counter",
  timer: "timer",
  tts: "Talking Pet",
  songs: "song requests",
  outline: "Stream Outline",
  actions: "actions",
  gallery: "gift gallery",
  wheel: "wheel",
  battle: "battle scoreboard",
  hearts: "floating hearts",
};

/** Where an overlay of each kind can be added, in words. Actions control OBS or Streamlabs Desktop, so TikTok LIVE Studio is not named for them (the Actions page says so too). */
const WHERE = {
  actions: {
    from: "OBS, Streamlabs Desktop or a browser",
    add: "OBS (Sources, +, Browser) or Streamlabs Desktop (Sources, +, Browser Source)",
    own: "Browser source",
    links: [{ href: "/guides/obs/", text: "OBS guide" }],
  },
};
const WHERE_DEFAULT = {
  from: "OBS, TikTok LIVE Studio or a browser",
  add: "OBS (Sources, +, Browser) or TikTok LIVE Studio (add a Link source)",
  own: "Browser source or Link source",
  links: [{ href: "/guides/obs/", text: "OBS guide" }, { href: "/guides/live-studio/", text: "LIVE Studio guide" }],
};

/** What else is worth knowing once an overlay of this kind is found (only where the overlay has no picture to show it is running). */
const FOUND_NOTES = {
  actions: " Actions only run while this source stays loaded, so in OBS leave Shutdown source when not visible unticked.",
};

/** "just now", "2 minutes ago", "an hour ago": seconds -> words. */
export function agoWords(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 45) return "just now";
  const m = Math.floor(s / 60);
  if (m < 2) return "a minute ago";
  if (m < 60) return `${m} minutes ago`;
  return "an hour ago";
}

/** The overlay kind and the account an overlay link names: { kind, account } with "" for what the link does not say. */
export function linkParts(link) {
  try {
    const url = new URL(link, "file:///");
    return { kind: loadOf(url.pathname), account: url.searchParams.get("demo") === "1" ? "" : accountOf(url.searchParams) };
  } catch {
    return { kind: "", account: "" };
  }
}

/**
 * What to tell the person. `link` is what is in the link box; `answer` is the server's answer ({ enabled, seen: { chat: 95 } }), or null when it could not be asked.
 * Returns { state, title, body, links } where state is "found" | "missing" | "wait" | "unknown", and links are [{ href, text }].
 */
export function setupReply(link, answer) {
  const { kind, account } = linkParts(link);
  const name = KIND_NAMES[kind] ?? "overlay";
  const where = WHERE[kind] ?? WHERE_DEFAULT;
  if (!String(link ?? "").trim()) {
    return { state: "wait", title: "Your link isn't ready yet.", body: "Type your name in the step above and your link appears here. Then add it to your streaming app and check again.", links: [] };
  }
  if (!kind) {
    return { state: "unknown", title: "This link can't be checked.", body: "Check my setup works for the normal overlay links from the editors, not for a saved cloud link.", links: [] };
  }
  if (!account || /^(tiktok|twitch):frills_demo$/.test(account)) {
    return { state: "wait", title: "That's the practice name.", body: "Practice links can't be checked. Type your own name above, copy the new link and add it to your streaming app.", links: [] };
  }
  if (!answer) {
    return { state: "unknown", title: "Couldn't check right now.", body: "Check your internet and try again in a minute.", links: [] };
  }
  if (answer.enabled === false) {
    return { state: "unknown", title: "Checking isn't available right now.", body: "Your overlay still works. Add the link to your streaming app and look at the preview there.", links: [] };
  }
  const seen = answer.seen && typeof answer.seen === "object" ? answer.seen : {};
  if (Number.isFinite(seen[kind])) {
    return {
      state: "found",
      title: `Found it. Your ${name} overlay opened ${agoWords(seen[kind])}.`,
      body: `That means the link reached Frills from ${where.from}. If it isn't showing on your stream, make sure its source is switched on in your scene.${FOUND_NOTES[kind] ?? ""}`,
      links: [],
    };
  }
  const others = Object.entries(seen).filter(([k, s]) => KIND_NAMES[k] && Number.isFinite(s)).sort((a, b) => a[1] - b[1]);
  if (others.length) {
    const [other, age] = others[0];
    return {
      state: "missing",
      title: `Your ${name} overlay hasn't opened yet.`,
      body: `Your ${KIND_NAMES[other]} overlay opened ${agoWords(age)}, so the connection works. Add this link as its own ${where.own} and check again.`,
      links: [],
    };
  }
  return {
    state: "missing",
    title: `Your ${name} overlay hasn't opened in the last hour.`,
    body: `Paste the link into ${where.add}, press OK, then check again. If you only opened it in a browser tab, that counts too.`,
    links: where.links,
  };
}

/** Asks the server about an account. Resolves with its answer, or null when it could not be reached or said no. Never rejects. */
export async function askSeen(account, fetchFn = globalThis.fetch) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const res = await fetchFn(`/api/seen?a=${encodeURIComponent(account)}`, { cache: "no-store", signal: stop.signal });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.ok === true ? body : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Puts a "Check my setup" button next to the copy button of a link box, and the answer below it. `link` is the read-only input holding the link; the button is added to
 * the `.linkfield__actions` beside it. Does nothing when the page has no such box.
 */
export function mountSetupCheck({ link, askFn = askSeen } = {}) {
  const field = link?.closest(".linkfield");
  const actions = field?.querySelector(".linkfield__actions");
  if (!actions || actions.querySelector("[data-setup-check]")) return null;
  const button = el("button", { type: "button", className: "btn btn--soft", textContent: "Check my setup" });
  button.dataset.setupCheck = "";
  const answer = el("div", { className: "linkfield__check" });
  answer.setAttribute("role", "status");
  answer.hidden = true;
  actions.append(button);
  actions.after(answer);
  let turn = 0;
  const show = (reply) => {
    answer.replaceChildren();
    answer.hidden = false;
    answer.dataset.state = reply.state;
    answer.append(el("p", { className: "linkfield__check-title", textContent: reply.title }), el("p", { className: "linkfield__check-body", textContent: reply.body }));
    if (reply.links.length) {
      const row = el("div", { className: "linkfield__check-links" });
      for (const l of reply.links) row.append(el("a", { href: l.href, textContent: l.text }));
      answer.append(row);
    }
    answer.scrollIntoView?.({ block: "nearest" });
  };
  button.addEventListener("click", async () => {
    const mine = ++turn;
    const { kind, account } = linkParts(link.value);
    const askable = Boolean(link.value.trim() && kind && account && !/^(tiktok|twitch):frills_demo$/.test(account));
    if (!askable) { show(setupReply(link.value, null)); return; }
    button.disabled = true;
    button.textContent = "Checking…";
    answer.hidden = false;
    answer.dataset.state = "wait";
    answer.replaceChildren(el("p", { className: "linkfield__check-title", textContent: "Looking for your overlay…" }));
    const result = await askFn(account);
    if (mine !== turn) return;
    button.disabled = false;
    button.textContent = "Check again";
    show(setupReply(link.value, result));
  });
  return { button, answer };
}
