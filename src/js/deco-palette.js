// The mascot palette (Frills Plus). A mascot is recolored by moving only its main color regions (the fur, the hair, the hat, the headphones) to the colors a streamer
// picked, keeping each pixel's own brightness. Everything else stays as drawn: the eyes, the outlines, the whites, the grays and the skin. That is different from turning
// every hue of the picture at once, which tints the eyes and faces too. Pure functions over pixels, so they are tested without a page.

/** A pixel counts as "colored" only above these: a gray, a white, or something very dark (an outline, an eye) is left alone. */
export const S_MIN = 0.16;
export const V_MIN = 0.28;

/**
 * The main color regions of each pack, as [center, width] on the color wheel in degrees: the biggest region first (the fur, the hair), then a second one
 * where the mascot has one (the headphones, the wings). Found from the pictures in public/decor by looking for the peaks of their colors.
 */
export const DECO_SLOTS = {
  frog: [[71, 35]],
  frog2: [[68, 35]],
  neko: [[22, 44]],
  hamster: [[32, 30]],
  bunny: [[253, 30], [47, 26]],
  shiba: [[32, 26], [228, 26]],
  capybara: [[29, 28]],
  dino: [[115, 27], [29, 26]],
  astro: [[234, 29], [36, 33]],
  skatecat: [[24, 41]],
  dragon: [[201, 29], [30, 35]],
  sakura: [[19, 38]],
  valentine: [[19, 37]],
  summer: [[18, 36], [221, 41]],
  autumn: [[22, 30]],
  "anime-xmas": [[21, 39]],
  "anime-halloween": [[262, 27], [30, 34]],
  halloween: [[24, 33], [282, 27]],
  christmas: [[4, 46]],
};

/** The eight ready-made palettes: the color for the main region, and for a second region where the mascot has one. */
export const DECO_PRESETS = [
  { id: "rose", name: "Rose", body: 345, accent: 200 },
  { id: "peach", name: "Peach", body: 22, accent: 190 },
  { id: "gold", name: "Gold", body: 48, accent: 250 },
  { id: "lime", name: "Lime", body: 95, accent: 290 },
  { id: "mint", name: "Mint", body: 150, accent: 330 },
  { id: "sky", name: "Sky", body: 205, accent: 30 },
  { id: "lavender", name: "Lavender", body: 270, accent: 50 },
  { id: "berry", name: "Berry", body: 315, accent: 160 },
];

/** The choices for the palette control: the mascot as drawn (free), the eight palettes, and the streamer's own two colors. A dot shows each color. */
export const DECO_COLOR_OPTIONS = [
  { id: "original", name: "Original" },
  ...DECO_PRESETS.map((p) => ({ id: p.id, name: p.name, dot: `hsl(${p.body} 72% 62%)` })),
  { id: "custom", name: "My colors" },
];

const HEX = /^#([0-9a-f]{6})$/i;

/** Hue (0 to 359) of a #rrggbb color, or null for a gray, which has none, or a bad value. */
export function hueOf(hex) {
  const m = HEX.exec(String(hex ?? "").trim());
  if (!m) return null;
  const r = parseInt(m[1].slice(0, 2), 16) / 255;
  const g = parseInt(m[1].slice(2, 4), 16) / 255;
  const b = parseInt(m[1].slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d < 0.02) return null;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round(((h * 60) % 360 + 360) % 360) % 360;
}

/**
 * The two hues a mascot should be painted with ({ body, accent }), or null to leave it as drawn. A palette name gives both; "My colors" gives the two the
 * streamer picked, and a gray (which has no hue) falls back to the other color, or to as drawn when neither has one.
 */
export function decoTargets(settings, keys = { color: "decoColor", tint: "decoTint", tint2: "decoTint2" }) {
  const choice = settings?.[keys.color];
  const preset = DECO_PRESETS.find((p) => p.id === choice);
  if (preset) return { body: preset.body, accent: preset.accent };
  if (choice !== "custom") return null;
  const body = hueOf(settings?.[keys.tint]);
  const accent = hueOf(settings?.[keys.tint2]);
  if (body === null && accent === null) return null;
  return { body: body ?? accent, accent: accent ?? body };
}

/** A short text that is the same for the same palette, to remember a finished picture by. */
export const targetsKey = (targets) => (targets ? `${targets.body}.${targets.accent}` : "");

/** Whether changing a palette setting is part of Frills Plus: any palette but "original", and any color of your own. `keys` names the settings (the outline has its own). */
export function decoColorLocked(key, value, keys = { color: "decoColor", tint: "decoTint", tint2: "decoTint2" }) {
  if (key === keys.color) return value !== "original";
  return key === keys.tint || key === keys.tint2;
}

// ── pixels ───────────────────────────────────────────────────────────────

function toHsv(r, g, b) {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = (max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  if (h < 0) h += 360;
  return [h, max ? d / max : 0, max];
}

function toRgb(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Repaints `data` (RGBA bytes, changed in place) so a mascot's main color regions become the target colors. A pixel inside a region moves toward its target and keeps
 * its own brightness and strength, with a soft edge so the shading still blends; a pixel outside every region is not touched, and neither is any pixel's transparency.
 * Returns how many pixels moved. With no regions (a pack that is not listed) or no targets, nothing changes.
 */
export function recolorPixels(data, slots, targets) {
  if (!targets || !slots?.length) return 0;
  let moved = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const [h, s, v] = toHsv(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    if (s < S_MIN || v < V_MIN) continue;
    let best = -1;
    let weight = 0;
    for (let n = 0; n < slots.length; n++) {
      const [center, width] = slots[n];
      const d = apart(h, center);
      const f = d <= width * 0.55 ? 1 : d <= width ? 1 - (d - width * 0.55) / (width * 0.45) : 0;
      if (f > weight) { weight = f; best = n; }
    }
    if (best < 0) continue;
    const target = best === 0 ? targets.body : targets.accent;
    const local = ((h - slots[best][0] + 540) % 360) - 180; // how far this pixel sits from the middle of its region, so the shading keeps its variety
    const [nr, ng, nb] = toRgb((target + local * 0.6 + 360) % 360, s, v);
    data[i] = Math.round(data[i] * (1 - weight) + nr * weight);
    data[i + 1] = Math.round(data[i + 1] * (1 - weight) + ng * weight);
    data[i + 2] = Math.round(data[i + 2] * (1 - weight) + nb * weight);
    moved++;
  }
  return moved;
}
