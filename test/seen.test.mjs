// "Check my setup", the Worker's part (worker/seen.mjs) over a real in-memory SQLite database with the real schema: an overlay opening is noted under a one-way code,
// never the name; the editor's question is answered from the last hour; and the privacy limits hold (Do Not Track, practice links, no salt, who may ask).
import test from "node:test";
import assert from "node:assert/strict";
import { SEEN, handleSeen, noteOverlaySeen, pruneSeen } from "../worker/seen.mjs";
import { countOverlay } from "../worker/stats.mjs";
import worker from "../worker/index.mjs";
import { localDatabase } from "../scripts/lib/d1-sqlite.mjs";

const SITE = "https://frills.example";
const fresh = (over = {}) => ({ DB: localDatabase(":memory:"), STATS_SALT: "pepper", ...over });
const ask = async (env, account, { now, headers = { "sec-fetch-site": "same-origin" }, ip = "1.1.1.1" } = {}) => {
  const res = await handleSeen(new Request(`${SITE}/api/seen?a=${encodeURIComponent(account)}`, { headers: { "cf-connecting-ip": ip, ...headers } }), env, { now });
  return { status: res.status, body: await res.json() };
};
const assets = { fetch: async () => new Response("<html></html>") };
const open = (env, path, headers = {}, ctx) => countOverlay(new Request(`${SITE}${path}`, { headers }), { ASSETS: assets, ...env }, ctx);

test("an overlay opening is noted under a one-way code, never the name, once per kind", async () => {
  const env = fresh();
  await open(env, "/overlay/?channel=Pond.Pal&platform=tiktok");
  await open(env, "/overlay/jar/?channel=pond.pal&platform=tiktok");
  await open(env, "/overlay/?channel=pond.pal&platform=tiktok"); // again: the same row moves on
  const rows = env.DB.raw.prepare("SELECT code, kind, at FROM overlay_seen ORDER BY kind").all();
  assert.deepEqual(rows.map((r) => r.kind), ["chat", "jar"]);
  assert.match(rows[0].code, /^[0-9a-f]{16}$/);
  assert.equal(rows[0].code, rows[1].code, "one account, one code");
  assert.ok(!JSON.stringify(env.DB.raw.prepare("SELECT * FROM overlay_seen").all()).includes("pond"), "the name is nowhere in the table");
});

test("nothing is noted for practice links, Do Not Track, Global Privacy Control, a missing salt or database, or a page that is not an overlay", async () => {
  const env = fresh();
  const count = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM overlay_seen").get().n;
  await open(env, "/overlay/?channel=pond.pal&demo=1");
  await open(env, "/overlay/?channel=pond.pal", { dnt: "1" });
  await open(env, "/overlay/?channel=pond.pal", { "sec-gpc": "1" });
  await open(env, "/overlay/?demo=1");
  await open(env, "/overlay/");
  await open(env, "/overlay/nothing/?channel=pond.pal");
  assert.equal(count(), 0);
  await open({ DB: env.DB }, "/overlay/?channel=pond.pal"); // no salt
  assert.equal(count(), 0);
  assert.equal(await noteOverlaySeen({ STATS_SALT: "x" }, "tiktok:pond.pal", "chat"), false, "no database: no note, no error");
  assert.equal(await noteOverlaySeen(env, "tiktok:bad name!", "chat"), false);
  assert.equal(await noteOverlaySeen(env, "tiktok:pond.pal", "nope"), false);
});

test("only a page that was really served counts as an opening: a missing page and a redirect do not, a \"not modified\" answer does", async () => {
  const env = fresh();
  const count = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM overlay_seen").get().n;
  const serve = (status, headers = {}) => ({ ASSETS: { fetch: async () => new Response(status === 304 ? null : "x", { status, headers }) } });
  const openWith = (answer, path) => countOverlay(new Request(`${SITE}${path}`), { ...env, ...answer });
  const missing = await openWith(serve(404), "/overlay/chat/?channel=pond.pal"); // chat lives at /overlay/, so this address has no page
  assert.equal(missing.status, 404, "the answer is handed on as it was");
  const moved = await openWith(serve(307, { location: "/overlay/jar/?channel=pond.pal" }), "/overlay/jar?channel=pond.pal");
  assert.equal(moved.status, 307);
  assert.equal(count(), 0, "neither is noted");
  await openWith(serve(304), "/overlay/goal/?channel=pond.pal");
  assert.equal(count(), 1, "OBS asking whether the page it has is still current is an opening");
  await openWith(serve(200), "/overlay/actions/?channel=pond.pal");
  await openWith(serve(200), "/overlay/gallery/?channel=pond.pal");
  await openWith(serve(200), "/overlay/wheel/?channel=pond.pal");
  assert.deepEqual(env.DB.raw.prepare("SELECT kind FROM overlay_seen ORDER BY kind").all().map((r) => r.kind), ["actions", "gallery", "goal", "wheel"], "the Actions, Gift Gallery and wheel overlays are counted too");
});

test("the note is made after the page is handed on when the Worker has a way to wait, and a failing database never stops a page", async () => {
  const env = fresh();
  const waits = [];
  const res = await open(env, "/overlay/?channel=pond.pal", {}, { waitUntil: (p) => waits.push(p) });
  assert.equal(res.status, 200);
  assert.equal(waits.length, 1, "handed to waitUntil, so the page does not wait for it");
  await Promise.all(waits);
  const broken = { ...fresh(), DB: { prepare() { throw new Error("database is down"); } } };
  const page = await open(broken, "/overlay/?channel=pond.pal");
  assert.equal(page.status, 200, "the overlay still opens");
});

test("the editor is told how long ago each overlay of the account opened, within the last hour only", async () => {
  const env = fresh();
  await noteOverlaySeen(env, "tiktok:pond.pal", "chat", 1_000_000);
  await noteOverlaySeen(env, "tiktok:pond.pal", "jar", 1_000_000 - 30 * 60 * 1000);
  await noteOverlaySeen(env, "tiktok:pond.pal", "goal", 1_000_000 - 90 * 60 * 1000); // too old to answer
  await noteOverlaySeen(env, "tiktok:someone.else", "alerts", 1_000_000);
  const now = 1_000_000 + 95 * 1000;
  const answer = await ask(env, "TikTok:Pond.Pal", { now });
  assert.deepEqual([answer.status, answer.body.ok, answer.body.enabled], [200, true, true]);
  assert.deepEqual(answer.body.seen, { chat: 95, jar: 30 * 60 + 95 }, "ages in seconds, the old one and the other account left out");
  assert.deepEqual((await ask(env, "twitch:pond.pal", { now })).body.seen, {}, "the same name on the other platform is another account");
});

test("who may ask, and what", async () => {
  const env = fresh();
  assert.equal((await ask(env, "tiktok:pond.pal", { headers: {} })).status, 403, "not from this site's own pages");
  assert.equal((await ask(env, "tiktok:pond.pal", { headers: { referer: `${SITE}/editor/` } })).status, 200, "a same-site referer is enough");
  assert.equal((await ask(env, "tiktok:pond.pal", { headers: { referer: "https://evil.example/x" } })).status, 403);
  for (const bad of ["", "pond.pal", "tiktok:", "tiktok:a", "tiktok:bad name", "youtube:pond", "tiktok:" + "a".repeat(80)]) assert.equal((await ask(env, bad)).status, 400, bad);
  const post = await handleSeen(new Request(`${SITE}/api/seen?a=tiktok:pond.pal`, { method: "POST", headers: { "sec-fetch-site": "same-origin" } }), env);
  assert.equal(post.status, 405);
  assert.deepEqual((await ask({ STATS_SALT: "pepper" }, "tiktok:pond.pal")).body, { ok: true, enabled: false, seen: {} }, "no database: says it cannot check");
  assert.equal((await ask({ DB: env.DB }, "tiktok:pond.pal")).body.enabled, false, "no salt: the same");
});

test("asking too often from one address is slowed down, and another address is not", async () => {
  const env = fresh();
  const now = 5_000_000;
  let last;
  for (let i = 0; i < SEEN.perMinute + 1; i++) last = await ask(env, "tiktok:pond.pal", { now: now + i, ip: "9.9.9.9" });
  assert.equal(last.status, 429);
  assert.equal((await ask(env, "tiktok:pond.pal", { now: now + 100, ip: "8.8.8.8" })).status, 200);
  assert.equal((await ask(env, "tiktok:pond.pal", { now: now + 61_000, ip: "9.9.9.9" })).status, 200, "a minute later it is fine again");
});

test("the daily clean-up deletes notes older than a day and keeps the rest; the route and the cron are wired", async () => {
  const env = fresh();
  const day = SEEN.keepMs;
  await noteOverlaySeen(env, "tiktok:old.one", "chat", 1000);
  await noteOverlaySeen(env, "tiktok:new.one", "chat", day + 5000);
  await pruneSeen(env, day + 10000);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM overlay_seen").get().n, 1);
  const res = await worker.fetch(new Request(`${SITE}/api/seen?a=tiktok:new.one`, { headers: { "sec-fetch-site": "same-origin", "cf-connecting-ip": "4.4.4.4" } }), { ...env, ASSETS: assets }, { waitUntil() {} });
  assert.equal(res.status, 200);
  // and the cron really runs it: a note from 1970 goes, one from just now stays
  const cron = fresh();
  await noteOverlaySeen(cron, "tiktok:stale.one", "chat", 1000);
  await noteOverlaySeen(cron, "tiktok:fresh.one", "chat", Date.now());
  const waits = [];
  await worker.scheduled({ cron: "17 3 * * *" }, cron, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(cron.DB.raw.prepare("SELECT COUNT(*) AS n FROM overlay_seen").get().n, 1);
});
