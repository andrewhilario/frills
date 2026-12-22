// The jar's gifts as solid pieces (jar-physics.js), poured into every jar design: it fills to the brim by its own size, the rest overflows,
// nothing sinks into another gift or through the glass or floor, and everything comes to rest.

import test from "node:test";
import assert from "node:assert/strict";
import { VESSELS } from "../src/js/jar-canvas.js";
import { capacityOf, dropBody, glassAt, radiusFor, stepWorld, trimOutside } from "../src/js/jar-physics.js";

const EDGES = { minX: -180, maxX: 460 };

// Every gift outside the jar has the floor, the jar or another gift under it.
function floating(bodies, v) {
  return bodies.filter((a) => a.out && a.y + a.r < v.art.shadowY - 3 && Math.abs(a.x - v.cx) > v.art.w / 2 + a.r
    && !bodies.some((b) => b !== a && b.y > a.y && Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r + 2)).length;
}

function pour(v, count, open, limit = Infinity) {
  const bodies = [];
  let id = 0;
  for (let i = 0; i < 4000 && (id < count || bodies.some((b) => !b.asleep)); i++) {
    if (id < count && i % 2 === 0) bodies.push(dropBody(v, radiusFor(1), ++id, {}));
    stepWorld(bodies, v, { dt: 1 / 60, open, ...EDGES });
    trimOutside(bodies, limit);
  }
  return bodies;
}

function deepest(bodies, v) {
  let worst = 1;
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (a.out !== b.out && a.y > v.mouthY && b.y > v.mouthY) continue; // glass between them
      worst = Math.min(worst, Math.hypot(a.x - b.x, a.y - b.y) / (a.r + b.r));
    }
  }
  return worst;
}

for (const [name, v] of Object.entries(VESSELS)) {
  test(`${name}: twice its capacity packs the jar to the brim and overflows the rest, solid and at rest`, () => {
    const room = capacityOf(v);
    const bodies = pour(v, room * 2, true);
    const inside = bodies.filter((b) => !b.out);
    const outside = bodies.filter((b) => b.out);
    assert.ok(inside.length >= room * 0.8 && inside.length <= room * 1.35, `holds ${inside.length}, sized for ${room}`);
    assert.ok(outside.length >= room * 0.6, `${outside.length} overflowed`);
    for (const b of inside) {
      assert.ok(b.y > v.mouthY - b.r * 2, "nothing stays heaped above the brim");
      assert.ok(b.y + b.r <= v.bottomY(b.x) + 1, "not through the jar's bottom");
      if (b.y >= v.mouthY) {
        const wall = glassAt(v, b.y);
        assert.ok(b.x - b.r >= wall.left - 1.5 && b.x + b.r <= wall.right + 1.5, "not through the glass");
      }
    }
    for (const b of outside) {
      assert.ok(b.y + b.r <= v.art.shadowY + 1, "not through the floor");
      assert.ok(b.x >= EDGES.minX && b.x <= EDGES.maxX, "not off the overlay");
    }
    assert.ok(deepest(bodies, v) > 0.6, `gifts are solid: closest pair ${deepest(bodies, v).toFixed(2)} of touching`);
    assert.equal(bodies.filter((b) => !b.asleep).length, 0, "everything came to rest");
    assert.equal(floating(bodies, v), 0, "nothing hangs in the air");
  });
}

test("a full floor beside the jar: the heap stops growing and nothing is left hanging", () => {
  const v = VESSELS.boba;
  const bodies = pour(v, capacityOf(v) * 6, true, 150);
  const outside = bodies.filter((b) => b.out).length;
  assert.ok(outside >= 140 && outside <= 175, `${outside} outside, limit 150`);
  assert.equal(floating(bodies, v), 0);
});

test("the jar fills the same at 30, 60 and 200 frames a second", () => {
  const v = VESSELS.piggy;
  const room = capacityOf(v);
  for (const fps of [30, 60, 200]) {
    const bodies = [];
    let id = 0;
    for (let i = 0; i < 40 * fps; i++) {
      if (id < room * 2 && i % Math.round(fps / 30) === 0) bodies.push(dropBody(v, radiusFor(1), ++id, {}));
      stepWorld(bodies, v, { dt: 1 / fps, open: true, ...EDGES });
    }
    const inside = bodies.filter((b) => !b.out).length;
    assert.ok(inside >= room * 0.8 && inside <= room * 1.15, `${fps} fps holds ${inside}, sized for ${room}`);
  }
});

test("a fast pour stops at the overlay's top edge: no gift is cut off, and none stays stuck to it", () => {
  const v = VESSELS.gacha; // its mouth is closest to the top
  const bodies = [];
  let id = 0;
  let highest = Infinity;
  for (let i = 0; i < 2400; i++) {
    if (id < capacityOf(v) * 2) bodies.push(dropBody(v, radiusFor(1), ++id, {}));
    stepWorld(bodies, v, { dt: 1 / 60, open: true, ...EDGES, minY: -30 });
    for (const b of bodies) highest = Math.min(highest, b.y - b.r);
  }
  assert.ok(highest >= -30.01 && highest < -29, `the pour reaches the edge and no further: ${highest.toFixed(1)}`);
  assert.equal(bodies.filter((b) => !b.asleep || b.y - b.r < -28).length, 0);
});

test("with overflow off the jar has a lid: nothing leaves it", () => {
  const v = VESSELS.boba;
  assert.equal(pour(v, capacityOf(v), false).filter((b) => b.out).length, 0);
});
