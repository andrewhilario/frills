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
  assert.doesNotMatch(r.body, /Shutdown source/, "the note about staying loaded is only for the overlay that has no picture of its own");
});

test("actions: found says it opened, and that it only runs while the source stays loaded", () => {
  const link = "https://frills.valwidgets.live/overlay/actions/?channel=pond.pal&platform=tiktok&rules=abc";
  assert.deepEqual(linkParts(link), { kind: "actions", account: "tiktok:pond.pal" });
  const found = setupReply(link, { enabled: true, seen: { actions: 30 } });
  assert.equal(found.state, "found");
  assert.equal(found.title, "Found it. Your actions overlay opened just now.");
  assert.match(found.body, /reached Frills from OBS, Streamlabs Desktop or a browser/);
  assert.match(found.body, /Shutdown source when not visible unticked/);
  assert.doesNotMatch(found.title + found.body, /still (running|connected|working)|is working/i, "it says it opened, not that it works");
  const none = setupReply(link, { enabled: true, seen: {} });
  assert.deepEqual([none.state, none.title], ["missing", "Your actions overlay hasn't opened in the last hour."]);
  assert.match(none.body, /OBS \(Sources, \+, Browser\) or Streamlabs Desktop/);
  assert.deepEqual(none.links.map((l) => l.href), ["/guides/obs/"], "no LIVE Studio guide for the overlay that does not work there");
  const other = setupReply(link, { enabled: true, seen: { chat: 200 } });
  assert.match(other.body, /Your chat overlay opened 3 minutes ago, so the connection works\. Add this link as its own Browser source and check again/);
  for (const reply of [found, none, other]) assert.doesNotMatch(reply.body, /LIVE Studio/, "the Actions page says Actions do not work in TikTok LIVE Studio, so this does not send people there");
});

test("the Gift Gallery and the wheel can be checked too, by name", () => {
  const gallery = "https://frills.valwidgets.live/overlay/gallery/?channel=pond.pal&platform=tiktok";
  const wheel = "https://frills.valwidgets.live/overlay/wheel/?channel=pond.pal&platform=tiktok";
  assert.deepEqual(linkParts(gallery), { kind: "gallery", account: "tiktok:pond.pal" });
  assert.equal(setupReply(gallery, { enabled: true, seen: { gallery: 12 } }).title, "Found it. Your gift gallery overlay opened just now.");
  assert.equal(setupReply(wheel, { enabled: true, seen: { wheel: 130 } }).title, "Found it. Your wheel overlay opened 2 minutes ago.");
  assert.equal(setupReply(gallery, { enabled: true, seen: {} }).title, "Your gift gallery overlay hasn't opened in the last hour.");
  assert.match(setupReply(gallery, { enabled: true, seen: { gallery: 12 } }).body, /OBS, TikTok LIVE Studio or a browser/, "the Gift Gallery does work in TikTok LIVE Studio");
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
