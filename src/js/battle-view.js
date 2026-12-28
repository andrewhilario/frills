// Draws the battle scoreboard. Names come from TikTok, so everything is written as text, never as HTML.

import { el } from "./feed.js";
import { applyLook, reducedMotion } from "./widgets-view.js";
import { makeAvatar, makeConfetti, makeCrownSvg } from "./throne-view.js";

export function createBattleView(host) {
  const frame = el("div", { className: "battleframe" }); // (as wide as the source, so the text can shrink with it)
  const root = el("div", { className: "battle", hidden: true });
  const confetti = el("div", { className: "gway__confetti" });
  confetti.setAttribute("aria-hidden", "true");
  const heads = el("div", { className: "battle__heads" });
  const bar = el("div", { className: "battle__bar" });
  const clock = el("span", { className: "battle__clock" });
  const result = el("p", { className: "battle__result", hidden: true });
  const sides = ["you", "them"].map((who) => {
    const picture = el("span", { className: "battle__pic" });
    const name = el("strong", { className: "battle__name" });
    const side = el("div", { className: `battle__side battle__side--${who}` });
    side.append(picture, name);
    const score = el("span", { className: "battle__score" });
    const fill = el("div", { className: `battle__fill battle__fill--${who}` });
    fill.append(score);
    bar.append(fill);
    return { side, picture, name, score, shown: "" };
  });
  heads.append(sides[0].side, clock, sides[1].side);
  root.append(confetti, heads, bar, result);
  frame.append(root);
  host.append(frame);

  let settings = null;
  let last = null;

  function render(state) {
    const before = last;
    last = state;
    root.hidden = !state;
    if (!state || !settings) return;
    root.dataset.state = state.state;
    root.dataset.winner = ["you", "them", "draw"][state.winner] ?? "";
    root.style.setProperty("--share", `${state.share}%`);
    clock.textContent = state.clock;
    clock.hidden = !settings.showClock || state.state !== "on";
    clock.classList.toggle("battle__clock--last", state.last);
    sides.forEach((part, i) => {
      const person = state.sides[i];
      part.name.textContent = person.name;
      part.score.textContent = person.score.toLocaleString("en-US");
      part.picture.hidden = !settings.showPictures;
      const key = person.avatar + person.name + (state.winner === i); // (made again only when it changed, or the picture would blink with every score)
      if (key === part.shown) return;
      part.shown = key;
      part.picture.replaceChildren(makeAvatar(person), ...(state.winner === i ? [makeCrownSvg()] : []));
    });
    result.hidden = state.winner < 0;
    result.textContent = state.winner === 2 ? settings.drawText : settings.winText.replaceAll("{name}", state.sides[state.winner]?.name ?? "");
    if (state.winner !== 0) confetti.replaceChildren();
    else if (before?.winner !== 0 && settings.confetti && !reducedMotion()) confetti.replaceChildren(...makeConfetti());
  }

  return {
    apply(next) {
      settings = next;
      applyLook(root, next);
      render(last);
    },
    render,
  };
}
