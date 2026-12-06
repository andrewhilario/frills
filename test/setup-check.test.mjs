// "Check my setup", the words (src/js/setup-check.js): what the person is told for every answer the server can give, and that nothing claims more than "it opened".
import test from "node:test";
import assert from "node:assert/strict";
import { agoWords, askSeen, linkParts, setupReply } from "../src/js/setup-check.js";

const CHAT = "https://frills.valwidgets.live/overlay/?channel=pond.pal&platform=tiktok&style=matcha";
const JAR = "https://frills.valwidgets.live/overlay/jar/?channel=pond.pal&platform=tiktok";

test("the link says which overlay and which account, and a practice link says none", () => {
  assert.deepEqual(linkParts(CHAT), { kind: "chat", account: "tiktok:pond.pal" });
  assert.deepEqual(linkParts(JAR), { kind: "jar", account: "tiktok:pond.pal" });
  assert.deepEqual(linkParts("/overlay/alerts/?twitch=Frog_Fan"), { kind: "alerts", account: "twitch:frog_fan" });
  assert.deepEqual(linkParts("/overlay/?demo=1&channel=pond.pal"), { kind: "chat", account: "" });
  assert.deepEqual(linkParts("https://frills.valwidgets.live/o/abc123"), { kind: "", account: "" }, "a saved cloud link is not an overlay page");
  assert.deepEqual(linkParts(""), { kind: "", account: "" });
});

test("time in words", () => {
  assert.equal(agoWords(10), "just now");
  assert.equal(agoWords(60), "a minute ago");
  assert.equal(agoWords(95), "a minute ago");
  assert.equal(agoWords(5 * 60), "5 minutes ago");
  assert.equal(agoWords(59 * 60), "59 minutes ago");
  assert.equal(agoWords(3500), "58 minutes ago");
  assert.equal(agoWords(3599), "59 minutes ago");
  assert.equal(agoWords(3600), "an hour ago");
  assert.equal(agoWords(-5), "just now");
  assert.equal(agoWords("x"), "just now");
});

test("found: says it opened and when, and never that it is still running", () => {
  const r = setupReply(CHAT, { enabled: true, seen: { chat: 120 } });
  assert.equal(r.state, "found");
  assert.equal(r.title, "Found it. Your chat overlay opened 2 minutes ago.");
  assert.match(r.body, /reached Frills from OBS, TikTok LIVE Studio or a browser/);
  assert.doesNotMatch(r.title + r.body, /still (running|connected|working)|is working/i);
  assert.equal(setupReply(JAR, { enabled: true, seen: { jar: 5 } }).title, "Found it. Your gift jar overlay opened just now.");
});

test("not seen: says what to do, and points to the guides", () => {
  const none = setupReply(CHAT, { enabled: true, seen: {} });
  assert.equal(none.state, "missing");
  assert.equal(none.title, "Your chat overlay hasn't opened in the last hour.");
  assert.match(none.body, /OBS \(Sources, \+, Browser\)/);
  assert.deepEqual(none.links.map((l) => l.href), ["/guides/obs/", "/guides/live-studio/"]);
  const other = setupReply(CHAT, { enabled: true, seen: { jar: 300, alerts: 90 } });
  assert.equal(other.state, "missing");
  assert.equal(other.title, "Your chat overlay hasn't opened yet.");
  assert.match(other.body, /Your alerts overlay opened a minute ago, so the connection works/, "the newest other overlay is named");
});

test("no link yet, a practice name, a saved link, no answer, and checking switched off each get their own plain message", () => {
  assert.equal(setupReply("", null).state, "wait");
  assert.match(setupReply("", null).body, /Type your name/);
  const practice = setupReply("/overlay/?channel=frills_demo&platform=tiktok", { enabled: true, seen: {} });
  assert.equal(practice.title, "That's the practice name.");
  assert.equal(setupReply("/overlay/?demo=1&channel=pond.pal", null).state, "wait");
  assert.equal(setupReply("https://frills.valwidgets.live/o/abc123", null).state, "unknown");
  const offline = setupReply(CHAT, null);
  assert.deepEqual([offline.state, offline.title], ["unknown", "Couldn't check right now."]);
  assert.equal(setupReply(CHAT, { enabled: false, seen: {} }).title, "Checking isn't available right now.");
});

test("asking the server: the account goes in the address, and any trouble is a null, never an error", async () => {
  let asked = "";
  const good = await askSeen("tiktok:pond.pal", async (url) => { asked = url; return new Response(JSON.stringify({ ok: true, enabled: true, seen: { chat: 3 } })); });
  assert.equal(asked, "/api/seen?a=tiktok%3Apond.pal");
  assert.deepEqual(good.seen, { chat: 3 });
  assert.equal(await askSeen("tiktok:pond.pal", async () => new Response("no", { status: 429 })), null);
  assert.equal(await askSeen("tiktok:pond.pal", async () => { throw new Error("offline"); }), null);
  assert.equal(await askSeen("tiktok:pond.pal", async () => new Response("<html>", { status: 200 })), null, "an answer that is not JSON (a static page on the helper)");
  assert.equal(await askSeen("tiktok:pond.pal", async () => new Response(JSON.stringify({ ok: false }))), null);
});
