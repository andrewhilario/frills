import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { THRONE, ThroneEngine, eventScore, parseThroneCommand } from "../src/js/throne.js";

describe("Throne King settings & score helpers", () => {
  it("sanitizes and round-trips through URL query params", () => {
    const clean = THRONE.sanitize({
      title: "Crown Battle",
      crownLabel: "Top Monarch",
      unitLabel: "diamonds",
      layout: "neon",
      mode: "single",
      minDiamonds: 50,
      subValue: 750,
      confetti: false,
    });
    const restored = THRONE.sanitize(THRONE.fromParams(THRONE.toParams(clean)));
    assert.deepEqual(restored, clean);
  });

  it("extracts score from TikTok gifts and Twitch bits/subs", () => {
    const s = THRONE.sanitize({ subValue: 500 });
    assert.equal(eventScore({ kind: "gift", total: 1000 }, s), 1000);
    assert.equal(eventScore({ kind: "gift", diamonds: 30, count: 3 }, s), 90);
    assert.equal(eventScore({ kind: "bits", count: 250 }, s), 250);
    assert.equal(eventScore({ kind: "sub", count: 1 }, s), 500);
    assert.equal(eventScore({ kind: "subgift", count: 5 }, s), 2500);
    assert.equal(parseThroneCommand("!throne reset", s), "reset");
    assert.equal(parseThroneCommand("!throne hello", s), null);
  });
});

describe("ThroneEngine", () => {
  it("tracks cumulative totals, dethrones on overtake, and defends without re-triggering dethrone", () => {
    let t = 1_000_000;
    const dethrones = [];
    const eng = new ThroneEngine(
      { mode: "cumulative", minDiamonds: 10, subValue: 500 },
      { now: () => t, onDethrone: (ev) => dethrones.push(ev) },
    );

    // Below minimum ignored
    assert.equal(eng.addEvent({ kind: "gift", user: "tiny", name: "Tiny", total: 5 }), null);
    assert.equal(eng.king, null);

    // Alice claims throne with 100
    const r1 = eng.addEvent({ kind: "gift", user: "alice", name: "Alice", total: 100, gift: "Confetti" });
    assert.equal(r1?.dethroned, true);
    assert.equal(eng.king.name, "Alice");
    assert.equal(dethrones.length, 1);

    // Bob drops 100 (tie does NOT dethrone)
    const r2 = eng.addEvent({ kind: "bits", user: "bob", name: "Bob", count: 100 });
    assert.equal(r2?.dethroned, false);
    assert.equal(eng.king.name, "Alice");
    assert.equal(eng.snapshot.challenger?.name, "Bob");

    // Bob drops 50 more -> cumulative 150 > 100 -> dethrones Alice!
    t += 5000;
    const r3 = eng.addEvent({ kind: "bits", user: "bob", name: "Bob", count: 50 });
    assert.equal(r3?.dethroned, true);
    assert.equal(eng.king.name, "Bob");
    assert.equal(eng.king.score, 150);
    assert.equal(dethrones.length, 2);
    assert.equal(dethrones[1].previousKing.name, "Alice");

    // Bob defends with another drop -> score increases, no extra dethrone
    const r4 = eng.addEvent({ kind: "bits", user: "bob", name: "Bob", count: 50 });
    assert.equal(r4?.dethroned, false);
    assert.equal(eng.king.score, 200);
    assert.equal(eng.snapshot.neededToDethrone, 201);
  });

  it("supports single-biggest-drop mode and host/mod !throne reset", () => {
    const eng = new ThroneEngine({ mode: "single", minDiamonds: 10 });
    eng.addDrop({ user: "a", name: "A", score: 100 });
    eng.addDrop({ user: "b", name: "B", score: 80 });
    eng.addDrop({ user: "b", name: "B", score: 80 }); // still 80 in single mode!
    assert.equal(eng.king.name, "A");

    eng.addDrop({ user: "b", name: "B", score: 200 });
    assert.equal(eng.king.name, "B");

    // Non-mod reset rejected
    assert.equal(eng.addChat({ user: "troll", text: "!throne reset" }), null);
    assert.equal(eng.king.name, "B");

    // Mod reset clears throne
    assert.equal(eng.addChat({ user: "mod", text: "!throne reset", mod: true })?.action, "reset");
    assert.equal(eng.king, null);
  });

  it("exports and restores state cleanly", () => {
    const eng = new ThroneEngine({ mode: "cumulative", minDiamonds: 10 });
    eng.simulateDethrone();
    eng.simulateDethrone();
    const saved = eng.exportState();

    const eng2 = new ThroneEngine({ mode: "cumulative", minDiamonds: 10 });
    assert.equal(eng2.restoreState(saved), true);
    assert.equal(eng2.king.name, eng.king.name);
    assert.equal(eng2.king.score, eng.king.score);
  });
});
