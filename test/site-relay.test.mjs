// The site built WITH a relay address (RELAY_URL) into a side folder, so the normal build in dist/ is left alone: the pages say TikTok works
// in the browser, tell the truth about the relay in the privacy page, carry the address for the scripts, and the security policy lets
// the page talk to the relay and nothing else new.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const out = mkdtempSync(join(tmpdir(), "frills-relay-site-"));
const RELAY = "https://relay.example.test";
const read = (path) => readFileSync(join(out, path), "utf8");
const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ");

before(() => {
  const build = spawnSync(process.execPath, ["build.mjs"], { cwd: root, env: { ...process.env, OUT_DIR: out, RELAY_URL: RELAY + "/", PLUS_RELAY_URL: "" }, encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr || build.stdout);
});
after(() => { rmSync(out, { recursive: true, force: true }); });

test("every page carries the relay's address (tidied) for the scripts, and the overlay too", () => {
  for (const page of ["index.html", "editor/index.html", "matcha/index.html", "overlay/index.html", "guides/tiktok/index.html"]) {
    assert.ok(read(page).includes(`data-relay="${RELAY}"`), page);
    assert.ok(read(page).includes(`data-site="https://frills.valwidgets.live"`), page + " knows its own address");
  }
});

test("the security policy lets the pages reach the relay and optional local PC helper on 127.0.0.1:8765, and still nothing else new", () => {
  const headers = read("_headers");
  assert.ok(headers.includes(`connect-src 'self' wss://irc-ws.chat.twitch.tv ${RELAY} http://127.0.0.1:8765 wss://eventsub.wss.twitch.tv https://api.twitch.tv https://id.twitch.tv https://accounts.spotify.com https://api.spotify.com;`), "the relay, the exact local PC helper port, Twitch's follow notifications and Spotify are allowed");
  assert.ok(headers.includes("default-src 'self'") && headers.includes("script-src 'self'"));
  const mainCsp = /^\/\*\n([\s\S]*?)\n\n/.exec(headers)?.[1] ?? "";
  assert.ok(!/connect-src[^;]*\*/.test(mainCsp), "no wildcard in global connect-src");
  assert.ok(!/connect-src[^;]*(?<!127\.0\.0\.1:|localhost:)\*/.test(headers), "no host wildcard in connect-src");
});

test("the wording says TikTok works in the browser through a free beta relay, and the privacy page says what that means", () => {
  const home = textOf(read("index.html"));
  assert.match(home, /TikTok LIVE works in your browser \(free beta, may queue\)/);
  assert.match(home, /works right in your browser through a free relay \(beta\)/);
  assert.match(home, /you may wait in line when it is busy/, "the FAQ says it too");
  const privacy = textOf(read("privacy/index.html"));
  assert.match(privacy, /passes through the free Frills relay, a small server we run/);
  assert.match(privacy, /keeps none of it/);
  assert.match(privacy, /keep one short list: the @name of each account/, "the relay's list of regulars (helper/regulars.mjs) is disclosed");
  assert.doesNotMatch(privacy, /there is no history/);
  assert.doesNotMatch(privacy, /Either way, Frills’ own servers never see your chat/, "that promise is only true without the relay");
  const guide = textOf(read("guides/tiktok/index.html"));
  assert.match(guide, /A free relay we run does the reading/);
  assert.match(guide, /wait in line/);
});

test("with a relay, TikTok works in-browser without requiring an install, and the optional PC helper is explained transparently on the TikTok guide", () => {
  for (const page of ["editor/index.html", "matcha/index.html", "guides/obs/index.html", "guides/test/index.html", "guides/alerts/index.html", "alerts/index.html", "gifts/index.html", "goal/index.html", "likers/index.html", "overlays/index.html"]) {
    assert.doesNotMatch(textOf(read(page)), /\bhelper\b/i, `${page} still tells people they must run a helper`);
  }
  const privacy = textOf(read("privacy/index.html"));
  assert.doesNotMatch(privacy, /helper on your own PC/i, "privacy/index.html still describes the old required local helper");
  assert.match(privacy, /optional PC Helper is downloaded/i, "privacy/index.html discloses anonymous optional PC Helper download counting");
  const guide = textOf(read("guides/tiktok/index.html"));
  assert.match(guide, /Optional: Free PC Helper/);
  assert.match(guide, /Windows SmartScreen/);
  assert.match(guide, /40–80 MB RAM/);
  assert.match(guide, /0% GPU/);
  assert.match(guide, /Download PC Helper/);
  assert.match(guide, /SHA-256:/);
});

test("without a relay the same pages say none of that", () => {
  const plainOut = mkdtempSync(join(tmpdir(), "frills-plain-site-"));
  try {
    const build = spawnSync(process.execPath, ["build.mjs"], { cwd: root, env: { ...process.env, OUT_DIR: plainOut, RELAY_URL: "", PLUS_RELAY_URL: "" }, encoding: "utf8" });
    assert.equal(build.status, 0, build.stderr || build.stdout);
    const plain = readFileSync(join(plainOut, "index.html"), "utf8");
    assert.ok(!plain.includes("free relay"));
    assert.ok(plain.includes('data-relay=""'));
    assert.ok(readFileSync(join(plainOut, "_headers"), "utf8").includes("connect-src 'self' wss://irc-ws.chat.twitch.tv wss://eventsub.wss.twitch.tv https://api.twitch.tv https://id.twitch.tv https://accounts.spotify.com https://api.spotify.com;"), "and the policy has no relay in it");
  } finally {
    rmSync(plainOut, { recursive: true, force: true });
  }
});
