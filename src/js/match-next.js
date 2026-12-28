// After a link is copied: "Add another in the same look". Links to the next editors, each opened with this overlay's account, colors and font, so a second overlay matches without setting it
// up again. `lookFor` and `nextOverlays` are the plain part (tested without a page); `showMatches` puts the box under the copy button.

import { el } from "./feed.js";
import { overlaysFor } from "./quickstart.js";

/** What to suggest, most used first (overlays opened in December 2026). */
const ORDER = ["chat", "alerts", "likers", "jar", "counter", "goal", "gifters", "songs", "labels", "timer"];
const SEASON_PICTURES = ["halloween", "christmas"]; // the only pictures that the chat and the other overlays both have
const STORE = "frills:copied:v1";

/** The look options of one overlay in the words of another. Chat calls its edge `borderW`, has a box shape of its own, and its text is about half the size of the text on the 1080-wide overlays. */
export function lookFor(settings, from, to) {
  const { font, text, accent, pop, bg, bgAlpha, radius, shadow } = settings;
  const edge = Number(settings.borderW ?? settings.border) || 0;
  const out = { font, text, accent, pop, bg, bgAlpha, radius, shadow };
  out.size = Math.round(settings.size * (from === "chat" ? 2 : 1) * (to === "chat" ? 0.5 : 1));
  if (to === "chat") Object.assign(out, { borderW: edge, shape: Number(bgAlpha) > 0 ? "filled" : edge ? "outline" : "none" });
  else out.border = from === "chat" && settings.shape === "none" ? 0 : edge;
  if (from === "chat" && settings.shape !== "filled") out.bgAlpha = 0; // chat draws no box then, whatever its box color says
  if (SEASON_PICTURES.includes(settings.deco)) out.deco = settings.deco;
  return out;
}

/**
 * The next overlays to offer: [{ id, name, href }], at most `max`, without the one just copied and those copied before.
 * `names` is { tiktok, twitch } (cleaned, "" when there is none).
 */
export function nextOverlays({ kind, platform, names, settings, copied = [], max = 3 }) {
  const has = overlaysFor(platform);
  return ORDER.filter((id) => id !== kind && !copied.includes(id)).map((id) => has.find((o) => o.id === id)).filter(Boolean).slice(0, max).map((o) => {
    const params = new URLSearchParams();
    if (platform === "both" && o.both) { params.set("tiktok", names.tiktok); params.set("twitch", names.twitch); }
    else {
      const reads = platform === "twitch" ? "twitch" : "tiktok"; // (in "both", what reads one platform only reads TikTok)
      params.set("channel", names[reads]);
      params.set("platform", reads);
    }
    for (const [key, value] of Object.entries(lookFor(settings, kind, o.id))) if (value !== undefined) params.set(key, String(value));
    return { id: o.id, name: o.name, href: `${o.editor}?${params}` };
  });
}

/** Remembers that this kind of link was copied and returns all of them, so what someone already has is not offered again. */
function remember(kind) {
  try {
    const old = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    const all = [...new Set([...(Array.isArray(old) ? old : []), kind])];
    localStorage.setItem(STORE, JSON.stringify(all));
    return all;
  } catch { return [kind]; } // storage can be blocked
}

/** Shows the box in the link step (`field` is its `.linkfield`), or renews it. Call it each time the link was copied. */
export function showMatches(field, { kind, source, settings }) {
  const actions = field?.querySelector(".linkfield__actions");
  if (!actions) return;
  const { platform } = source;
  const names = platform === "both" ? source.cleanChannels() : { [platform]: source.cleanChannel() };
  const next = nextOverlays({ kind, platform, names, settings, copied: remember(kind) });
  field.querySelector(".linkfield__next")?.remove();
  if (!next.length) return;
  const box = el("nav", { className: "linkfield__next" },
    el("p", { className: "linkfield__next-title", textContent: "Add another in the same look" }),
    el("p", { className: "linkfield__next-body", textContent: "Your name, colors and font carry over." }),
    el("div", { className: "chips" }, ...next.map((o) => el("a", { className: "chip", href: o.href, textContent: o.name }))));
  box.setAttribute("aria-label", "Matching overlays");
  actions.after(box);
  box.scrollIntoView?.({ block: "nearest", behavior: "instant" }); // (on a phone the button may be the last thing on the screen; a smooth scroll would be cut off by the size popup opening)
}
