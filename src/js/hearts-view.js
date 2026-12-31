// Draws the floating hearts. The movement is all in widgets.css; this only makes a heart, gives it its own path, and takes it away when it has faded.

import { el } from "./feed.js";
import { heartLimit, heartsFor } from "./hearts.js";
import { makeAvatar } from "./throne-view.js";
import { applyLook, counterIcon } from "./widgets-view.js";

const COLORS = ["#ff4d6d", "#ff8fab", "#ffb703", "#6fdc8c", "#4cc9f0", "#b388ff"];
const FACE_EVERY_MS = 4000; // someone who keeps tapping sends their picture this often, and hearts in between
const between = (low, high) => low + Math.random() * (high - low);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function createHeartsView(host) {
  const root = el("div", { className: "hearts" });
  root.setAttribute("aria-hidden", "true");
  host.append(root);
  let settings = null;
  const faces = new Map(); // person -> when their picture last went up

  function send(person) {
    const color = settings.rainbow ? pick(COLORS) : pick([settings.accent, settings.pop]);
    const piece = el("span", { className: "heart__piece" });
    if (person) piece.append(makeAvatar(person));
    piece.append(counterIcon("heart"));
    const heart = el("span", { className: person ? "heart heart--who" : "heart" }, el("span", { className: "heart__sway" }, piece));
    const own = {
      color,
      "--x": between(0, 1).toFixed(3),
      "--y": between(0, 1).toFixed(3),
      "--rise": `${Math.round((root.clientHeight * settings.rise * between(0.7, 1)) / 100)}px`,
      "--wait": `${Math.round(between(0, 900))}ms`, // the relay sends a second of taps in one go: spread them out again
      "--time": `${Math.round(between(3600, 5600))}ms`,
      "--sway": `${Math.round(between(1300, 2300))}ms`,
      "--big": between(0.75, 1.15).toFixed(2),
    };
    for (const [name, value] of Object.entries(own)) heart.style.setProperty(name, value);
    heart.addEventListener("animationend", (e) => { if (e.animationName === "heart-fade") heart.remove(); });
    root.append(heart);
  }

  return {
    apply(next) {
      settings = next;
      applyLook(root, { ...next, deco: "none" });
    },
    /** One line of likes from the relay: { kind: "like", user, name, avatar, count }. */
    add(event) {
      if (!settings || event?.kind !== "like" || !(event.count > 0)) return;
      const now = Date.now();
      let left = heartsFor(event.count, settings.amount);
      if (settings.showPictures && now - (faces.get(event.user) ?? 0) >= FACE_EVERY_MS && root.childElementCount < heartLimit(settings.amount)) {
        if (faces.size > 500) faces.clear();
        faces.set(event.user, now);
        send(event);
        left -= 1;
      }
      for (; left > 0 && root.childElementCount < heartLimit(settings.amount); left -= 1) send(null);
    },
    clear() { root.replaceChildren(); faces.clear(); },
  };
}
