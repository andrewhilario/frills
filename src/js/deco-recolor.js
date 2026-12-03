// Paints a mascot picture in the streamer's palette (see deco-palette.js) in the browser, once per picture and palette, and remembers the result. Only our own pictures
// are ever repainted: a picture the streamer uploaded, or one from anywhere else, is shown as it is. If anything goes wrong the mascot is shown as drawn.

import { DECO_SLOTS, recolorPixels, targetsKey } from "./deco-palette.js";

const OURS = /^\/decor\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/i;
const finished = new Map(); // "pack|picture|palette" -> a data: address of the repainted picture
const waiting = new Map(); // the same key -> a promise, while it is being made

export const recolorKey = (src, pack, targets) => `${pack}|${src}|${targetsKey(targets)}`;
const repaintable = (src, pack, targets) => Boolean(targets) && Array.isArray(DECO_SLOTS[pack]) && DECO_SLOTS[pack].length > 0 && OURS.test(String(src ?? ""));

/** The repainted picture, if it is already made: a data: address. Otherwise null (and nothing is started). */
export function recoloredNow(src, pack, targets) {
  return repaintable(src, pack, targets) ? finished.get(recolorKey(src, pack, targets)) ?? null : null;
}

/** A promise of the picture in the palette, or of the original address when it cannot be repainted. Never rejects. */
export function recolored(src, pack, targets) {
  if (!repaintable(src, pack, targets)) return Promise.resolve(src);
  const key = recolorKey(src, pack, targets);
  if (finished.has(key)) return Promise.resolve(finished.get(key));
  if (waiting.has(key)) return waiting.get(key);
  const job = (async () => {
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      recolorPixels(pixels.data, DECO_SLOTS[pack], targets);
      ctx.putImageData(pixels, 0, 0);
      let url = canvas.toDataURL("image/webp", 1); // 1 is lossless: the eyes and outlines that were not repainted stay exactly as drawn
      if (!url.startsWith("data:image/webp")) url = canvas.toDataURL("image/png");
      finished.set(key, url);
      return url;
    } catch {
      return src;
    } finally {
      waiting.delete(key);
    }
  })();
  waiting.set(key, job);
  return job;
}

/**
 * Puts a mascot picture into an <img> (or an SVG <image>): as drawn, or in the palette. A picture that is being repainted does not flash its old colors: it
 * appears when it is ready, and a newer choice made in the meantime wins.
 */
export function setDecoSrc(node, src, pack, targets) {
  const want = recolorKey(src, pack, targets);
  node.dataset.decoWant = want;
  const set = (url) => (node.tagName?.toLowerCase() === "image" ? node.setAttribute("href", url) : (node.src = url));
  if (!repaintable(src, pack, targets)) return set(src);
  const ready = recoloredNow(src, pack, targets);
  if (ready) return set(ready);
  recolored(src, pack, targets).then((url) => { if (node.dataset.decoWant === want) set(url); });
  return undefined;
}
