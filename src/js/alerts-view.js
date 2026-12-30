// Draws alerts. The engine (alerts.js) says what to show and when; this makes the card, runs its entrance, its burst of particles and its
// exit with CSS animations, and takes it away. Everything somebody else wrote (a name, a gift) goes in with textContent and text nodes,
// never as HTML.

import { el } from "./feed.js";
import { wording } from "./alerts.js";
import { MEDIA_ID, alertVars, mediaUrl } from "./alerts-settings.js";
import { decoPieces, hasDeco, seedOf } from "./decor.js";

const BURST = [10, 18, 30]; // particles for a small, medium and big alert
/** The small label some card styles show along the top (a trading card's name bar, a profile card's banner). */
const KIND_TAGS = { follow: "New follower", gift: "Gift", share: "Shared the LIVE", box: "Treasure box", sub: "New sub", subgift: "Gifted subs", bits: "Bits", raid: "Raid", redeem: "Reward" };
const VIP_TAGS = { gift: "★ VIP GIFT", box: "★ BIG BOX", bits: "★ VIP CHEER", subgift: "★ SUB BOMB", sub: "★ VIP RESUB", raid: "★ BIG RAID", redeem: "★ BIG REWARD" };
const LEGACY_PACKS = { frogpond: "frog2" };
/** The pack of little pictures the alerts wear: the `deco` setting, else what an old card style implied, else none. */
const packOf = (c) => (c.deco && c.deco !== "none" ? c.deco : LEGACY_PACKS[c.card] ?? "none");
const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const rand = (min, max) => min + Math.random() * (max - min);

/**
 * The alerts on a page. `host` is an empty element the overlay or the editor's preview gives us (positioned over the whole stage).
 * Returns { apply(config), show(item), hide(item), clear() }.
 */
export function createAlertView(host) {
  host.classList.add("alerts");
  let config = null;
  const cards = new Map();
  const shown = new Map(); // what each alert on screen is made of, so its pictures can change with the settings

  function apply(next) {
    config = next;
    for (const [name, value] of Object.entries(alertVars(next))) host.style.setProperty(name, value);
    host.dataset.card = next.card || "card";
    host.dataset.deco = packOf(next);
    host.dataset.vip = next.vipSpotlight === false ? "off" : "on";
    host.dataset.vpos = next.vpos;
    host.dataset.hpos = next.hpos;
    host.dataset.enter = next.enter;
    host.dataset.leave = next.leave;
    host.dataset.idle = next.idle;
    host.dataset.align = next.align || "left";
    host.style.setProperty("--a-dir", next.hpos === "right" ? "1" : "-1");
    for (const { item, card, node } of shown.values()) dress(item, card, node, packOf(next)); // the alerts already showing change too
  }

  function avatar(item) {
    const node = el("span", { className: "alert__av", textContent: [...(item.name || "?")][0].toUpperCase() });
    node.setAttribute("aria-hidden", "true");
    // The big picture when TikTok sent one (a trading, profile or polaroid card draws it large, where the 100 px one is blurry), the small one if that cannot be loaded.
    const sources = [item.hd, item.avatar].filter(Boolean);
    if (sources.length) {
      let tried = 0;
      const img = el("img", { className: "alert__img", src: sources[0], alt: "", referrerPolicy: "no-referrer" });
      img.addEventListener("load", () => node.classList.add("alert__av--pic"));
      img.addEventListener("error", () => { if (++tried < sources.length) img.src = sources[tried]; else img.remove(); });
      node.append(img);
    }
    return node;
  }

  /**
   * The pictures a card wears (a frog peeking over the top, a scene on the corner, sparkles): our own, never anything a viewer wrote. Any earlier
   * ones come off first, so this also takes them away (pack "none") or swaps them. The pieces depend only on the alert, so they stay the same.
   */
  function dress(item, card, node, pack) {
    card.querySelector(".alert__deco")?.remove();
    node.classList.remove("alert--dressed");
    node.style.removeProperty("--peek-ratio");
    const pieces = pack === "none" ? null : decoPieces(pack, seedOf(item.key));
    if (!hasDeco(pieces)) return;
    const layer = el("span", { className: "alert__deco" });
    layer.setAttribute("aria-hidden", "true");
    const piece = (what, className) => {
      const img = el("img", { className, alt: "", decoding: "async" });
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => img.remove(), { once: true }); // a picture that does not load leaves no hole
      img.src = what.src;
      layer.append(img);
    };
    if (pieces.peek) piece(pieces.peek, "deco__peek");
    if (pieces.corner) piece(pieces.corner, "deco__corner");
    pieces.spark.forEach((what, i) => piece(what, `deco__spark deco__spark--${i + 1}`));
    card.append(layer);
    node.classList.add("alert--dressed"); // the alert makes room for them
    if (pieces.peek?.ratio) node.style.setProperty("--peek-ratio", String(pieces.peek.ratio)); // the room the friend on top needs
  }

  function burst(item) {
    const layer = el("span", { className: "alert__fx" });
    layer.setAttribute("aria-hidden", "true");
    if (item.fx === "none" || reducedMotion()) return layer;
    layer.dataset.fx = item.fx;
    const count = BURST[item.tier - 1] ?? BURST[0];
    for (let i = 0; i < count; i++) {
      const p = el("i");
      const angle = rand(0, Math.PI * 2);
      const far = rand(70, 150) * (1 + (item.tier - 1) * 0.35);
      p.style.setProperty("--x", Math.round(Math.cos(angle) * far * 1.5) + "px");
      p.style.setProperty("--y", Math.round(Math.sin(angle) * far) + "px");
      p.style.setProperty("--r", Math.round(rand(-200, 200)) + "deg");
      p.style.setProperty("--d", Math.round(rand(0, 260)) + "ms");
      p.style.setProperty("--s", rand(0.7, 1.4).toFixed(2));
      layer.append(p);
    }
    return layer;
  }

  function show(item) {
    if (!config) return;
    const words = el("span", { className: "alert__words" });
    for (const piece of wording(item, config)) {
      words.append(piece.mark ? el("strong", { className: "alert__mark", textContent: piece.text }) : document.createTextNode(piece.text));
    }
    const isVip = item.tier === 3 && config.vipSpotlight !== false;
    const card = el("div", { className: "alert__card" });
    card.append(el("span", { className: "alert__tag", textContent: (isVip ? VIP_TAGS[item.kind] : KIND_TAGS[item.kind]) ?? "" }));
    const custom = item.image && MEDIA_ID.test(item.image) ? el("img", { className: `alert__custom alert__custom--${config.imageMode}`, src: mediaUrl(item.image), alt: "", referrerPolicy: "no-referrer" }) : null;
    if (custom) custom.addEventListener("error", () => custom.remove()); // a file that was deleted just leaves the alert without it
    if (custom && config.imageMode === "avatar") card.append(custom);
    else if (config.avatar) card.append(avatar(item));
    card.append(words);
    if (isVip) card.append(el("span", { className: "alert__vip", "aria-hidden": "true", textContent: "★ VIP" }));
    if (custom && config.imageMode === "beside") card.append(custom);
    if (config.giftPicture && item.picture) card.append(el("img", { className: "alert__gift", src: item.picture, alt: "", referrerPolicy: "no-referrer" }));
    const node = el("div", { className: "alert alert--in" }, burst(item), card);
    if (custom && config.imageMode === "sticker") node.append(custom);
    dress(item, card, node, packOf(config));
    shown.set(item.key, { item, card, node });
    node.dataset.kind = item.kind;
    node.dataset.tier = String(item.tier);
    node.setAttribute("role", "status");
    cards.set(item.key, node);
    host.append(node);
  }

  function hide(item) {
    const node = cards.get(item.key);
    if (!node) return;
    cards.delete(item.key);
    shown.delete(item.key);
    node.classList.remove("alert--in");
    node.classList.add("alert--out");
    setTimeout(() => node.remove(), (config?.speed ?? 500) + 80);
  }

  function clear() {
    for (const node of cards.values()) node.remove();
    cards.clear();
    shown.clear();
  }

  function setAvatar(key, url) {
    const entry = shown.get(key);
    if (!entry || !url) return;
    if (!entry.item.avatar) entry.item.avatar = url;
    const av = entry.card.querySelector(".alert__av");
    if (!av || av.querySelector(".alert__img")) return;
    const img = el("img", { className: "alert__img", src: url, alt: "", referrerPolicy: "no-referrer" });
    img.addEventListener("load", () => av.classList.add("alert__av--pic"), { once: true });
    img.addEventListener("error", () => img.remove(), { once: true });
    av.append(img);
  }

  return { apply, show, hide, clear, setAvatar };
}
