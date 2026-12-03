// Jar colors. The jars are pictures, so a color is made by turning the picture's hues toward a target. Every jar starts from a different color
// (the bunny is peach, the frog green, the arcade tank blue), so each one has its own starting hue: a color like "Pink" is then the same pink on all
// of them. Pure functions, no page, so they are tested directly.

/** The main color of each jar picture, in degrees on the color wheel, measured from the pictures in public/jar-art. The potion is set by its blue glass, not its cork. */
export const JAR_BASE_HUE = {
  boba: 285,
  cat: 16,
  bunny: 30,
  heart: 24,
  star: 30,
  bear: 32,
  honey: 29,
  gacha: 32,
  ghost: 253,
  aquarium: 176,
  potion: 240,
  frog: 93,
  arcade: 201,
  piggy: 340,
};

/** The five jar colors everyone gets, the jar's own colors first. */
export const JAR_COLORWAYS = [
  ["original", "Original"],
  ["pink", "Pink"],
  ["mint", "Mint"],
  ["sky", "Sky"],
  ["lavender", "Lavender"],
];

/** Where each color sits on the color wheel (degrees). */
export const COLORWAY_HUE = { pink: 335, mint: 150, sky: 205, lavender: 270 };

const HEX = /^#([0-9a-f]{6})$/i;

/** The hue of a #rrggbb color in degrees (0 to 359), or null if it is not one, or it is a gray with no hue. */
export function hueOfHex(hex) {
  const m = HEX.exec(String(hex ?? "").trim());
  if (!m) return null;
  const r = parseInt(m[1].slice(0, 2), 16) / 255;
  const g = parseInt(m[1].slice(2, 4), 16) / 255;
  const b = parseInt(m[1].slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta < 0.02) return null;
  const h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return Math.round(((h * 60) % 360 + 360) % 360) % 360;
}

/** How far to turn a jar's picture, in degrees (-180 to 180), to bring its main color to `targetHue`. */
export function hueShift(design, targetHue) {
  const base = JAR_BASE_HUE[design] ?? 0;
  return (((Number(targetHue) - base + 540) % 360) + 360) % 360 - 180;
}

/**
 * The hue (0 to 359) a jar should be, or null to leave it as drawn. The streamer's own color counts only when they turned it on, and a gray has no hue,
 * so it leaves the jar as drawn.
 */
export function jarTargetHue(settings) {
  if (settings?.jarCustom) return hueOfHex(settings.jarTint);
  const hue = COLORWAY_HUE[settings?.jarColor];
  return Number.isFinite(hue) ? hue : null;
}

/** [r, g, b] for a hue, saturation and lightness (hue in degrees, the others 0 to 1). Used for the liquid and glow that go with a recolored jar. */
export function hslToRgb(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** The liquid and splash colors that go with a jar hue. */
export function liquidFor(hue) {
  return { accent: hslToRgb(hue, 0.78, 0.62), pop: hslToRgb((hue + 28) % 360, 0.9, 0.68) };
}
