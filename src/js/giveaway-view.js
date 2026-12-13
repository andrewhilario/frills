// Draws the Giveaways & Keyword Raffle overlay. All viewer-supplied strings go strictly into
// textContent / text nodes, never innerHTML. Zero inline style="" HTML attributes.

import { el } from "./feed.js";
import { lookVars } from "./widget-settings.js";
import { decoPieces, hasDeco, seedOf } from "./decor.js";
import { normalizedKeyword } from "./giveaway.js";
import { playWheelTick } from "./widgets-view.js";

const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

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

function makeAvatar(entry, className) {
  const initial = [...(entry?.name || "?")][0].toUpperCase();
  const av = el("span", { className, textContent: initial });
  av.setAttribute("aria-hidden", "true");
  if (entry?.avatar) {
    const img = el("img", { className: `${className}img`, src: entry.avatar, alt: "", referrerPolicy: "no-referrer" });
    img.addEventListener("load", () => av.classList.add(`${className}--pic`));
    img.addEventListener("error", () => img.remove());
    av.append(img);
  }
  return av;
}

/** Creates the Giveaway overlay view inside `host`. Returns { apply, render, rollTo, clear }. */
export function createGiveawayView(host, { onTick, onWin } = {}) {
  const root = el("div", { className: "giveaway" });
  host.append(root);

  const card = el("div", { className: "gway" });
  const head = el("div", { className: "gway__head" });
  const statusPill = el("span", { className: "gway__status" });
  const luckBadge = el("span", { className: "gway__luck" });
  head.append(statusPill, luckBadge);

  const titleEl = el("p", { className: "gway__title" });
  const prizeEl = el("p", { className: "gway__prize" });

  const divider = el("div", { className: "gway__divider" });
  divider.setAttribute("aria-hidden", "true");

  // Stage area: shows entrant CTA, rolling reel, or winner spotlight
  const stage = el("div", { className: "gway__stage" });

  const enterBox = el("div", { className: "gway__enter" });
  const kwPrompt = el("span", { className: "gway__prompt" });
  const kwChip = el("strong", { className: "gway__kw" });
  enterBox.append(kwPrompt, kwChip);

  const reelBox = el("div", { className: "gway__reel", hidden: true });
  const reelLabel = el("span", { className: "gway__reel-label", textContent: "Drawing winner..." });
  const reelSlot = el("div", { className: "gway__reel-slot" });
  reelBox.append(reelLabel, reelSlot);

  const winnerBox = el("div", { className: "gway__winner", hidden: true });
  const confettiLayer = el("div", { className: "gway__confetti" });
  confettiLayer.setAttribute("aria-hidden", "true");
  const winnerTag = el("span", { className: "gway__winner-tag", textContent: "WINNER" });
  const winnerRow = el("div", { className: "gway__winner-row" });
  const winnerAvSlot = el("span", { className: "gway__winner-avslot" });
  const winnerName = el("strong", { className: "gway__winner-name" });
  winnerRow.append(winnerAvSlot, winnerName);
  const winnerMeta = el("span", { className: "gway__winner-meta" });
  winnerBox.append(confettiLayer, winnerTag, winnerRow, winnerMeta);

  stage.append(enterBox, reelBox, winnerBox);

  const footer = el("div", { className: "gway__foot" });
  const countPill = el("span", { className: "gway__count" });
  const chipsRow = el("div", { className: "gway__chips" });
  footer.append(countPill, chipsRow);

  card.append(head, titleEl, prizeEl, divider, stage, footer);
  root.append(card);

  let settings = null;
  let lastSnap = null;
  let rollToken = 0;

  function burstConfetti() {
    confettiLayer.replaceChildren();
    if (!settings?.confetti || reducedMotion()) return;
    for (let i = 0; i < 16; i++) {
      const piece = el("span", { className: `gway__conf gway__conf--${(i % 4) + 1}` });
      piece.style.setProperty("--ci", String(i));
      confettiLayer.append(piece);
    }
  }

  function renderMeta() {
    if (!settings) return;
    titleEl.textContent = settings.title || "Stream Giveaway";
    titleEl.hidden = !settings.title;
    prizeEl.textContent = settings.prize || "";
    prizeEl.hidden = !settings.prize;

    const kw = normalizedKeyword(settings);
    if (kw) {
      kwPrompt.textContent = "Type ";
      kwChip.textContent = kw;
      kwChip.hidden = false;
    } else {
      kwPrompt.textContent = "Chat anything to enter";
      kwChip.textContent = "";
      kwChip.hidden = true;
    }

    const luck = Number(settings.subLuck) || 1;
    luckBadge.textContent = luck > 1 ? `Subs & VIPs ${luck}x` : "";
    luckBadge.hidden = luck <= 1;
  }

  function render(snap) {
    lastSnap = snap;
    if (!snap || !settings) return;

    const idleHidden = Boolean(settings.hideWhenIdle && snap.state === "closed" && snap.count === 0);
    root.dataset.hidden = String(idleHidden);
    root.dataset.state = snap.state;

    const kw = normalizedKeyword(settings);
    if (snap.state === "open") {
      statusPill.textContent = kw ? `OPEN · ${kw.toUpperCase()}` : "OPEN · CHAT TO ENTER";
    } else if (snap.state === "closed") {
      statusPill.textContent = "ENTRIES CLOSED";
    } else if (snap.state === "rolling") {
      statusPill.textContent = "DRAWING WINNER";
    } else {
      statusPill.textContent = "WINNER PICKED";
    }

    enterBox.hidden = snap.state === "rolling" || snap.state === "winner";
    reelBox.hidden = snap.state !== "rolling";
    winnerBox.hidden = snap.state !== "winner";

    if (snap.state === "closed") {
      kwPrompt.textContent = snap.count > 0 ? "Waiting for the draw..." : "Giveaway is closed";
      kwChip.hidden = true;
    } else if (snap.state === "open") {
      renderMeta();
    }

    if (snap.state === "winner" && snap.winner) {
      winnerAvSlot.replaceChildren(makeAvatar(snap.winner, "gway__av"));
      winnerName.textContent = snap.winner.name;
      const ticketLabel = snap.winner.tickets > 1 ? ` · ${snap.winner.tickets}x luck` : "";
      winnerMeta.textContent = `Out of ${snap.count.toLocaleString("en-US")} ${snap.count === 1 ? "entrant" : "entrants"}${ticketLabel}`;
    }

    const ticketWord = snap.totalTickets > snap.count ? ` (${snap.totalTickets.toLocaleString("en-US")} tickets)` : "";
    countPill.textContent = `${snap.count.toLocaleString("en-US")} ${snap.count === 1 ? "entrant" : "entrants"}${ticketWord}`;

    chipsRow.hidden = !settings.showList || snap.count === 0;
    if (!chipsRow.hidden) {
      chipsRow.replaceChildren();
      const recent = snap.entries.slice(-6).reverse();
      for (const entry of recent) {
        const chip = el("span", { className: "gway__chip" });
        chip.append(makeAvatar(entry, "gway__chipav"));
        chip.append(el("span", { className: "gway__chipname", textContent: entry.name }));
        if (entry.tickets > 1) {
          chip.append(el("span", { className: "gway__chipluck", textContent: `${entry.tickets}x` }));
        }
        chipsRow.append(chip);
      }
    }
  }

  async function rollTo(drawData, { rollMs = 4000 } = {}) {
    const token = ++rollToken;
    const reel = drawData?.reel ?? [];
    if (!reel.length) return;

    enterBox.hidden = true;
    winnerBox.hidden = true;
    reelBox.hidden = false;
    root.dataset.state = "rolling";
    statusPill.textContent = "DRAWING WINNER";

    const drawStep = (item, final) => {
      reelSlot.replaceChildren(makeAvatar(item, "gway__av"), el("span", { className: "gway__reel-name", textContent: item.name }));
      reelSlot.classList.remove("gway__reel-slot--tick");
      void reelSlot.offsetWidth;
      reelSlot.classList.add("gway__reel-slot--tick");
      if (!final) {
        if (onTick) onTick();
        else if (settings?.tickSound) playWheelTick();
      }
    };

    if (reducedMotion() || rollMs <= 300) {
      drawStep(reel[reel.length - 1], true);
      await new Promise((r) => setTimeout(r, 250));
      if (token !== rollToken) return;
      burstConfetti();
      onWin?.();
      return;
    }

    // Decelerate smoothly across the reel steps (fast start, suspenseful slow finish)
    const totalSteps = reel.length;
    const weights = [];
    let weightSum = 0;
    for (let i = 0; i < totalSteps; i++) {
      const t = i / Math.max(1, totalSteps - 1);
      const w = 0.35 + t * t * 2.4;
      weights.push(w);
      weightSum += w;
    }

    for (let i = 0; i < totalSteps; i++) {
      if (token !== rollToken) return;
      const isFinal = i === totalSteps - 1;
      drawStep(reel[i], isFinal);
      const stepDelay = Math.max(55, Math.round((weights[i] / weightSum) * rollMs));
      await new Promise((r) => setTimeout(r, stepDelay));
    }

    if (token !== rollToken) return;
    burstConfetti();
    onWin?.();
  }

  return {
    apply(next) {
      settings = next;
      for (const [name, value] of Object.entries(lookVars(next))) root.style.setProperty(name, value);
      root.dataset.align = next.align || "left";
      root.dataset.layout = next.layout || "card";
      dress(root, next.deco);
      renderMeta();
      if (lastSnap) render(lastSnap);
    },
    render,
    rollTo,
    clear() {
      rollToken += 1;
      confettiLayer.replaceChildren();
    },
  };
}
