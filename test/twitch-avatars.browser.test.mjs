// Headless Chrome E2E tests for Twitch profile pictures across chat (/overlay/), alerts (/overlay/alerts/
// including Trading Card, Profile Card, Polaroid & late-arriving swap + Twitch follows), recent gifts,
// top gifters, and rotating highlights. Skipped when no Chrome/Edge is installed.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { findChrome, launch, sleep } from "../scripts/lib/chrome.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "overlay", "index.html"))) {
  throw new Error("dist/ is empty. Run `npm run build` first (`npm test` does that for you).");
}
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

const svg = (color) =>
  "data:image/svg+xml;base64," +
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${color}"/><circle cx="150" cy="150" r="90" fill="#fff"/></svg>`).toString("base64");

const AVATARS = {
  alice: svg("#8b5cf6"),
  raider_pro: svg("#10b981"),
  gifty: svg("#f59e0b"),
  slow_sub: svg("#ec4899"),
  follower_tw: svg("#3b82f6"),
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

const until = async (fn, ms = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return;
    await sleep(30);
  }
  throw new Error("Timed out waiting for condition");
};

let server;
let base;
let page;
let avatarCalls = [];
let followsState = { seq: 0, items: [] };

before(async () => {
  if (skip) return;
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/api/twitch/avatars") {
      const logins = (url.searchParams.get("logins") || "").split(",").filter(Boolean);
      avatarCalls.push(logins);
      if (logins.includes("slow_sub")) await sleep(650); // triggers >450ms late-avatar swap path!
      const out = {};
      for (const l of logins) if (AVATARS[l]) out[l] = AVATARS[l];
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, avatars: out }));
      return;
    }
    if (url.pathname.startsWith("/api/follows/")) {
      const after = url.searchParams.get("after");
      const items = after === null ? [] : followsState.items.filter((i) => i.seq > Number(after));
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, now: Date.now(), seq: followsState.seq, updatedAt: Date.now(), items }));
      return;
    }
    const rel = normalize(url.pathname).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
    let file = join(dist, rel);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  page = await launch();
  await page.viewport(900, 900);
});

after(async () => {
  await page?.close();
  if (server) await new Promise((r) => server.close(r));
});

async function pretendTwitch() {
  const added = await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      window.WebSocket = class {
        constructor(url) { this.url = url; this.readyState = 0; window.__ws = this; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 5); }
        send(line) { if (String(line).startsWith("JOIN")) setTimeout(() => this.onmessage && this.onmessage({ data: ":x JOIN #pondpal\\r\\n" }), 10); }
        close() { this.readyState = 3; }
      };
      window.__say = (lines) => window.__ws.onmessage({ data: lines.join("\\r\\n") + "\\r\\n" });
    `,
  });
  return () => page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: added.identifier });
}

const say = (...lines) => page.evaluate(`window.__say(${JSON.stringify(lines)})`);

test("Twitch chat overlay shows chatter profile pictures and respects pictures=0", { skip }, async () => {
  const undo = await pretendTwitch();
  try {
    avatarCalls = [];
    await page.goto(`${base}/overlay/?channel=pondpal&platform=twitch`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws) && Boolean(window.frillsFeed?._twitchAvatars)"));
    await say("@id=m1;display-name=Alice :alice!alice@alice.tmi.twitch.tv PRIVMSG #pondpal :hello twitch");
    await until(() => page.evaluate('document.querySelector("#chat .m .av.has-img .av__img") !== null'));
    const pic = await page.evaluate('(() => { const img = document.querySelector("#chat .m .av__img"); return { src: img?.getAttribute("src"), w: img?.naturalWidth || 0 }; })()');
    assert.equal(pic.src, AVATARS.alice);
    assert.equal(pic.w, 300);

    // Second message from alice uses cache (no extra /api/twitch/avatars fetch)
    const callsBefore = avatarCalls.length;
    await say("@id=m2;display-name=Alice :alice!alice@alice.tmi.twitch.tv PRIVMSG #pondpal :cached message");
    await until(() => page.evaluate('document.querySelectorAll("#chat .m .av.has-img .av__img").length === 2'));
    assert.equal(avatarCalls.length, callsBefore, "second message from same chatter uses cached avatar");

    // With pictures=0, Twitch avatar script does not fetch avatars and shows initial letter only
    avatarCalls = [];
    await page.goto(`${base}/overlay/?channel=pondpal&platform=twitch&pictures=0`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws)"));
    await say("@id=m3;display-name=Alice :alice!alice@alice.tmi.twitch.tv PRIVMSG #pondpal :letters only");
    await until(() => page.evaluate('document.querySelector("#chat .m") !== null'));
    await sleep(250);
    assert.equal(await page.evaluate('document.querySelector("#chat .m .av__img")'), null);
    assert.equal(avatarCalls.length, 0);
  } finally {
    await undo();
  }
});

test("Twitch alerts overlay shows profile pictures on Trading Card, Profile Card, Polaroid (fast, slow onLate, and follows)", { skip }, async () => {
  const undo = await pretendTwitch();
  try {
    // 1. Fast Twitch raid on Trading Card
    await page.goto(`${base}/overlay/alerts/?channel=pondpal&platform=twitch&card=trading&raidTime=8`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws)"));
    await say("@id=r1;msg-id=raid;login=raider_pro;display-name=RaiderPro;msg-param-login=raider_pro;msg-param-displayName=RaiderPro;msg-param-viewerCount=42 :tmi.twitch.tv USERNOTICE #pondpal");
    await until(() => page.evaluate('document.querySelector("#alerts .alert__av--pic .alert__img") !== null'));
    const tradingPic = await page.evaluate('(() => { const i = document.querySelector("#alerts .alert__img"); return { src: i?.getAttribute("src"), w: i?.naturalWidth || 0 }; })()');
    assert.equal(tradingPic.src, AVATARS.raider_pro);
    assert.equal(tradingPic.w, 300);

    // 2. Slow (>450ms) Twitch sub on Polaroid: enters on time, then swaps in real profile photo via setAvatar!
    await page.goto(`${base}/overlay/alerts/?channel=pondpal&platform=twitch&card=polaroid&subTime=8`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws)"));
    await say("@id=s1;msg-id=sub;login=slow_sub;display-name=SlowSub;msg-param-cumulative-months=1;msg-param-sub-plan=1000 :tmi.twitch.tv USERNOTICE #pondpal");
    await until(() => page.evaluate('document.querySelector("#alerts .alert__av--pic .alert__img") !== null'), 4000);
    const polaroidPic = await page.evaluate('document.querySelector("#alerts .alert__img")?.getAttribute("src")');
    assert.equal(polaroidPic, AVATARS.slow_sub);

    // 3. Twitch follow bridge on Profile Card
    followsState = { seq: 1, items: [] };
    await page.goto(`${base}/overlay/alerts/?channel=pondpal&platform=twitch&card=profile&follows=abcdefghij123456&followTime=8`, { settle: 600 });
    followsState = { seq: 2, items: [{ seq: 2, id: "twf-2", user: "follower_tw", name: "FollowerTW", at: Date.now() }] };
    await until(() => page.evaluate('document.querySelector("#alerts .alert__av--pic .alert__img") !== null'), 8000);
    const followPic = await page.evaluate('document.querySelector("#alerts .alert__img")?.getAttribute("src")');
    assert.equal(followPic, AVATARS.follower_tw);
  } finally {
    await undo();
  }
});

test("Twitch profile pictures appear in Recent Gifts, Top Gifters, and Rotating Highlights overlays", { skip }, async () => {
  const undo = await pretendTwitch();
  try {
    // Recent Gifts (bits)
    await page.goto(`${base}/overlay/gifts/?channel=pondpal&platform=twitch`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws)"));
    await say("@id=b1;bits=250;display-name=Alice :alice!alice@alice.tmi.twitch.tv PRIVMSG #pondpal :cheer250 nice");
    await until(() => page.evaluate('document.querySelector("#gifts .gift__av--pic .gift__avimg") !== null'));
    assert.equal(await page.evaluate('document.querySelector("#gifts .gift__avimg")?.getAttribute("src")'), AVATARS.alice);

    // Top Gifters (subgift)
    await page.goto(`${base}/overlay/gifters/?channel=pondpal&platform=twitch&twitchMode=subgift`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws)"));
    await say("@id=g1;msg-id=submysterygift;login=gifty;display-name=Gifty;msg-param-mass-gift-count=5;msg-param-origin-id=b1 :tmi.twitch.tv USERNOTICE #pondpal");
    await until(() => page.evaluate('document.querySelector("#gifters .liker__av--pic .gift__avimg") !== null'));
    assert.equal(await page.evaluate('document.querySelector("#gifters .gift__avimg")?.getAttribute("src")'), AVATARS.gifty);

    // Rotating Highlights (lastSub)
    await page.goto(`${base}/overlay/labels/?channel=pondpal&platform=twitch`, { settle: 500 });
    await until(() => page.evaluate("Boolean(window.__ws)"));
    await say("@id=s2;msg-id=sub;login=alice;display-name=Alice;msg-param-cumulative-months=1;msg-param-sub-plan=1000 :tmi.twitch.tv USERNOTICE #pondpal");
    await until(() => page.evaluate('document.querySelector("#labels .labelcard__av--pic .gift__avimg") !== null'));
    assert.equal(await page.evaluate('document.querySelector("#labels .gift__avimg")?.getAttribute("src")'), AVATARS.alice);
  } finally {
    await undo();
  }
});
