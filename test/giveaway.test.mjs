import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GIVEAWAY,
  GiveawayEngine,
  controlPrefix,
  matchesKeyword,
  parseRaffleCommand,
} from "../src/js/giveaway.js";

describe("Giveaway settings & command parsing", () => {
  it("sanitizes defaults and round-trips through URL query params", () => {
    const clean = GIVEAWAY.sanitize({
      title: "Friday Raffle",
      prize: "$25 Gift Card",
      keyword: "!win",
      who: "subs",
      subLuck: 3,
      layout: "ticket",
      rollSec: 6,
      giftEntries: false,
      confetti: false,
      hideWhenIdle: true,
    });
    assert.equal(clean.title, "Friday Raffle");
    assert.equal(clean.prize, "$25 Gift Card");
    assert.equal(clean.subLuck, 3);
    assert.equal(clean.layout, "ticket");

    const params = GIVEAWAY.toParams(clean);
    const restored = GIVEAWAY.sanitize(GIVEAWAY.fromParams(params));
    assert.deepEqual(restored, clean);
  });

  it("matches entry keywords case-insensitively and avoids partial-word false positives", () => {
    const s = GIVEAWAY.sanitize({ keyword: "!enter" });
    assert.equal(matchesKeyword("!enter", s), true);
    assert.equal(matchesKeyword("  !ENTER pls ", s), true);
    assert.equal(matchesKeyword("!entering", s), false);
    assert.equal(matchesKeyword("hello chat", s), false);

    // Blank keyword lets any non-empty chat message enter
    const open = GIVEAWAY.sanitize({ keyword: "" });
    assert.equal(matchesKeyword("anything goes", open), true);
    assert.equal(matchesKeyword("   ", open), false);
  });

  it("parses host/mod control commands and normalizes prefix", () => {
    const s = GIVEAWAY.sanitize({ openCommand: "giveaway" });
    assert.equal(controlPrefix(s), "!giveaway");
    assert.equal(parseRaffleCommand("!giveaway open", s), "open");
    assert.equal(parseRaffleCommand("!GIVEAWAY close", s), "close");
    assert.equal(parseRaffleCommand("!giveaway draw", s), "draw");
    assert.equal(parseRaffleCommand("!giveaway reroll", s), "reroll");
    assert.equal(parseRaffleCommand("!giveaway clear", s), "clear");
    assert.equal(parseRaffleCommand("!giveawayhello open", s), null);
    assert.equal(parseRaffleCommand("!giveaway unknown", s), null);
  });
});

describe("GiveawayEngine", () => {
  it("deduplicates entries by user and applies subLuck multiplier", () => {
    const eng = new GiveawayEngine({ keyword: "!enter", subLuck: 3 });

    const r1 = eng.addChat({ user: "Alice", name: "Alice", text: "!enter" });
    assert.equal(r1?.added, true);
    assert.equal(r1?.entry.tickets, 1);

    // Spamming !enter does not add duplicate entries
    const r2 = eng.addChat({ user: "alice", name: "Alice", text: "!enter again" });
    assert.equal(r2?.added, false);
    assert.equal(eng.entries.length, 1);

    // Subscriber gets 3x tickets
    const r3 = eng.addChat({ user: "bob", name: "Bob", text: "!enter", subscriber: true });
    assert.equal(r3?.added, true);
    assert.equal(r3?.entry.tickets, 3);
    assert.equal(eng.totalTickets, 4);
  });

  it("enforces role filters (subs / mods) cleanly", () => {
    const subsOnly = new GiveawayEngine({ keyword: "!enter", who: "subs" });
    assert.equal(subsOnly.addChat({ user: "viewer", name: "Viewer", text: "!enter" }), null);
    assert.equal(subsOnly.addChat({ user: "sub1", name: "Sub1", text: "!enter", subscriber: true })?.added, true);
    assert.equal(subsOnly.addChat({ user: "vip1", name: "VIP1", text: "!enter", vip: true })?.added, true);

    const modsOnly = new GiveawayEngine({ keyword: "!enter", who: "mods" });
    assert.equal(modsOnly.addChat({ user: "sub1", name: "Sub1", text: "!enter", subscriber: true }), null);
    assert.equal(modsOnly.addChat({ user: "mod1", name: "Mod1", text: "!enter", mod: true })?.added, true);
  });

  it("auto-enters viewers on gifts/subs and upgrades existing regular entrants", () => {
    const eng = new GiveawayEngine({ keyword: "!enter", subLuck: 2, giftEntries: true });
    eng.addChat({ user: "alice", name: "Alice", text: "!enter" });
    assert.equal(eng.entries[0].tickets, 1);

    // Alice sends a gift -> upgrades to 2x tickets without creating a duplicate row
    const up = eng.addEvent({ kind: "gift", user: "alice", name: "Alice" });
    assert.equal(up?.added, false);
    assert.equal(up?.upgraded, true);
    assert.equal(eng.entries.length, 1);
    assert.equal(eng.entries[0].tickets, 2);

    // New gifter Bob auto-enters with 2x tickets
    const added = eng.addEvent({ kind: "sub", user: "bob", name: "Bob" });
    assert.equal(added?.added, true);
    assert.equal(eng.entries.length, 2);
    assert.equal(eng.totalTickets, 4);
  });

  it("allows only host/mods to execute !raffle commands", () => {
    const eng = new GiveawayEngine({ keyword: "!enter", openCommand: "!raffle" });
    eng.addChat({ user: "alice", name: "Alice", text: "!enter" });

    // Non-mod cannot close or draw
    assert.equal(eng.addChat({ user: "troll", name: "Troll", text: "!raffle close" }), null);
    assert.equal(eng.state, "open");

    // Mod can close, draw, finish, reroll, open, clear
    assert.equal(eng.addChat({ user: "mod", name: "Mod", text: "!raffle close", mod: true })?.action, "close");
    assert.equal(eng.state, "closed");

    // New chat entry while closed is ignored
    assert.equal(eng.addChat({ user: "late", name: "Late", text: "!enter" }), null);
    assert.equal(eng.entries.length, 1);

    // Host draws winner
    const drawRes = eng.addChat({ user: "streamer", name: "Streamer", text: "!raffle draw", host: true });
    assert.equal(drawRes?.action, "draw");
    assert.equal(eng.state, "rolling");
    const won = eng.finishDraw();
    assert.equal(won?.userKey, "alice");
    assert.equal(eng.state, "winner");

    // Clear resets everything and re-opens
    assert.equal(eng.addChat({ user: "mod", name: "Mod", text: "!raffle clear", mod: true })?.action, "clear");
    assert.equal(eng.entries.length, 0);
    assert.equal(eng.winner, null);
    assert.equal(eng.state, "open");
  });

  it("weights draws by ticket count and avoids repeating last winner on reroll", () => {
    const eng = new GiveawayEngine({ keyword: "!enter", subLuck: 3 });
    eng.addChat({ user: "a", name: "A", text: "!enter" }); // ticket [0..1)
    eng.addChat({ user: "b", name: "B", text: "!enter", subscriber: true }); // ticket [1..4)

    // rand = 0.05 -> 0.2 of 4 -> picks A
    const d1 = eng.draw({ rand: () => 0.05 });
    assert.equal(d1.winner.userKey, "a");
    assert.equal(d1.reel.length, 18);
    assert.equal(d1.reel[d1.reel.length - 1].userKey, "a");
    eng.finishDraw();

    // Reroll with excludeLastWinner=true MUST pick B even if rand() is 0
    const d2 = eng.draw({ excludeLastWinner: true, rand: () => 0 });
    assert.equal(d2.winner.userKey, "b");
    eng.finishDraw();
    assert.equal(eng.winners.length, 2);
  });

  it("exports and restores state cleanly across reloads", () => {
    const eng = new GiveawayEngine({ keyword: "!enter", subLuck: 2 });
    eng.addSamples(4);
    eng.draw({ rand: () => 0.5 });
    eng.finishDraw();
    const saved = eng.exportState();

    const eng2 = new GiveawayEngine({ keyword: "!enter", subLuck: 2 });
    assert.equal(eng2.restoreState(saved), true);
    assert.equal(eng2.entries.length, 4);
    assert.equal(eng2.state, "winner");
    assert.equal(eng2.winner.userKey, eng.winner.userKey);
  });
});
