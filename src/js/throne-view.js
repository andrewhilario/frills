// Draws the Throne King LIVE mini-game overlay. Strictly uses textContent / text nodes; zero inline style="" attributes.

import { el } from "./feed.js";
import { lookVars } from "./widget-settings.js";
import { decoPieces, hasDeco, seedOf } from "./decor.js";

const SVG_NS = "http://www.w3.org/2000/svg";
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

export function makeCrownSvg() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 36 26");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("throne__crown");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M3 21L6 8l7 6 5-10 5 10 7-6 3 13H3z");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

export function makeAvatar(person) {
  const initial = [...(person?.name || "?")][0].toUpperCase();
  const av = el("span", { className: "throne__av", textContent: initial });
  av.setAttribute("aria-hidden", "true");
  if (person?.avatar) {
    const img = el("img", { className: "throne__avimg", src: person.avatar, alt: "", referrerPolicy: "no-referrer" });
    img.addEventListener("load", () => av.classList.add("throne__av--pic"));
    img.addEventListener("error", () => img.remove());
    av.append(img);
  }
  return av;
}

/** Sixteen falling pieces for a .gway__confetti layer. */
export const makeConfetti = () => Array.from({ length: 16 }, (_, i) => {
  const piece = el("span", { className: `gway__conf gway__conf--${(i % 4) + 1}` });
  piece.style.setProperty("--ci", String(i));
  return piece;
});

function fmtReign(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(r).padStart(2, "0")}s`;
  return `${r}s`;
}

export function createThroneView(host) {
  const root = el("div", { className: "thronew" });
  host.append(root);

  const card = el("div", { className: "throne" });
  const confettiLayer = el("div", { className: "gway__confetti" });
  confettiLayer.setAttribute("aria-hidden", "true");

  const head = el("div", { className: "throne__head" });
  const titlePill = el("span", { className: "throne__title" });
  const reignPill = el("span", { className: "throne__reign" });
  head.append(titlePill, reignPill);

  const banner = el("div", { className: "throne__banner", hidden: true });

  const body = el("div", { className: "throne__body" });
  const pedestal = el("div", { className: "throne__pedestal" });
  const crown = makeCrownSvg();
  const avSlot = el("span", { className: "throne__avslot" });
  pedestal.append(crown, avSlot);

  const info = el("div", { className: "throne__info" });
  const labelEl = el("span", { className: "throne__label" });
  const nameEl = el("strong", { className: "throne__name" });
  const scoreEl = el("span", { className: "throne__score" });
  info.append(labelEl, nameEl, scoreEl);

  body.append(pedestal, info);

  const foot = el("div", { className: "throne__foot" });
  const challengeEl = el("span", { className: "throne__challenge" });
  foot.append(challengeEl);

  card.append(confettiLayer, head, banner, body, foot);
  root.append(card);

  let settings = null;
  let lastSnap = null;
  let bannerTimer = 0;

  function celebrate(ev) {
    if (!settings) return;
    card.classList.remove("throne--dethrone");
    void card.offsetWidth;
    card.classList.add("throne--dethrone");

    banner.textContent = ev?.previousKing?.name
      ? `NEW KING! ${ev.king.name} dethroned ${ev.previousKing.name}!`
      : `${ev.king.name} claimed the Throne!`;
    banner.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { banner.hidden = true; }, 4200);

    confettiLayer.replaceChildren();
    if (!settings.confetti || reducedMotion()) return;
    confettiLayer.append(...makeConfetti());
  }

  function render(snap) {
    lastSnap = snap;
    if (!snap || !settings) return;

    const hiddenEmpty = Boolean(settings.hideWhenEmpty && !snap.king);
    root.dataset.hidden = String(hiddenEmpty);
    root.dataset.empty = String(!snap.king);

    titlePill.textContent = settings.title || "Throne King";
    reignPill.hidden = !(snap.king && settings.showReignTime);
    if (!reignPill.hidden) reignPill.textContent = `Reign ${fmtReign(snap.reignSec)}`;

    const unit = settings.unitLabel || "pts";
    if (snap.king) {
      avSlot.replaceChildren(makeAvatar(snap.king));
      labelEl.textContent = settings.crownLabel || "Reigning Monarch";
      nameEl.textContent = snap.king.name;
      scoreEl.textContent = `${snap.king.score.toLocaleString("en-US")} ${unit}`;
      scoreEl.hidden = false;
    } else {
      avSlot.replaceChildren(makeAvatar({ name: "?" }));
      labelEl.textContent = "Throne is open";
      nameEl.textContent = "Claim the Crown!";
      scoreEl.textContent = `Drop ${Math.max(1, settings.minDiamonds || 1).toLocaleString("en-US")}+ ${unit}`;
      scoreEl.hidden = false;
    }

    foot.hidden = !settings.showChallenger;
    if (!foot.hidden) {
      if (snap.king) {
        const beat = `${snap.neededToDethrone.toLocaleString("en-US")} ${unit}`;
        const runner = snap.challenger ? ` · #2 ${snap.challenger.name} (${snap.challenger.score.toLocaleString("en-US")})` : "";
        challengeEl.textContent = `Beat ${beat} to dethrone${runner}`;
      } else {
        challengeEl.textContent = "Send a gift, sub, or bits to take the throne";
      }
    }
  }

  return {
    apply(next) {
      settings = next;
      for (const [name, value] of Object.entries(lookVars(next))) root.style.setProperty(name, value);
      root.dataset.align = next.align || "left";
      root.dataset.layout = next.layout || "royal";
      dress(root, next.deco);
      if (lastSnap) render(lastSnap);
    },
    render,
    celebrate,
    clear() {
      clearTimeout(bannerTimer);
      banner.hidden = true;
      confettiLayer.replaceChildren();
    },
  };
}
