// Floating hearts: when viewers tap like on a TikTok LIVE, hearts (and their pictures) rise over the stream. The settings and how many hearts some taps make. No page, so it is
// tested without a browser.

import { chipsOf, defineWidget, range, toggle } from "./widget-settings.js";

const AMOUNTS = { few: { most: 2, screen: 24 }, normal: { most: 5, screen: 50 }, many: { most: 9, screen: 90 } };

const widget = defineWidget({
  defaults: { showPictures: true, rainbow: false, amount: "normal", rise: 80, align: "right" },
  controls: [
    { section: "show", ...toggle("showPictures", "Show the picture of who taps") },
    { section: "show", ...chipsOf("amount", "How many hearts", [["few", "A few"], ["normal", "Normal"], ["many", "Many"]]) },
    { section: "show", ...toggle("rainbow", "Hearts in many colors", "Off, they use your two heart colors from step 1.") },
    { section: "show", ...range("rise", "How high they rise", 30, 100, 5, " %", { hint: "100 is the top of the overlay." }) },
  ],
});

// Hearts have no words and no card, so of the shared look only these do something here. The rest is still understood in a link, but not shown in the editor.
const USED = {
  accent: { label: "First heart color" },
  pop: { label: "Second heart color", hint: undefined },
  size: { label: "Heart size" },
  align: { label: "Where they rise" },
};
export const HEARTS = { ...widget, controls: widget.controls.map((c) => (c.section !== "look" ? c : USED[c.key] ? { ...c, ...USED[c.key] } : { ...c, hidden: true })) };

/** How many hearts a person's taps of the last second make: one tap is one heart, and a storm of taps does not become a wall of them. */
export const heartsFor = (taps, amount) => Math.min(AMOUNTS[amount].most, Math.ceil((Math.sqrt(taps) * AMOUNTS[amount].most) / 5));

/** The most hearts on screen at once, so a very busy LIVE stays smooth. */
export const heartLimit = (amount) => AMOUNTS[amount].screen;
