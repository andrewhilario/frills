// The gifts in and around the jar as solid round pieces: gravity, collisions, the jar's glass (from inside and outside), the floor and the
// overlay's side edges. One set of rules for every gift, so a full jar overflows by itself. No DOM, so it is tested directly.
// `v` is a vessel from jar-canvas.js: cx, mouthY, liqBot, wallBounds(y), bottomY(x) and art.shadowY / art.shadowRx (the floor under the jar).

const GRAVITY = 940;
const CELL = 26; // no gift is wider than this, so a gift only ever touches its neighbouring cells
const GLASS = 5;
const MAX_SPEED = 600;

export const radiusFor = (diamonds) => (diamonds >= 1000 ? 12 : diamonds >= 100 ? 10.5 : 9);

const neckHalf = (v) => { const mouth = v.wallBounds(v.mouthY + 1); return (mouth.right - mouth.left) / 2; };

/** The glass at height y. Some belly outlines start as a point under the neck; the drawn jar has no such waist, so it never pinches in there. */
export function glassAt(v, y) {
  const wall = v.wallBounds(y);
  const neck = neckHalf(v);
  return y > (v.mouthY + v.liqBot) / 2 || wall.right - wall.left >= neck * 2 ? wall : { left: v.cx - neck, right: v.cx + neck };
}

/** How many small gifts it takes to fill this jar to the brim, from the room inside it. */
export function capacityOf(v, r = radiusFor(1)) {
  let area = 0;
  for (let y = v.mouthY; y < v.liqBot; y += 4) {
    const wall = glassAt(v, y);
    area += (wall.right - wall.left) * 4;
  }
  return Math.round(area / (3.2 * r * r));
}

/** A new gift just above the mouth, on its way down. `id` also spreads the gifts evenly across the mouth. */
export function dropBody(v, r, id, extra) {
  const half = Math.max(0, neckHalf(v) - r - 1);
  const spread = ((id * 0.6180339887) % 1) * 2 - 1;
  return {
    ...extra, id, r,
    x: v.cx + spread * half,
    y: Math.max(r, v.mouthY - r - 6 - (id % 3) * r),
    vx: spread * 20, vy: 160, angle: spread * 0.6, vAngle: spread * 3,
    out: false, asleep: false, calm: 0, age: 0, ax: 0, ay: 0,
  };
}

/** How far from the jar's middle its outside reaches at height y. */
function outerHalf(v, y) {
  const wall = glassAt(v, Math.max(v.mouthY + 1, Math.min(y, v.liqBot - 4)));
  const glass = (wall.right - wall.left) / 2 + GLASS;
  return y > (v.mouthY + v.art.shadowY) / 2 ? Math.max(glass, v.art.shadowRx * 0.9) : glass;
}

function contain(b, v, rim, open, minX, maxX, minY) {
  if (!b.out) {
    if (open && b.y < v.mouthY) {
      if (Math.abs(b.x - v.cx) > rim) b.out = true; // over the rim: from here on it is outside the glass
    } else {
      if (b.y < v.mouthY + b.r * 0.2) b.y = v.mouthY + b.r * 0.2; // no overflow: the jar has a lid
      const wall = glassAt(v, b.y);
      if (b.x - b.r < wall.left) { b.x = wall.left + b.r; b.touch = b.held = true; }
      else if (b.x + b.r > wall.right) { b.x = wall.right - b.r; b.touch = b.held = true; }
    }
  }
  const floor = b.out ? v.art.shadowY : v.bottomY(b.x);
  if (b.out) {
    if (b.y > v.mouthY - b.r) {
      const half = outerHalf(v, b.y) + b.r;
      const dx = b.x - v.cx;
      if (Math.abs(dx) < half) { b.x = v.cx + (dx < 0 ? -half : half); b.touch = b.held = true; }
    }
    b.x = Math.max(minX + b.r, Math.min(maxX - b.r, b.x));
  }
  if (b.y + b.r > floor) { b.y = floor - b.r; b.touch = b.held = true; }
  if (b.y - b.r < minY) b.y = minY + b.r; // the overlay's top edge: a gift stops there instead of being cut in half; never rests on it
}

/** Keeps the space beside the jar to `limit` gifts: the highest resting ones go, so nothing is ever left hanging over a gap. */
export function trimOutside(bodies, limit) {
  let over = bodies.reduce((n, b) => n + (b.out ? 1 : 0), 0) - limit;
  if (over <= 0) return;
  const top = bodies.filter((b) => b.out && b.asleep).sort((a, b) => a.y - b.y).slice(0, over);
  const gone = new Set(top);
  for (let i = bodies.length - 1; i >= 0 && over > 0; i--) {
    if (gone.has(bodies[i])) { bodies.splice(i, 1); over -= 1; }
  }
}

/**
 * Moves every gift that is still moving on by `dt` seconds. A gift that has lain still for a moment falls asleep and stays put (wake it by
 * setting asleep = false), which is what lets a heap keep its shape. `open` lets gifts leave over the rim; minX / maxX / minY are the overlay's edges.
 */
export function stepWorld(bodies, v, { dt, open = true, minX = 0, maxX = 280, minY = -Infinity }) {
  if (!bodies.some((b) => !b.asleep)) return;
  // Steps of about 1/240 s and friction by the clock, not by the frame: a 30 fps stream and a 200 Hz screen heap the gifts the same way.
  const steps = Math.max(1, Math.round(dt * 240));
  const h = dt / steps;
  const grip = 0.97 ** (h * 240); // friction: a heap, not a puddle
  const drag = 0.985 ** (h * 240);
  const rim = neckHalf(v) + GLASS;
  const cell = (x, y) => (Math.floor(x / CELL) + 100) * 1000 + Math.floor(y / CELL) + 100;

  for (let s = 0; s < steps; s++) {
    const grid = new Map();
    for (const b of bodies) {
      if (!b.asleep) {
        b.px = b.x;
        b.py = b.y;
        b.vy += GRAVITY * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
        b.touch = false;
        b.held = false; // resting on something that is itself at rest: the floor, the glass or a sleeping gift
        b.deep = false; // still sunk into a neighbour
      }
      const key = cell(b.x, b.y);
      if (grid.has(key)) grid.get(key).push(b);
      else grid.set(key, [b]);
    }

    for (let pass = 0; pass < 4; pass++) {
      for (const a of bodies) {
        if (a.asleep) continue;
        for (let gx = -1; gx <= 1; gx++) {
          for (let gy = -1; gy <= 1; gy++) {
            for (const b of grid.get(cell(a.x + gx * CELL, a.y + gy * CELL)) ?? []) {
              if (b === a || (!b.asleep && b.id < a.id)) continue; // two moving gifts are settled once
              if (a.out !== b.out && a.y > v.mouthY && b.y > v.mouthY) continue; // the glass is between them
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const min = a.r + b.r - 1.5;
              const d2 = dx * dx + dy * dy;
              if (d2 >= min * min) continue;
              const d = Math.sqrt(d2);
              let nx = d > 0.01 ? dx / d : 0;
              let ny = d > 0.01 ? dy / d : -1;
              if (Math.abs(nx) < 0.3) { // one balanced on another rolls off, so no single-file towers
                nx = (dx || (a.id % 2 ? 1 : -1)) > 0 ? 0.3 : -0.3;
                ny = Math.sign(ny) * 0.954;
              }
              const push = min - d;
              if (pass === 3 && push > a.r * 0.4) a.deep = b.deep = true;
              const share = b.asleep ? 1 : a.y > b.y ? 0.3 : 0.7; // the one underneath gives way less
              a.x -= nx * push * share;
              a.y -= ny * push * share;
              a.touch = true;
              if (b.asleep && b.y > a.y) a.held = true;
              if (!b.asleep) {
                b.x += nx * push * (1 - share);
                b.y += ny * push * (1 - share);
                b.touch = true;
              }
            }
          }
        }
      }
      for (const b of bodies) if (!b.asleep) contain(b, v, rim, open, minX, maxX, minY);
    }

    for (const b of bodies) {
      if (b.asleep) continue;
      b.vx = (b.x - b.px) / h;
      b.vy = (b.y - b.py) / h;
      if (b.touch) { b.vx *= grip; b.vy *= drag; }
      if (b.vy < -200) b.vy = -200; // a squeezed gift must not shoot upward
      // Over the rim they pour, they are not thrown: the heap builds against the jar.
      if (b.out || b.y < v.mouthY) b.vx = Math.max(-50, Math.min(50, b.vx));
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > MAX_SPEED) { b.vx *= MAX_SPEED / speed; b.vy *= MAX_SPEED / speed; }
      b.angle += b.touch ? (b.x - b.px) / b.r : b.vAngle * h;
      // Nothing can stay heaped above the brim of an open jar: it hops off to the nearer side.
      const brim = open && !b.out && b.y < v.mouthY - b.r * 0.4;
      if (brim && b.touch && speed < 60) {
        b.vx = (Math.sign(b.x - v.cx) || (b.id % 2 ? 1 : -1)) * 50;
        b.vy = -Math.min(120, 40 + b.age * 10); // stuck up there: hop higher each time
      }
      // Asleep once it stops getting anywhere (a wedged gift can twitch for ever), or after long enough against something.
      b.age += h;
      if (Math.hypot(b.x - b.ax, b.y - b.ay) > 2.5) { b.ax = b.x; b.ay = b.y; b.calm = 0; } else b.calm += h;
      // Jammed into the mouth of a full jar with nowhere to go: it gets squeezed out of the top.
      if (open && !b.out && b.deep && b.age > 2 && b.y < v.mouthY + b.r * 2) { b.y = v.mouthY - b.r; b.vy = -120; b.asleep = false; continue; }
      if (!brim && ((b.calm > 0.35 && b.held && !b.deep) || (b.age > 12 && b.touch))) { b.asleep = true; b.vx = 0; b.vy = 0; }
    }
  }
}
