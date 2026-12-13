// Draws the Live Chat Polls overlay. Strictly uses textContent / text nodes; zero inline style="" HTML attributes.

import { el } from "./feed.js";
import { lookVars } from "./widget-settings.js";
import { decoPieces, hasDeco, seedOf } from "./decor.js";

function dress(host, pack) {
  host.querySelector(":scope > .widget__deco")?.remove();
  host.style.removeProperty("--peek-ratio");
  const pieces = pack && pack !== "none" ? decoPieces(pack, seedOf(host.className + pack)) : null;
  host.dataset.deco = hasDeco(pieces) ? pack : "none";
  if (!hasDeco(pieces)) return;
  const layer = el("span", { className: "widget__deco" });
  layer.setAttribute("aria-hidden", "true");
  const piece = (what, className) => {
    const img = el("img", { className, alt: "", decoding: "async" });
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove(), { once: true });
    img.src = what.src;
    layer.append(img);
  };
  if (pieces.peek) piece(pieces.peek, "deco__peek");
  if (pieces.corner) piece(pieces.corner, "deco__corner");
  pieces.spark.forEach((what, i) => piece(what, `deco__spark deco__spark--${i + 1}`));
  host.append(layer);
  if (pieces.peek?.ratio) host.style.setProperty("--peek-ratio", String(pieces.peek.ratio));
}

function fmtClock(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function createPollView(host) {
  const root = el("div", { className: "pollw" });
  host.append(root);

  const card = el("div", { className: "pollcard" });
  const head = el("div", { className: "pollcard__head" });
  const statusPill = el("span", { className: "pollcard__status" });
  const timerPill = el("span", { className: "pollcard__timer" });
  head.append(statusPill, timerPill);

  const questionEl = el("p", { className: "pollcard__q" });
  const listEl = el("div", { className: "pollcard__list" });
  const foot = el("div", { className: "pollcard__foot" });
  const totalEl = el("span", { className: "pollcard__total" });
  const hintEl = el("span", { className: "pollcard__hint" });
  foot.append(totalEl, hintEl);

  card.append(head, questionEl, listEl, foot);
  root.append(card);

  let settings = null;
  let lastSnap = null;
  let rowNodes = [];

  function ensureRows(count) {
    if (rowNodes.length === count) return;
    listEl.replaceChildren();
    rowNodes = [];
    for (let i = 0; i < count; i++) {
      const row = el("div", { className: "pollrow" });
      const fill = el("div", { className: "pollrow__fill" });
      fill.setAttribute("aria-hidden", "true");
      const content = el("div", { className: "pollrow__content" });
      const key = el("span", { className: "pollrow__key", textContent: `!${i + 1}` });
      const label = el("span", { className: "pollrow__label" });
      const stat = el("span", { className: "pollrow__stat" });
      content.append(key, label, stat);
      row.append(fill, content);
      listEl.append(row);
      rowNodes.push({ row, fill, key, label, stat });
    }
  }

  function render(snap) {
    lastSnap = snap;
    if (!snap || !settings) return;

    const idleHidden = Boolean(settings.hideWhenIdle && snap.state === "closed" && snap.totalVotes === 0);
    root.dataset.hidden = String(idleHidden);
    root.dataset.state = snap.state;

    statusPill.textContent = snap.state === "open" ? "LIVE POLL" : "POLL CLOSED";
    timerPill.hidden = !(snap.state === "open" && snap.hasTimer && snap.remainingSec > 0);
    if (!timerPill.hidden) timerPill.textContent = fmtClock(snap.remainingSec);

    questionEl.textContent = snap.question;
    ensureRows(snap.items.length);

    for (let i = 0; i < snap.items.length; i++) {
      const item = snap.items[i];
      const parts = rowNodes[i];
      parts.row.dataset.leading = String(item.leading);
      parts.row.dataset.winner = String(snap.state === "closed" && item.leading);
      parts.fill.style.setProperty("--pct", `${item.pct}%`);
      parts.label.textContent = item.label;
      parts.stat.hidden = !settings.showPercent;
      if (settings.showPercent) {
        parts.stat.textContent = `${item.pct}% (${item.votes.toLocaleString("en-US")})`;
      }
    }

    totalEl.textContent = `${snap.uniqueVoters.toLocaleString("en-US")} ${snap.uniqueVoters === 1 ? "voter" : "voters"}`;
    hintEl.textContent = snap.state === "open" ? `Type !1–!${snap.items.length} to vote` : (snap.winners.length === 1 ? `Winner: ${snap.winners[0].label}` : "Voting ended");
  }

  return {
    apply(next) {
      settings = next;
      for (const [name, value] of Object.entries(lookVars(next))) root.style.setProperty(name, value);
      root.dataset.align = next.align || "left";
      root.dataset.layout = next.layout || "card";
      dress(root, next.deco);
      if (lastSnap) render(lastSnap);
    },
    render,
  };
}
