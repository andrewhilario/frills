import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { POLL, PollEngine, matchVoteIndex, parsePollCommand, pollOptions } from "../src/js/poll.js";

describe("Poll settings & parsers", () => {
  it("sanitizes and round-trips through URL query params", () => {
    const clean = POLL.sanitize({
      question: "Best snack?",
      options: "Boba, Ramen, Matcha",
      layout: "neon",
      durationSec: 90,
      allowChange: false,
      subWeight: 2,
    });
    const restored = POLL.sanitize(POLL.fromParams(POLL.toParams(clean)));
    assert.deepEqual(restored, clean);
    assert.deepEqual(pollOptions(clean), ["Boba", "Ramen", "Matcha"]);
  });

  it("matches numeric (!1, 2, !vote 3) and keyword votes cleanly", () => {
    const opts = ["Valorant", "Cozy Indie", "Just Chatting"];
    assert.equal(matchVoteIndex("!1", opts, "number"), 0);
    assert.equal(matchVoteIndex("2", opts, "number"), 1);
    assert.equal(matchVoteIndex("!vote 3", opts, "number"), 2);
    assert.equal(matchVoteIndex("!4", opts, "number"), -1);
    assert.equal(matchVoteIndex("valorant", opts, "number"), -1);
    assert.equal(matchVoteIndex("valorant pls", opts, "word"), 0);
    assert.equal(matchVoteIndex("!cozy", opts, "word"), 1);
    assert.equal(matchVoteIndex("hello chat", opts, "word"), -1);
  });

  it("parses host/mod !poll commands", () => {
    const s = POLL.sanitize({ command: "!vote" });
    assert.equal(parsePollCommand("!vote start", s), "open");
    assert.equal(parsePollCommand("!vote close", s), "close");
    assert.equal(parsePollCommand("!vote reset", s), "reset");
    assert.equal(parsePollCommand("!vote 1", s), null);
  });
});

describe("PollEngine", () => {
  it("deduplicates voters, honors allowChange, and weights supporters", () => {
    let t = 1_000_000;
    const eng = new PollEngine({ options: "A, B", allowChange: true, subWeight: 2, durationSec: 0 }, { now: () => t });

    eng.addChat({ user: "alice", text: "!1" });
    eng.addChat({ user: "bob", text: "!2", subscriber: true });
    assert.equal(eng.snapshot.items[0].votes, 1);
    assert.equal(eng.snapshot.items[1].votes, 2);
    assert.equal(eng.snapshot.items[1].leading, true);

    // Alice switches vote to !2
    eng.addChat({ user: "alice", text: "!2" });
    assert.equal(eng.snapshot.items[0].votes, 0);
    assert.equal(eng.snapshot.items[1].votes, 3);
    assert.equal(eng.snapshot.uniqueVoters, 2);

    // When allowChange=false, first vote stays locked
    const locked = new PollEngine({ options: "A, B", allowChange: false, durationSec: 0 });
    locked.addChat({ user: "alice", text: "!1" });
    assert.equal(locked.addChat({ user: "alice", text: "!2" }), null);
    assert.equal(locked.snapshot.items[0].votes, 1);
  });

  it("auto-closes on countdown expiry and enforces mod-only commands", () => {
    let t = 1_000_000;
    let closed = 0;
    const eng = new PollEngine({ options: "Yes, No", durationSec: 30 }, { now: () => t, onClose: () => { closed += 1; } });
    eng.addChat({ user: "a", text: "!1" });

    // Non-mod cannot close
    assert.equal(eng.addChat({ user: "troll", text: "!poll close" }), null);
    assert.equal(eng.state, "open");

    // Advance 31s -> tick closes poll
    t += 31_000;
    assert.equal(eng.tick(), true);
    assert.equal(eng.state, "closed");
    assert.equal(closed, 1);

    // Votes after close are ignored
    assert.equal(eng.addChat({ user: "late", text: "!2" }), null);

    // Mod resets poll
    assert.equal(eng.addChat({ user: "mod", text: "!poll reset", mod: true })?.action, "reset");
    assert.equal(eng.state, "open");
    assert.equal(eng.snapshot.uniqueVoters, 0);
  });

  it("exports and restores state cleanly", () => {
    const eng = new PollEngine({ options: "A, B", durationSec: 0 });
    eng.addChat({ user: "alice", text: "!1" });
    eng.addChat({ user: "bob", text: "!2" });
    const snap = eng.exportState();

    const eng2 = new PollEngine({ options: "A, B", durationSec: 0 });
    assert.equal(eng2.restoreState(snap), true);
    assert.equal(eng2.snapshot.uniqueVoters, 2);
  });
});
