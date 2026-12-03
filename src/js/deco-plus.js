// The Frills Plus popup for the mascot palette, shared by every editor that offers it (chat, talking pet, stream outline).

import { openPlusModal } from "./plus-modal.js";

/** Asks the visitor to subscribe, because they tried to repaint a mascot. `eligible` and `checked` say what the account check found, so the popup can say so. */
export function askDecoPlus({ eligible = true, checked = false } = {}) {
  return openPlusModal({
    title: "Paint your mascot with Frills Plus",
    summary: "The mascot's own colors stay free forever. Subscribe to Frills Plus to repaint it in a palette, with eight ready-made ones or two colors of your own.",
    perks: [
      { lead: "Eight palettes", text: "Rose, Peach, Gold, Lime, Mint, Sky, Lavender and Berry." },
      { lead: "Your own colors", text: "Pick a body color and an accent color. Eyes, faces and outlines stay as drawn." },
    ],
    moment: "mascot_color",
    eligible,
    checked,
  });
}
