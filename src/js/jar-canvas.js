// Interactive 3D-shaded Glass Jar Renderer + 2D Rigid-Body Gift Physics Engine (HTML5 Canvas, HiDPI).
// Renders 10 translucent glass/crystal vessels with 3D rim curvature, specular sheen, animated rising wave liquid,
// rising fizz bubbles, splash droplets, and real gravity/collision stacking for dropped TikTok LIVE gifts.

import { hueShift, liquidFor } from "./jar-color.js";
import { capacityOf, dropBody, glassAt, radiusFor, stepWorld, trimOutside } from "./jar-physics.js";

const W = 280;
const H = 340;
const HEAD = 200; // how far the canvas reaches above the jar with overflow on; .jar__canvas--wide in widgets.css matches it
const TAU = Math.PI * 2;
const safeUrl = (url) => (/^(\/jar-art\/[a-z0-9_-]+\.webp|https:\/\/[^"'\s<>]+|data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+)$/i.test(url || "") ? url : "");

function parseHexRgb(color) {
  const s = String(color || "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const raw = hex[1].length === 3 ? hex[1].replace(/(.)/g, "$1$1") : hex[1];
    return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)];
  }
  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

const withAlpha = (rgb, a, fallback = [120, 180, 255]) => {
  const [r, g, b] = rgb || fallback;
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`;
};

function ellipseFloor(cx, cy, rx, ry, x) {
  const dx = Math.min(1, Math.abs(x - cx) / Math.max(1, rx));
  return cy + ry * Math.sqrt(Math.max(0, 1 - dx * dx));
}

function ellipseWall(cx, cy, rx, ry, y) {
  const dy = Math.min(0.98, Math.abs(y - cy) / Math.max(1, ry));
  const half = rx * Math.sqrt(Math.max(0.02, 1 - dy * dy));
  return { cx, left: cx - half, right: cx + half };
}

export const VESSELS = {

  boba: {
    cx: 140, mouthY: 72, mouthRx: 26, mouthRy: 6, liqTop: 132, liqBot: 298,
    art: { src: "/jar-art/boba.webp", x: 58, y: 0, w: 163, h: 326, shadowY: 324, shadowRx: 52, spillY: 124, spillRx: 58 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(84, 130);
      ctx.lineTo(196, 130);
      ctx.lineTo(185, 290);
      ctx.quadraticCurveTo(184, 300, 174, 300);
      ctx.lineTo(106, 300);
      ctx.quadraticCurveTo(96, 300, 95, 290);
      ctx.closePath();
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(106, 68);
      ctx.lineTo(174, 68);
      ctx.quadraticCurveTo(196, 86, 196, 130);
      ctx.lineTo(185, 290);
      ctx.quadraticCurveTo(184, 300, 174, 300);
      ctx.lineTo(106, 300);
      ctx.quadraticCurveTo(96, 300, 95, 290);
      ctx.lineTo(84, 130);
      ctx.quadraticCurveTo(84, 86, 106, 68);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 130) return { cx: 140, left: 102, right: 178 };
      const clamped = Math.max(130, Math.min(298, y));
      const frac = (clamped - 130) / 168;
      const hw = 55 - frac * 11;
      return { cx: 140, left: 140 - hw, right: 140 + hw };
    },
    bottomY: (x) => 297 - 3 * Math.pow(Math.min(1, Math.abs(x - 140) / 48), 2),
  },

  potion: {
    cx: 140, mouthY: 108, mouthRx: 20, mouthRy: 6, liqTop: 170, liqBot: 300,
    art: { src: "/jar-art/potion.webp", x: 30, y: 0, w: 221, h: 332, shadowY: 328, shadowRx: 66 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 236, 81, 67, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(120, 106);
      ctx.lineTo(160, 106);
      ctx.lineTo(160, 172);
      ctx.bezierCurveTo(205, 188, 221, 212, 221, 236);
      ctx.bezierCurveTo(221, 276, 186, 303, 140, 303);
      ctx.bezierCurveTo(94, 303, 59, 276, 59, 236);
      ctx.bezierCurveTo(59, 212, 75, 188, 120, 172);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 170) return { cx: 140, left: 120, right: 160 };
      return ellipseWall(140, 236, 80, 66, y);
    },
    bottomY: (x) => ellipseFloor(140, 236, 80, 66, x),
  },

  piggy: {
    cx: 140, mouthY: 70, mouthRx: 30, mouthRy: 5, liqTop: 118, liqBot: 274,
    art: { src: "/jar-art/piggy.webp", x: 12, y: 32, w: 256, h: 294, shadowY: 324, shadowRx: 86, spillY: 74, spillRx: 32 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 194, 107, 80, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(110, 70);
      ctx.lineTo(170, 70);
      ctx.lineTo(170, 120);
      ctx.bezierCurveTo(222, 134, 247, 162, 247, 194);
      ctx.bezierCurveTo(247, 242, 200, 274, 140, 274);
      ctx.bezierCurveTo(80, 274, 33, 242, 33, 194);
      ctx.bezierCurveTo(33, 162, 58, 134, 110, 120);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 114) return { cx: 140, left: 112, right: 168 };
      return ellipseWall(140, 194, 106, 79, y);
    },
    bottomY: (x) => ellipseFloor(140, 194, 106, 79, x),
  },

  cat: {
    cx: 140, mouthY: 82, mouthRx: 46, mouthRy: 10, liqTop: 136, liqBot: 298,
    art: { src: "/jar-art/cat.webp", x: 25, y: 28, w: 230, h: 298, shadowY: 324, shadowRx: 78, spillY: 76, spillRx: 52 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(88, 108);
      ctx.lineTo(192, 108);
      ctx.bezierCurveTo(222, 136, 236, 174, 235, 214);
      ctx.bezierCurveTo(234, 266, 208, 300, 168, 300);
      ctx.lineTo(112, 300);
      ctx.bezierCurveTo(72, 300, 46, 266, 45, 214);
      ctx.bezierCurveTo(44, 174, 58, 136, 88, 108);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 134) return { cx: 140, left: 92, right: 188 };
      return ellipseWall(140, 206, 94, 92, y);
    },
    bottomY: (x) => 298 - 10 * Math.pow(Math.min(1, Math.abs(x - 140) / 90), 2.4),
  },

  frog: {
    cx: 140, mouthY: 88, mouthRx: 52, mouthRy: 10, liqTop: 120, liqBot: 276,
    art: { src: "/jar-art/frog.webp", x: 11, y: 38, w: 258, h: 288, shadowY: 324, shadowRx: 88 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 196, 112, 82, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(86, 88);
      ctx.lineTo(194, 88);
      ctx.bezierCurveTo(234, 118, 252, 154, 252, 196);
      ctx.bezierCurveTo(252, 244, 202, 278, 140, 278);
      ctx.bezierCurveTo(78, 278, 28, 244, 28, 196);
      ctx.bezierCurveTo(28, 154, 46, 118, 86, 88);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 114) return { cx: 140, left: 88, right: 192 };
      return ellipseWall(140, 196, 111, 81, y);
    },
    bottomY: (x) => ellipseFloor(140, 196, 111, 81, x),
  },

  arcade: {
    cx: 140, mouthY: 64, mouthRx: 44, mouthRy: 6, liqTop: 74, liqBot: 268,
    art: { src: "/jar-art/arcade.webp", x: 55, y: 4, w: 170, h: 322, shadowY: 324, shadowRx: 66, internalSpawn: true, spillY: 72, spillRx: 52 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(86, 64);
      ctx.lineTo(194, 64);
      ctx.lineTo(205, 80);
      ctx.lineTo(205, 254);
      ctx.lineTo(194, 270);
      ctx.lineTo(86, 270);
      ctx.lineTo(75, 254);
      ctx.lineTo(75, 80);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 80) { const t = Math.max(0, (y - 64) / 16); const hw = 54 + t * 11; return { cx: 140, left: 140 - hw, right: 140 + hw }; }
      if (y > 254) { const t = Math.max(0, (270 - y) / 16); const hw = 54 + t * 11; return { cx: 140, left: 140 - hw, right: 140 + hw }; }
      return { cx: 140, left: 75, right: 205 };
    },
    bottomY: (x) => {
      const dx = Math.abs(x - 140);
      return dx <= 52 ? 268 : 268 - (dx - 52) * 0.9;
    },
  },

  bunny: {
    cx: 140, mouthY: 112, mouthRx: 50, mouthRy: 8, liqTop: 158, liqBot: 292,
    art: { src: "/jar-art/bunny.webp", x: 26, y: 6, w: 228, h: 316, shadowY: 322, shadowRx: 78, spillY: 112, spillRx: 54 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 224, 93, 69, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(88, 112);
      ctx.lineTo(192, 112);
      ctx.lineTo(192, 160);
      ctx.bezierCurveTo(222, 174, 234, 198, 234, 224);
      ctx.bezierCurveTo(234, 266, 194, 294, 140, 294);
      ctx.bezierCurveTo(86, 294, 46, 266, 46, 224);
      ctx.bezierCurveTo(46, 198, 58, 174, 88, 160);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 158) return { cx: 140, left: 90, right: 190 };
      return ellipseWall(140, 224, 91, 68, y);
    },
    bottomY: (x) => ellipseFloor(140, 224, 91, 68, x),
  },

  heart: {
    cx: 140, mouthY: 65, mouthRx: 42, mouthRy: 7, liqTop: 108, liqBot: 266,
    art: { src: "/jar-art/heart.webp", x: 14, y: 56, w: 252, h: 266, shadowY: 322, shadowRx: 64, spillY: 66, spillRx: 44 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(140, 120);
      ctx.bezierCurveTo(164, 98, 228, 102, 238, 150);
      ctx.bezierCurveTo(246, 194, 198, 246, 140, 268);
      ctx.bezierCurveTo(82, 246, 34, 194, 42, 150);
      ctx.bezierCurveTo(52, 102, 116, 98, 140, 120);
      ctx.closePath();
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(96, 65);
      ctx.lineTo(184, 65);
      ctx.lineTo(184, 106);
      ctx.bezierCurveTo(216, 110, 238, 128, 238, 154);
      ctx.bezierCurveTo(238, 198, 196, 248, 140, 268);
      ctx.bezierCurveTo(84, 248, 42, 198, 42, 154);
      ctx.bezierCurveTo(42, 128, 64, 110, 96, 106);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 108) return { cx: 140, left: 98, right: 182 };
      if (y <= 156) {
        const t = (y - 108) / 48;
        const hw = 42 + 54 * Math.sin(t * Math.PI * 0.5);
        return { cx: 140, left: 140 - hw, right: 140 + hw };
      }
      const t = Math.min(1, (y - 156) / 110);
      const hw = Math.max(24, 96 - 72 * Math.pow(t, 1.25));
      return { cx: 140, left: 140 - hw, right: 140 + hw };
    },
    bottomY: (x) => {
      const dx = Math.min(1, Math.abs(x - 140) / 96);
      return 265 - 108 * Math.pow(dx, 1.85);
    },
  },

  star: {
    cx: 133, mouthY: 104, mouthRx: 36, mouthRy: 7, liqTop: 146, liqBot: 294,
    art: { src: "/jar-art/star.webp", x: 27, y: 6, w: 226, h: 316, shadowY: 322, shadowRx: 68, spillY: 104, spillRx: 38 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(92, 144);
      ctx.lineTo(174, 144);
      ctx.lineTo(220, 196);
      ctx.lineTo(198, 236);
      ctx.lineTo(202, 274);
      ctx.lineTo(184, 296);
      ctx.lineTo(82, 296);
      ctx.lineTo(64, 274);
      ctx.lineTo(68, 236);
      ctx.lineTo(46, 196);
      ctx.closePath();
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(96, 104);
      ctx.lineTo(170, 104);
      ctx.lineTo(174, 144);
      ctx.lineTo(220, 196);
      ctx.lineTo(198, 236);
      ctx.lineTo(202, 274);
      ctx.lineTo(184, 296);
      ctx.lineTo(82, 296);
      ctx.lineTo(64, 274);
      ctx.lineTo(68, 236);
      ctx.lineTo(46, 196);
      ctx.lineTo(92, 144);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 146) return { cx: 133, left: 97, right: 169 };
      if (y <= 198) {
        const t = (y - 146) / 52;
        const hw = 40 + t * 44;
        return { cx: 133, left: 133 - hw, right: 133 + hw };
      }
      if (y <= 236) {
        const t = (y - 198) / 38;
        const hw = 84 - t * 21;
        return { cx: 133, left: 133 - hw, right: 133 + hw };
      }
      if (y <= 272) {
        const t = (y - 236) / 36;
        const hw = 63 + t * 4;
        return { cx: 133, left: 133 - hw, right: 133 + hw };
      }
      const t = Math.min(1, (y - 272) / 22);
      const hw = 67 - t * 17;
      return { cx: 133, left: 133 - hw, right: 133 + hw };
    },
    bottomY: (x) => 293 - 6 * Math.pow(Math.min(1, Math.abs(x - 133) / 56), 2),
  },

  bear: {
    cx: 140, mouthY: 77, mouthRx: 42, mouthRy: 7, liqTop: 124, liqBot: 284,
    art: { src: "/jar-art/bear.webp", x: 14, y: 44, w: 252, h: 278, shadowY: 322, shadowRx: 86, spillY: 77, spillRx: 44 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 204, 104, 80, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(96, 77);
      ctx.lineTo(184, 77);
      ctx.lineTo(184, 126);
      ctx.bezierCurveTo(224, 140, 244, 170, 244, 204);
      ctx.bezierCurveTo(244, 250, 198, 284, 140, 284);
      ctx.bezierCurveTo(82, 284, 36, 250, 36, 204);
      ctx.bezierCurveTo(36, 170, 56, 140, 96, 126);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 124) return { cx: 140, left: 98, right: 182 };
      return ellipseWall(140, 204, 102, 79, y);
    },
    bottomY: (x) => ellipseFloor(140, 204, 102, 79, x),
  },

  honey: {
    cx: 135, mouthY: 113, mouthRx: 40, mouthRy: 7, liqTop: 156, liqBot: 298,
    art: { src: "/jar-art/honey.webp", x: 32, y: 6, w: 215, h: 316, shadowY: 322, shadowRx: 66, spillY: 113, spillRx: 40 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(135, 227, 86, 71, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(95, 113);
      ctx.lineTo(175, 113);
      ctx.lineTo(175, 158);
      ctx.bezierCurveTo(208, 172, 221, 198, 221, 227);
      ctx.bezierCurveTo(221, 268, 184, 298, 135, 298);
      ctx.bezierCurveTo(86, 298, 49, 268, 49, 227);
      ctx.bezierCurveTo(49, 198, 62, 172, 95, 158);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 156) return { cx: 135, left: 96, right: 174 };
      return ellipseWall(135, 227, 84, 70, y);
    },
    bottomY: (x) => ellipseFloor(135, 227, 84, 70, x),
  },

  gacha: {
    cx: 140, mouthY: 20, mouthRx: 41, mouthRy: 6, liqTop: 50, liqBot: 224,
    art: { src: "/jar-art/gacha.webp", x: 18, y: 6, w: 245, h: 316, shadowY: 322, shadowRx: 80, spillY: 20, spillRx: 42 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 138, 108, 88, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(98, 20);
      ctx.lineTo(182, 20);
      ctx.lineTo(182, 54);
      ctx.bezierCurveTo(226, 68, 248, 102, 248, 138);
      ctx.bezierCurveTo(248, 188, 200, 226, 140, 226);
      ctx.bezierCurveTo(80, 226, 32, 188, 32, 138);
      ctx.bezierCurveTo(32, 102, 54, 68, 98, 54);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 50) return { cx: 140, left: 99, right: 181 };
      return ellipseWall(140, 138, 106, 86, y);
    },
    bottomY: (x) => ellipseFloor(140, 138, 106, 86, x),
  },

  ghost: {
    cx: 140, mouthY: 75, mouthRx: 46, mouthRy: 7, liqTop: 100, liqBot: 298,
    art: { src: "/jar-art/ghost.webp", x: 14, y: 66, w: 252, h: 256, shadowY: 322, shadowRx: 90, spillY: 75, spillRx: 46 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(86, 100);
      ctx.lineTo(194, 100);
      ctx.bezierCurveTo(222, 118, 238, 152, 238, 194);
      ctx.lineTo(240, 286);
      ctx.quadraticCurveTo(220, 306, 198, 294);
      ctx.quadraticCurveTo(170, 282, 140, 298);
      ctx.quadraticCurveTo(110, 282, 82, 294);
      ctx.quadraticCurveTo(60, 306, 40, 286);
      ctx.lineTo(42, 194);
      ctx.bezierCurveTo(42, 152, 58, 118, 86, 100);
      ctx.closePath();
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(92, 75);
      ctx.lineTo(188, 75);
      ctx.lineTo(194, 100);
      ctx.bezierCurveTo(222, 118, 238, 152, 238, 194);
      ctx.lineTo(240, 286);
      ctx.quadraticCurveTo(220, 306, 198, 294);
      ctx.quadraticCurveTo(170, 282, 140, 298);
      ctx.quadraticCurveTo(110, 282, 82, 294);
      ctx.quadraticCurveTo(60, 306, 40, 286);
      ctx.lineTo(42, 194);
      ctx.bezierCurveTo(42, 152, 58, 118, 86, 100);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 100) return { cx: 140, left: 94, right: 186 };
      if (y <= 170) {
        const t = (y - 100) / 70;
        const hw = 64 + 32 * Math.sin(t * Math.PI * 0.5);
        return { cx: 140, left: 140 - hw, right: 140 + hw };
      }
      return { cx: 140, left: 44, right: 236 };
    },
    bottomY: (x) => 294 - 5 * Math.cos((x - 140) * 0.085),
  },

  aquarium: {
    cx: 140, mouthY: 67, mouthRx: 48, mouthRy: 7, liqTop: 88, liqBot: 254,
    art: { src: "/jar-art/aquarium.webp", x: 14, y: 55, w: 252, h: 267, shadowY: 322, shadowRx: 86, spillY: 67, spillRx: 48 },
    chamberPath(ctx) {
      ctx.beginPath();
      ctx.ellipse(140, 171, 109, 83, 0, 0, TAU);
    },
    dropPath(ctx) {
      ctx.beginPath();
      ctx.moveTo(90, 67);
      ctx.lineTo(190, 67);
      ctx.lineTo(190, 92);
      ctx.bezierCurveTo(230, 108, 249, 138, 249, 171);
      ctx.bezierCurveTo(249, 218, 200, 254, 140, 254);
      ctx.bezierCurveTo(80, 254, 31, 218, 31, 171);
      ctx.bezierCurveTo(31, 138, 50, 108, 90, 92);
      ctx.closePath();
    },
    wallBounds(y) {
      if (y < 88) return { cx: 140, left: 92, right: 188 };
      return ellipseWall(140, 171, 107, 82, y);
    },
    bottomY: (x) => ellipseFloor(140, 171, 107, 82, x),
  },
};

function drawSparkles(ctx, cx, cy, spread, time) {
  ctx.save();
  for (let i = 0; i < 4; i++) {
    const a = time * 0.7 + i * 1.65;
    const sx = cx + Math.cos(a) * spread * 0.62;
    const sy = cy + Math.sin(a * 0.8 + i) * spread * 0.45;
    const sc = 4 + 3 * Math.sin(time * 3.2 + i * 2);
    if (sc <= 1) continue;
    ctx.fillStyle = "rgba(255, 245, 195, 0.85)";
    ctx.beginPath();
    ctx.moveTo(sx, sy - sc);
    ctx.quadraticCurveTo(sx, sy, sx + sc, sy);
    ctx.quadraticCurveTo(sx, sy, sx, sy + sc);
    ctx.quadraticCurveTo(sx, sy, sx - sc, sy);
    ctx.quadraticCurveTo(sx, sy, sx, sy - sc);
    ctx.fill();
  }
  ctx.restore();
}

/** Creates an interactive animated 3D Glass Gift Jar canvas controller inside `container`. */
export function createJarCanvas(container, { reducedMotion = () => false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "jar__canvas";
  canvas.setAttribute("aria-hidden", "true");
  container.append(canvas);
  const ctx = canvas.getContext("2d");

  const imgCache = new Map();
  let design = "boba";
  let showLiquid = true;
  let showDrops = true;
  let targetPercent = 0;
  let smoothPercent = 0;
  let isFull = false;
  let palette = { accent: [255, 204, 0], pop: [255, 68, 136], bg: [255, 255, 255], text: [34, 34, 34] };

  const bodies = []; // every gift on screen, in the jar or spilled around it (see jar-physics.js)
  const spawnQueue = []; // staggered multi-gift & fill-proportional token shower queue
  const spawnedItemUids = new Set(); // ensures logical gift items aren't re-spawned on later syncs
  const splashes = []; // liquid splash droplets when gifts hit the wave surface
  const overflowDrops = []; // spilling tokens cascading over brim when full
  const overflowDrips = []; // glowing liquid beads overflowing the rim
  const sprites = new Map(); // each gift picture drawn once, then stamped wherever its gifts are
  let spill = false;
  let pad = 0; // how far the canvas reaches past each side of the jar, in its own units
  let head = 0; // how far the canvas reaches above the jar, in its own units
  let minX = 0;
  let maxX = W;
  let minY = 0;
  const spilling = () => spill && showDrops;
  const vessel = () => VESSELS[design] || VESSELS.boba;
  const wake = () => { for (const b of bodies) { b.asleep = false; b.calm = 0; b.age = 0; } };
  const bubbles = Array.from({ length: 14 }, (_, i) => ({
    offset: (i / 14),
    speed: 0.16 + (i % 5) * 0.045,
    r: 1.8 + (i % 3) * 1.1,
    phase: i * 1.9,
  }));

  let raf = 0;
  let lastT = 0;
  let simTime = 0;
  let spillAccum = 0;
  let spillSide = 1;
  let spawnCounter = 0;
  let dpr = 1;
  let hasSyncedOnce = false;
  let tintHue = null; // the hue the jar is turned to, or null to leave it as drawn
  const recolored = new Map(); // "picture|degrees" -> a canvas of the picture turned by that much, made once

  /** The jar picture to draw: as drawn, or turned toward the chosen hue. A browser that cannot filter a canvas shows the jar as drawn. */
  function artImage(entry) {
    if (tintHue === null) return entry.img;
    const shift = Math.round(hueShift(design, tintHue));
    if (shift === 0) return entry.img;
    const key = `${entry.img.src}|${shift}`;
    let made = recolored.get(key);
    if (!made) {
      made = entry.img;
      try {
        const c = document.createElement("canvas");
        c.width = entry.img.naturalWidth || 1;
        c.height = entry.img.naturalHeight || 1;
        const cx = c.getContext("2d");
        if (cx && "filter" in cx) {
          cx.filter = `hue-rotate(${shift}deg)`;
          cx.drawImage(entry.img, 0, 0);
          made = c;
        }
      } catch { /* the jar stays as drawn */ }
      recolored.set(key, made);
    }
    return made;
  }

  function syncBodiesCount() {
    const v = vessel();
    let spilled = 0;
    let escaped = 0;
    for (const b of bodies) {
      if (b.out) { spilled += 1; continue; }
      const wall = glassAt(v, b.y);
      if (b.y >= v.mouthY && (b.x - b.r < wall.left - 1.5 || b.x + b.r > wall.right + 1.5)) escaped += 1;
    }
    canvas.dataset.bodies = String(bodies.length - spilled + spawnQueue.length);
    canvas.dataset.spilled = String(spilled);
    canvas.dataset.escaped = String(escaped);
  }

  function resize() {
    const cssScale = container.clientWidth > 0 ? container.clientWidth / W : 1;
    dpr = Math.min(3, Math.max(2, cssScale * (globalThis.devicePixelRatio || 1)));
    pad = spilling() ? W : 0;
    head = spilling() ? HEAD : 0;
    canvas.classList.toggle("jar__canvas--wide", pad > 0);
    const pxW = Math.round((W + 2 * pad) * dpr);
    const pxH = Math.round((H + head) * dpr);
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
      sprites.clear();
    }
  }
  resize();
  syncBodiesCount();

  function getImg(src) {
    const clean = safeUrl(src);
    if (!clean) return null;
    let entry = imgCache.get(clean);
    if (!entry) {
      const img = new Image();
      if (clean.startsWith("https://")) img.referrerPolicy = "no-referrer";
      entry = { img, ready: false, failed: false };
      img.addEventListener("load", () => { entry.ready = true; renderFrame(); });
      img.addEventListener("error", () => { entry.failed = true; });
      img.src = clean;
      imgCache.set(clean, entry);
    }
    return entry;
  }

  /** How far the overlay really shows on each side, so nothing lands where nobody can see it. */
  function measure() {
    const box = container.getBoundingClientRect();
    const host = container.parentElement?.getBoundingClientRect();
    const scale = box.width ? W / box.width : 0;
    minX = host && scale ? Math.max(-pad, (host.left - box.left) * scale) : 0;
    maxX = host && scale ? Math.min(W + pad, (host.right - box.left) * scale) : W;
    minY = host && scale ? Math.max(-head, (host.top - box.top) * scale) : 0;
  }

  /** How many gifts the floor beside the jar takes before the highest of them go. */
  function outsideLimit() {
    const v = vessel();
    const foot = v.art.shadowRx * 0.9;
    const room = Math.max(0, v.cx - foot - minX) + Math.max(0, maxX - v.cx - foot);
    return Math.min(170, Math.round((room * (v.art.shadowY - v.mouthY) * 0.5) / 260));
  }

  /** One more gift falls toward the jar. A packed jar sends it over the rim (overflow on) or gives up its oldest gift (off). */
  function add(item, subIndex) {
    const v = vessel();
    const r = radiusFor(Math.max(1, Number(item.diamonds) || Number(item.amount) || 1));
    if (!spilling()) {
      // A lid cannot be squeezed past: stop a little under the brim, with a bigger gift counting for more.
      const size = (radius) => (radius / radiusFor(1)) ** 2;
      let used = bodies.reduce((n, b) => n + size(b.r), size(r));
      const had = bodies.length;
      while (bodies.length && used > capacityOf(v) * 0.9) used -= size(bodies.shift().r);
      if (bodies.length < had) wake();
    }
    spawnCounter += 1;
    bodies.push(dropBody(v, r, spawnCounter, { uid: `${item.uid}:${subIndex}`, parentUid: item.uid, picture: item.picture || "", splashed: false }));
  }

  /** A saved jar coming back, or reduced motion: the same physics, run unseen until everything has landed. */
  function settleNow() {
    for (let i = 0; i < 1500 && (spawnQueue.length || bodies.some((b) => !b.asleep)); i++) {
      if (spawnQueue.length && i % 2 === 0) {
        const next = spawnQueue.shift();
        add(next.item, next.subIndex);
      }
      stepWorld(bodies, vessel(), { dt: 1 / 60, open: spilling(), minX, maxX, minY });
      trimOutside(bodies, outsideLimit());
    }
  }

  function sprite(b) {
    const size = b.r * 2 + 12; // room for the drop shadow
    const key = `${b.picture}|${b.r}|${getImg(b.picture)?.ready ? 1 : 0}`;
    let made = sprites.get(key);
    if (!made) {
      made = document.createElement("canvas");
      made.width = made.height = Math.ceil(size * dpr);
      const c = made.getContext("2d");
      c.setTransform(made.width / size, 0, 0, made.width / size, 0, 0);
      drawToken(c, { picture: b.picture, r: b.r, x: size / 2, y: size / 2, angle: 0 }, palette, getImg);
      sprites.set(key, made);
    }
    return made;
  }

  function drawBody(b) {
    const size = b.r * 2 + 12;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);
    ctx.drawImage(sprite(b), -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  function spawnOverflow(item, count = 4) {
    if (reducedMotion()) return;
    const v = VESSELS[design] || VESSELS.boba;
    const spillY = v.art?.spillY ?? (v.mouthY + 2);
    const spillRx = v.art?.spillRx ?? v.mouthRx;
    const fallbackPic = bodies.length ? bodies[bodies.length - 1]?.picture : "";
    const pic = item?.picture || fallbackPic || "";

    if (showDrops && !spilling()) { // with overflow on, real gifts spill and stay; no made-up ones
      for (let i = 0; i < count; i++) {
        if (overflowDrops.length >= 20) overflowDrops.shift();
        spillSide *= -1;
        const offsetRatio = 0.55 + Math.random() * 0.25;
        overflowDrops.push({
          picture: pic,
          r: 10.5 + Math.random() * 3.5,
          x: v.cx + spillSide * spillRx * offsetRatio,
          y: spillY - Math.random() * 6,
          vx: spillSide * (22 + Math.random() * 26),
          vy: -(78 + Math.random() * 72),
          angle: (Math.random() - 0.5) * 0.8,
          vAngle: spillSide * (2.4 + Math.random() * 2.4),
        });
      }
    }

    if (showLiquid) {
      const drips = Math.min(5, Math.max(1, Math.ceil(count * 0.7)));
      for (let i = 0; i < drips; i++) {
        if (overflowDrips.length >= 28) overflowDrips.shift();
        const side = i % 2 === 0 ? 1 : -1;
        overflowDrips.push({
          x: v.cx + side * (spillRx * (0.58 + Math.random() * 0.24)),
          y: spillY,
          vx: side * (18 + Math.random() * 24),
          vy: -(32 + Math.random() * 44),
          r: 3.2 + Math.random() * 2.4,
          life: 1,
        });
      }
    }
  }

  function stepPhysics(dt) {
    const v = vessel();
    const liquidY = v.liqBot - (Math.max(0, Math.min(100, smoothPercent)) / 100) * (v.liqBot - v.liqTop);

    while (spawnQueue.length && spawnQueue[0].readyAt <= simTime) {
      const next = spawnQueue.shift();
      add(next.item, next.subIndex);
    }
    if (isFull) {
      spillAccum += dt;
      if (spillAccum >= 0.34) {
        spillAccum = 0;
        const pick = bodies.length ? bodies[Math.floor(Math.random() * bodies.length)] : null;
        spawnOverflow(pick, 1);
      }
    } else {
      spillAccum = 0;
    }

    stepWorld(bodies, v, { dt, open: spilling(), minX, maxX, minY });
    trimOutside(bodies, outsideLimit());

    for (const b of bodies) {
      if (b.splashed || b.out || !showLiquid || smoothPercent <= 2 || b.y + b.r * 0.5 < liquidY || b.vy <= 70) continue;
      b.splashed = true;
      for (let k = 0; k < 3; k++) {
        splashes.push({ x: b.x + (Math.random() - 0.5) * 14, y: liquidY, vx: (Math.random() - 0.5) * 110, vy: -60 - Math.random() * 85, life: 1 });
      }
    }

    // Update liquid splash droplets
    for (let i = splashes.length - 1; i >= 0; i--) {
      const sp = splashes[i];
      sp.vy += 420 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.life -= dt * 2.1;
      if (sp.life <= 0) splashes.splice(i, 1);
    }

    // Update overflowing gift drops spilling over the outer rim
    for (let i = overflowDrops.length - 1; i >= 0; i--) {
      const od = overflowDrops[i];
      od.vy += 420 * dt;
      od.x += od.vx * dt;
      od.y += od.vy * dt;
      od.angle += od.vAngle * dt;
      if (od.y > H - 14 || od.x < -20 || od.x > W + 20) overflowDrops.splice(i, 1);
    }

    // Update overflowing rim droplets
    for (let i = overflowDrips.length - 1; i >= 0; i--) {
      const d = overflowDrips[i];
      d.vy += 260 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.life -= dt * 0.95;
      if (d.life <= 0 || d.y > H - 16) overflowDrips.splice(i, 1);
    }
  }

  function drawOverflow(context) {
    for (const d of overflowDrips) {
      const yFade = Math.max(0, Math.min(1, d.life)) * (d.y > 260 ? Math.max(0, 1 - (d.y - 260) / 60) : 1);
      const xFade = Math.min(1, Math.max(0, (d.x - d.r - 4) / 14), Math.max(0, (W - d.r - 4 - d.x) / 14));
      const fade = yFade * xFade;
      if (fade <= 0.02) continue;
      context.save();
      context.fillStyle = withAlpha(palette.pop, 0.72 * fade);
      context.beginPath();
      context.arc(d.x, d.y, d.r, 0, TAU);
      context.fill();
      context.fillStyle = `rgba(255, 255, 255, ${(0.55 * fade).toFixed(2)})`;
      context.beginPath();
      context.arc(d.x - d.r * 0.28, d.y - d.r * 0.28, d.r * 0.34, 0, TAU);
      context.fill();
      context.restore();
    }
    for (const od of overflowDrops) {
      const yFade = od.y > 245 ? Math.max(0, 1 - (od.y - 245) / 76) : 1;
      const xFade = Math.min(1, Math.max(0, (od.x - od.r - 4) / 16), Math.max(0, (W - od.r - 4 - od.x) / 16));
      const fade = yFade * xFade;
      if (fade <= 0.02) continue;
      context.save();
      context.globalAlpha = fade * 0.94;
      drawToken(context, od, palette, getImg);
      context.restore();
    }
  }

  function renderFrame() {
    syncBodiesCount();
    if (!ctx) return;
    const v = VESSELS[design] || VESSELS.boba;
    const artEntry = v.art ? getImg(v.art.src) : null;
    const artReady = Boolean(artEntry?.ready && !artEntry?.failed);
    ctx.setTransform(dpr, 0, 0, dpr, pad * dpr, head * dpr);
    ctx.clearRect(-pad, -head, W + 2 * pad, H + head);

    // Layer 0: Ambient contact shadow under jar base
    const shadowY = artReady ? v.art.shadowY : 312;
    const shadowRx = artReady ? v.art.shadowRx : 88;
    ctx.save();
    const sh = ctx.createRadialGradient(v.cx, shadowY, 8, v.cx, shadowY, shadowRx);
    sh.addColorStop(0, "rgba(0, 0, 0, 0.34)");
    sh.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = sh;
    ctx.beginPath();
    ctx.ellipse(v.cx, shadowY, shadowRx, 12, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Layer 1: Cylindrical Glass Cavity Shading (edge darkness -> translucent center -> edge glow)
    ctx.save();
    v.chamberPath(ctx);
    ctx.clip();

    const glassGrad = ctx.createLinearGradient(v.cx - 95, 0, v.cx + 95, 0);
    glassGrad.addColorStop(0, withAlpha(palette.accent, 0.14));
    glassGrad.addColorStop(0.22, withAlpha(palette.bg, 0.08));
    glassGrad.addColorStop(0.5, withAlpha(palette.bg, 0.04));
    glassGrad.addColorStop(0.78, withAlpha(palette.bg, 0.08));
    glassGrad.addColorStop(1, withAlpha(palette.pop, 0.14));
    ctx.fillStyle = glassGrad;
    ctx.fillRect(0, 0, W, H);

    // Layer 2: Rising Glow Wave Liquid + 3D Surface Meniscus + Fizzy Bubbles
    const liquidY = v.liqBot - (Math.max(0, Math.min(100, smoothPercent)) / 100) * (v.liqBot - v.liqTop);
    if (showLiquid && smoothPercent > 0.5) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let px = 0; px <= W; px += 8) {
        const wave = Math.sin(px * 0.045 + simTime * 2.6) * 3.5 + Math.cos(px * 0.025 - simTime * 1.8) * 2.2;
        ctx.lineTo(px, liquidY + (smoothPercent >= 99 ? 0.3 * wave : wave));
      }
      ctx.lineTo(W, H);
      ctx.closePath();

      const liqGrad = ctx.createLinearGradient(0, liquidY, 0, v.liqBot);
      liqGrad.addColorStop(0, withAlpha(palette.pop, 0.24));
      liqGrad.addColorStop(0.35, withAlpha(palette.accent, 0.32));
      liqGrad.addColorStop(1, withAlpha(palette.accent, 0.44));
      ctx.fillStyle = liqGrad;
      ctx.fill();

      // Bright luminous top meniscus rim
      ctx.strokeStyle = "rgba(255,255,255,0.72)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let px = 0; px <= W; px += 8) {
        const wave = Math.sin(px * 0.045 + simTime * 2.6) * 3.5 + Math.cos(px * 0.025 - simTime * 1.8) * 2.2;
        const wy = liquidY + (smoothPercent >= 99 ? 0.3 * wave : wave);
        if (px === 0) ctx.moveTo(px, wy);
        else ctx.lineTo(px, wy);
      }
      ctx.stroke();

      // Rising fizz bubbles inside liquid volume
      const depth = Math.max(0, v.liqBot - liquidY);
      if (depth > 16) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
        for (const bb of bubbles) {
          const cycle = (bb.offset + simTime * bb.speed) % 1;
          const by = v.liqBot - cycle * (depth - 8);
          const span = v.wallBounds(by);
          const bx = span.cx + Math.sin(bb.phase + simTime * 1.9) * Math.max(6, (span.right - span.left) * 0.36);
          ctx.beginPath();
          ctx.arc(bx, by, bb.r, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Splashes inside chamber
    for (const sp of splashes) {
      ctx.save();
      ctx.fillStyle = withAlpha(palette.pop, Math.max(0, sp.life * 0.85));
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 2.8 * sp.life, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore(); // end liquid glass clip

    // Layer 3a: Gifts strictly inside vessel / behind PNG glass & front rim
    const inGlass = (b) => !b.out && b.y >= v.mouthY;
    if (showDrops && bodies.length) {
      ctx.save();
      (v.dropPath || v.chamberPath)(ctx);
      ctx.clip();
      for (const b of bodies) if (inGlass(b)) drawBody(b);
      ctx.restore();
    }

    // Layer 4: Crisp processed crystal vessel WebP composited over liquid & stacked gifts (or minimal glass stroke while decoding)
    if (artReady) {
      ctx.drawImage(artImage(artEntry), v.art.x, v.art.y, v.art.w, v.art.h);
      if (isFull) drawSparkles(ctx, v.cx, (v.liqTop + v.liqBot) * 0.5, 68, simTime * 1.3);
    } else {
      ctx.save();
      ctx.strokeStyle = withAlpha(palette.accent, 0.72);
      ctx.lineWidth = 2.6;
      v.chamberPath(ctx);
      ctx.stroke();
      ctx.restore();
    }
    // Gifts above the mouth or spilled around the jar are in front of it.
    if (showDrops) for (const b of bodies) if (!inGlass(b)) drawBody(b);
    drawOverflow(ctx);
  }

  function loop(now) {
    const dt = lastT ? Math.min(0.033, (now - lastT) / 1000) : 0.016;
    lastT = now;
    if (!reducedMotion()) {
      simTime += dt;
      smoothPercent += (targetPercent - smoothPercent) * Math.min(1, dt * 6.5);
      stepPhysics(dt);
    } else {
      smoothPercent = targetPercent;
    }
    renderFrame();
    raf = requestAnimationFrame(loop);
  }

  function ensureRunning() {
    if (!raf && typeof requestAnimationFrame === "function") raf = requestAnimationFrame(loop);
  }

  function stop() {
    if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    raf = 0;
  }

  return {
    setConfig({ design: d, showLiquid: liq, showDrops: drops, spill: over, vars, tintHue: tint = null }) {
      const nextDesign = Object.hasOwn(VESSELS, d) ? d : "boba";
      const changed = nextDesign !== design;
      design = nextDesign;
      showLiquid = Boolean(liq);
      showDrops = Boolean(drops);
      spill = Boolean(over);
      resize();
      measure();
      sprites.clear();
      if (!spilling()) for (let i = bodies.length - 1; i >= 0; i--) if (bodies[i].out) bodies.splice(i, 1);
      if (VESSELS[design]?.art) getImg(VESSELS[design].art.src);
      if (vars) {
        palette = {
          accent: parseHexRgb(vars.accent) || palette.accent,
          pop: parseHexRgb(vars.pop) || palette.pop,
          bg: parseHexRgb(vars.bg) || palette.bg,
          text: parseHexRgb(vars.text) || palette.text,
        };
      }
      tintHue = Number.isFinite(tint) ? ((tint % 360) + 360) % 360 : null;
      if (tintHue !== null) {
        const colors = liquidFor(tintHue); // the liquid, glow and splashes follow the jar's color
        palette = { ...palette, accent: colors.accent, pop: colors.pop };
      }
      if (changed) wake(); // the gifts fit themselves to the new jar
      ensureRunning();
    },
    sync({ percent, full, items, droppedUid = "" }) {
      const wasFull = isFull;
      targetPercent = Math.max(0, Math.min(100, Number(percent) || 0));
      isFull = Boolean(full);
      measure();
      const keep = new Set(items.map((it) => it.uid));
      // With overflow on, a gift stays where it is when it drops off the end of the list; only emptying the jar removes it.
      if (!spilling() || !items.length) {
        const had = bodies.length;
        for (let i = bodies.length - 1; i >= 0; i--) {
          if (!keep.has(bodies[i].parentUid)) bodies.splice(i, 1);
        }
        for (let i = spawnQueue.length - 1; i >= 0; i--) {
          if (!keep.has(spawnQueue[i].item.uid)) spawnQueue.splice(i, 1);
        }
        if (bodies.length < had) wake();
      }
      for (const uid of [...spawnedItemUids]) {
        if (!keep.has(uid)) spawnedItemUids.delete(uid);
      }
      const initialLoad = !hasSyncedOnce && !droppedUid;
      hasSyncedOnce = true;
      const instant = initialLoad || reducedMotion();
      const room = capacityOf(vessel()); // the jar is packed to the brim at 100%
      const wanted = targetPercent <= 0 ? 0 : Math.max(1, Math.round((targetPercent / 100) * room));
      let added = false;
      let droppedItem = null;
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (droppedUid && it.uid === droppedUid) droppedItem = it;
        if (spawnedItemUids.has(it.uid)) continue;
        spawnedItemUids.add(it.uid);
        added = true;

        const most = spilling() ? Math.max(60, room) : room; // gifts one event may drop
        const byCount = Math.min(spilling() ? 60 : 24, Math.max(1, Math.round(Number(it.count) || 1)));
        const inJar = bodies.filter((b) => !b.out).length + spawnQueue.length;
        const needed = idx === items.length - 1 ? Math.max(0, wanted - inJar) : 0;
        const spawnCount = Math.max(1, Math.min(most, Math.max(byCount, needed)));
        const interval = spawnCount > 14 ? 0.032 : 0.052;
        const start = spawnQueue.length ? Math.max(simTime, spawnQueue[spawnQueue.length - 1].readyAt + interval) : simTime;
        for (let k = 0; k < spawnCount; k++) spawnQueue.push({ item: it, subIndex: k, readyAt: start + k * interval });
      }
      const most = room + (spilling() ? outsideLimit() : 0); // never queue more than can be shown
      if (spawnQueue.length > most) spawnQueue.splice(0, spawnQueue.length - most);
      if (added && instant) {
        smoothPercent = targetPercent;
        settleNow();
      } else if (spawnQueue.length && spawnQueue[0].readyAt <= simTime) {
        const next = spawnQueue.shift(); // the first one falls at once
        add(next.item, next.subIndex);
      }
      if (!wasFull && isFull) {
        spawnOverflow(droppedItem || items[items.length - 1], 7);
      } else if (isFull && droppedUid) {
        spawnOverflow(droppedItem || items[items.length - 1], 3);
      }
      syncBodiesCount();
      ensureRunning();
    },
    clear() {
      bodies.length = 0;
      spawnQueue.length = 0;
      spawnedItemUids.clear();
      splashes.length = 0;
      overflowDrops.length = 0;
      overflowDrips.length = 0;
      spillAccum = 0;
      targetPercent = 0;
      smoothPercent = 0;
      isFull = false;
      hasSyncedOnce = false;
      renderFrame();
    },
    destroy: stop,
  };
}

function drawToken(ctx, b, palette, getImg) {
  if ((b.alpha ?? 1) <= 0.02) return;
  ctx.save();
  ctx.globalAlpha *= b.alpha ?? 1;
  ctx.translate(b.x, b.y);
  ctx.rotate(b.angle);

  // Soft 3D spherical rim & contact drop shadow
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;

  const coinGrad = ctx.createRadialGradient(-b.r * 0.3, -b.r * 0.35, 2, 0, 0, b.r);
  coinGrad.addColorStop(0, "rgba(255, 255, 255, 0.38)");
  coinGrad.addColorStop(1, withAlpha(palette.accent, 0.25));
  ctx.fillStyle = coinGrad;
  ctx.beginPath();
  ctx.arc(0, 0, b.r, 0, TAU);
  ctx.fill();
  ctx.shadowColor = "transparent";

  const entry = getImg(b.picture);
  if (entry?.ready && !entry.failed) {
    ctx.drawImage(entry.img, -b.r * 1.1, -b.r * 1.1, b.r * 2.2, b.r * 2.2); // a touch wider than the piece, so a pile reads as packed
  } else {
    // Faceted glowing 3D gem fallback while image loads or lacks picture
    ctx.fillStyle = withAlpha(palette.pop, 0.92);
    ctx.beginPath();
    ctx.moveTo(0, -b.r * 0.72);
    ctx.lineTo(b.r * 0.68, 0);
    ctx.lineTo(0, b.r * 0.72);
    ctx.lineTo(-b.r * 0.68, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
    ctx.beginPath();
    ctx.moveTo(0, -b.r * 0.72);
    ctx.lineTo(b.r * 0.68, 0);
    ctx.lineTo(0, -b.r * 0.08);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle specular rim glint on top-left of gift token
  ctx.strokeStyle = "rgba(255, 255, 255, 0.58)";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(0, 0, b.r - 0.8, Math.PI * 1.05, Math.PI * 1.55);
  ctx.stroke();

  ctx.restore();
}
