// Frills' anonymous counts and the numbers for the private stats page: what can be counted (and nothing else), what the Worker accepts, how an overlay opening is counted
// (with a one-way code, never the name), how the report is made from Cloudflare's rows, and that only the admin password opens it.

import test from "node:test";
import assert from "node:assert/strict";
import { EVENTS, downloadSourceOf, encodeEvent, labelsValid, loadOf, overlayOf, pageOf, parseEvent, platformOf, refOf, toDataPoint } from "../src/js/stats-events.js";
import { countOverlay, handleEvent, scramble } from "../worker/stats.mjs";
import { DATASETS, TARGETS, activeOverlays, checkRelays, fetchGsc, handlePublicStatus, parseRelayUrls, report, scorecard, summarize } from "../worker/stats-report.mjs";
import { handleAdmin } from "../worker/admin.mjs";
import { localDatabase } from "../scripts/lib/d1-sqlite.mjs";

const SITE = "https://frills.example";
const post = (body, { origin = SITE, headers = {} } = {}) => new Request(`${SITE}/api/e`, { method: "POST", headers: { ...(origin ? { origin } : {}), ...headers }, body });
const sink = () => ({ points: [], writeDataPoint(p) { this.points.push(p); } });

test("only the events and labels on the fixed lists can be counted, and an event survives the wire exactly", () => {
  assert.deepEqual(Object.keys(EVENTS), ["visit", "link_copied", "overlay_load", "plus_interest", "plus_prompt", "helper_download", "tiktok_transport"]);
  assert.equal(labelsValid("visit", "home", "tiktok"), true);
  assert.equal(labelsValid("visit", "home", "somewhere"), false, "a label that is not on the list");
  assert.equal(labelsValid("visit", "home"), false, "a visit needs where it came from");
  assert.equal(labelsValid("link_copied", "goal"), true);
  assert.equal(labelsValid("link_copied", "goal", "tiktok"), true);
  assert.equal(labelsValid("link_copied", "chat", "both"), true);
  assert.equal(labelsValid("link_copied", "goal", "x"), false, "only an allowed platform label");
  assert.equal(labelsValid("plus_interest", "remote_link"), true);
  assert.equal(labelsValid("plus_interest", "remote_link", "editor"), true);
  assert.equal(labelsValid("plus_interest", "unknown_feature"), false);
  assert.equal(labelsValid("plus_prompt", "action_limit", "shown"), true);
  assert.equal(labelsValid("plus_prompt", "checkout", "clicked"), true);
  assert.equal(labelsValid("plus_prompt", "action_limit"), false, "a prompt needs to say whether it was seen or clicked");
  assert.equal(labelsValid("plus_prompt", "action_limit", "paid"), false, "only seen or clicked: payment is known by the server, not counted here");
  assert.equal(labelsValid("plus_prompt", "somewhere_else", "shown"), false);
  assert.equal(labelsValid("overlay_load", "chat", "live"), true);
  assert.equal(labelsValid("helper_download", "win_exe", "site"), true);
  assert.equal(labelsValid("helper_download", "ms_store", "tiktok"), true);
  assert.equal(labelsValid("helper_download", "source_repo"), true);
  assert.equal(labelsValid("helper_download", "evil.exe", "site"), false);
  assert.equal(labelsValid("tiktok_transport", "helper", "editor"), true);
  assert.equal(labelsValid("tiktok_transport", "relay"), true);
  assert.equal(labelsValid("tiktok_transport", "plus_relay", "actions"), true);
  assert.equal(labelsValid("tiktok_transport", "bogus", "editor"), false);
  assert.equal(labelsValid("nothing", "a", ""), false);
  for (const [event, first, second] of [["visit", "editor", "reddit"], ["link_copied", "songs", ""], ["link_copied", "chat", "tiktok"], ["plus_interest", "remote_link", "editor"], ["plus_prompt", "vts_locked", "shown"], ["helper_download", "source_repo", "site"], ["helper_download", "ms_store", "tiktok"]]) assert.deepEqual(parseEvent(encodeEvent(event, first, second)), { event, first, second });
  for (const bad of ["", "not json", "[]", "null", '{"e":"visit","a":"home","b":"tiktok","c":"extra"}', '{"e":"visit","a":1}', '{"e":"visit","a":"home","b":5}', '{"e":"visit","a":"home","b":"<script>"}']) assert.equal(parseEvent(bad), null, bad);
  assert.deepEqual(toDataPoint({ event: "visit", first: "home", second: "tiktok" }), { indexes: ["visit"], blobs: ["visit", "home", "tiktok", ""], doubles: [1] });
});

test("a page is grouped, an editor is named, an overlay is told apart, the platform of a link is read, and where a visit came from is a coarse group (a label in the link wins)", () => {
  assert.deepEqual(["/", "/editor/", "/overlays/faq/", "/jar/", "/goal/", "/gifters/", "/labels/", "/tts/", "/matcha/alerts/", "/guides/obs/", "/looks/frog-pond/", "/changelog/", "/privacy/"].map(pageOf), ["home", "editor", "overlays", "jar", "goal", "gifters", "labels", "tts", "matcha", "guides", "guides", "other", "other"]);
  assert.deepEqual(["/editor/", "/alerts/", "/jar/", "/gifters/", "/labels/", "/tts/", "/matcha/alerts/", "/matcha/", "/songs/", "/guides/obs/", "/"].map(overlayOf), ["chat", "alerts", "jar", "gifters", "labels", "tts", "alerts", "matcha", "songs", "", ""]);
  assert.deepEqual(["/overlay/", "/overlay", "/overlay/alerts/", "/overlay/jar/", "/overlay/gifters/", "/overlay/labels/", "/overlay/goal", "/overlay/tts/", "/overlay/nope/", "/overlay/layout/", "/editor/"].map(loadOf), ["chat", "chat", "alerts", "jar", "gifters", "labels", "goal", "tts", "", "", ""]);
  assert.deepEqual(["/actions/", "/gallery/", "/wheel/", "/matcha/gallery/"].map(pageOf), ["actions", "gallery", "wheel", "matcha"], "the Actions, Gift Gallery and Wheel editors are named, not lumped in with the rest");
  assert.deepEqual(["/actions/", "/gallery/", "/wheel/", "/matcha/gallery/"].map(overlayOf), ["actions", "gallery", "wheel", "matcha"], "and a link copied there is counted");
  assert.deepEqual(["/overlay/actions/", "/overlay/gallery/", "/overlay/wheel/"].map(loadOf), ["actions", "gallery", "wheel"], "and so is each of their overlays opening");
  assert.equal(platformOf("https://frills.example/overlay/?channel=pond.pal&platform=tiktok"), "tiktok");
  assert.equal(platformOf("https://frills.example/overlay/?channel=pond_pal&platform=twitch"), "twitch");
  assert.equal(platformOf("https://frills.example/overlay/?tiktok=pond.pal&twitch=pond_pal"), "both");
  assert.equal(platformOf(""), "");
  const host = "frills.example";
  assert.equal(refOf("", host), "direct");
  assert.equal(refOf("https://frills.example/editor/", host), "direct", "from this site itself is not a source");
  assert.equal(refOf("https://www.tiktok.com/@x", host), "tiktok");
  assert.equal(refOf("https://old.reddit.com/r/y", host), "reddit");
  assert.equal(refOf("https://www.google.com/", host), "search");
  assert.equal(refOf("https://discord.com/channels/1", host), "discord");
  assert.equal(refOf("https://example.org/", host), "other");
  assert.equal(refOf("https://example.org/", host, "ad2"), "ad2", "a ?ref= label we put in a link wins");
  assert.equal(refOf("https://www.tiktok.com/", host, "bio"), "bio");
  assert.equal(refOf("https://www.tiktok.com/", host, "evil"), "tiktok", "a label that is not ours is ignored");
  for (const tag of ["yt1", "YT2", "ytshorts", "youtube-desc", "shorts"]) assert.equal(refOf("", host, tag), "youtube", `?ref=${tag} counts as YouTube`);
  for (const tag of ["tt", "tiktokbio", "TikTok"]) assert.equal(refOf("", host, tag), "tiktok", `?ref=${tag} counts as TikTok`);
  assert.equal(refOf("", host, "discord-server"), "discord");
  assert.equal(refOf("", host, "other"), "direct", "other is never a label we put in a link");
  assert.equal(downloadSourceOf("", host, "yt9"), "youtube");
  assert.equal(downloadSourceOf("https://frills.example/guides/tiktok/", host), "site");
  assert.equal(downloadSourceOf("", host), "direct");
  assert.equal(downloadSourceOf("https://www.youtube.com/watch?v=1", host), "youtube");
  assert.equal(downloadSourceOf("https://frills.example/guides/tiktok/", host, "bio"), "bio");
});

test("the Worker takes only a same-site POST of one allowed event, says whether it was stored, and refuses an overlay opening from a browser", async () => {
  const s = sink();
  const ok = await handleEvent(post('{"e":"visit","a":"home","b":"tiktok"}'), { EVENTS: s });
  assert.deepEqual([ok.status, ok.headers.get("x-counted")], [204, "yes"]);
  assert.deepEqual(s.points, [{ indexes: ["visit"], blobs: ["visit", "home", "tiktok", ""], doubles: [1] }]);
  const dropped = await handleEvent(post('{"e":"link_copied","a":"chat"}'), {});
  assert.deepEqual([dropped.status, dropped.headers.get("x-counted")], [204, "no"], "with no dataset it is checked and dropped, and says so");
  assert.equal((await handleEvent(new Request(`${SITE}/api/e`), { EVENTS: s })).status, 405);
  assert.equal((await handleEvent(post("{}", { origin: "https://evil.example" }), { EVENTS: s })).status, 403);
  assert.equal((await handleEvent(post("{}", { origin: "" }), { EVENTS: s })).status, 403, "no Origin: not one of our pages");
  assert.equal((await handleEvent(post('{"e":"visit","a":"x","b":"y"}'), { EVENTS: s })).status, 400);
  assert.equal((await handleEvent(post('{"e":"overlay_load","a":"chat","b":"live"}'), { EVENTS: s })).status, 400, "only the Worker counts an overlay opening");
  assert.equal((await handleEvent(post('{"e":"helper_download","a":"win_exe","b":"site"}'), { EVENTS: s })).status, 400, "only the Worker counts direct .exe downloads");
  assert.equal((await handleEvent(post('{"e":"helper_download","a":"sha256","b":"site"}'), { EVENTS: s })).status, 400, "only the Worker counts direct .sha256 downloads");
  assert.equal((await handleEvent(post('{"e":"helper_download","a":"source_repo","b":"site"}'), { EVENTS: s })).status, 204, "outbound GitHub/Store helper clicks are accepted from same-origin pages");
  assert.equal((await handleEvent(post("x".repeat(300)), { EVENTS: s })).status, 413);
  assert.equal(s.points.length, 2, "only the valid visit and outbound source_repo click were stored");
  const broken = { writeDataPoint() { throw new Error("down"); } };
  assert.equal((await handleEvent(post('{"e":"visit","a":"home","b":"direct"}'), { EVENTS: broken })).status, 204, "a counter that fails is no error for the page");
});

test("an overlay opening is counted and the page still comes back: the kind, real or practice, and a one-way code of the account that is not the name", async () => {
  const served = [];
  const assets = { fetch: async (request) => { served.push(new URL(request.url).pathname); return new Response("page"); } };
  const open = async (path, env = {}, headers = {}) => countOverlay(new Request(`${SITE}${path}`, { headers }), { ASSETS: assets, ...env });
  const s = sink();
  const env = { EVENTS: s, STATS_SALT: "pepper" };
  const res = await open("/overlay/alerts/?channel=Pond.Pal&platform=tiktok", env);
  assert.equal(await res.text(), "page", "the page is handed on as before");
  const point = s.points[0];
  assert.deepEqual(point.blobs.slice(0, 3), ["overlay_load", "alerts", "live"]);
  assert.match(point.blobs[3], /^[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(point).toLowerCase().includes("pond"), "the name is nowhere in what is written");
  assert.equal(point.blobs[3], await scramble("pepper", "tiktok:pond.pal"), "the same account always gives the same code (any capitals)");
  await open("/overlay/goal/?channel=pond.pal&platform=tiktok", env);
  assert.equal(s.points[1].blobs[3], point.blobs[3], "and the same code on another overlay, so one streamer counts once");
  await open("/overlay/?channel=pond.pal&platform=twitch", env);
  assert.notEqual(s.points[2].blobs[3], point.blobs[3], "a Twitch channel of that name is a different account");
  await open("/overlay/?tiktok=pond.pal&twitch=other", env);
  assert.equal(s.points[3].blobs[3], point.blobs[3], "both at once counts by the TikTok name");
  assert.notEqual(point.blobs[3], await scramble("another salt", "tiktok:pond.pal"), "the secret salt is part of it");
  await open("/overlay/songs/?demo=1&channel=pond.pal", env);
  assert.deepEqual(s.points[4].blobs, ["overlay_load", "songs", "demo", ""], "a practice overlay has no code, and is counted apart");
  await open("/overlay/likers/", env);
  assert.deepEqual(s.points[5].blobs.slice(0, 3), ["overlay_load", "likers", "demo"], "no account named: counted as practice");
  const before = s.points.length;
  await open("/overlay/alerts/?channel=pond.pal", { EVENTS: s });
  assert.deepEqual(s.points[before].blobs, ["overlay_load", "alerts", "live", ""], "without the salt the opening is counted but no code is made");
  await open("/overlay/alerts/?channel=pond.pal", env, { "sec-gpc": "1" });
  await open("/overlay/alerts/?channel=pond.pal", env, { dnt: "1" });
  assert.equal(s.points.length, before + 1, "Global Privacy Control and Do Not Track mean nothing is counted");
  await open("/overlay/nope/?channel=x", env);
  assert.equal(s.points.length, before + 1, "not an overlay page: not counted");
  const list = served.length;
  await open("/overlay/alerts/?channel=x", { EVENTS: { writeDataPoint() { throw new Error("down"); } } });
  assert.equal(served.length, list + 1, "a counter that fails still lets the overlay open");
  await open("/overlay/actions/?channel=pond.pal&platform=tiktok", env);
  assert.deepEqual(s.points.at(-1).blobs.slice(0, 3), ["overlay_load", "actions", "live"], "the Actions overlay is counted like the others");
  const counted = s.points.length;
  const pages = { fetch: async (request) => (new URL(request.url).pathname === "/overlay/chat/" ? new Response("nothing here", { status: 404 }) : new Response(null, { status: 307, headers: { location: "/overlay/jar/" } })) };
  const missing = await countOverlay(new Request(`${SITE}/overlay/chat/?channel=pond.pal`), { ...env, ASSETS: pages });
  const moved = await countOverlay(new Request(`${SITE}/overlay/jar?channel=pond.pal`), { ...env, ASSETS: pages });
  assert.deepEqual([missing.status, moved.status], [404, 307], "the answer is handed on as it was");
  assert.equal(s.points.length, counted, "an address with no page behind it, and a redirect to the real one, are not openings");
});

const T = Date.UTC(2026, 10, 12, 15, 0, 0); // a Thursday afternoon, 12 November 2026
const day = (age) => new Date(Date.UTC(2026, 10, 12) - age * 86400000).toISOString().slice(0, 19).replace("T", " ");
const row = (ev, a, b, age, n) => ({ ev, a, b, d: day(age), n });

test("the report: visits, copies and overlays this week against the week before, where visits came from, and the other counts by name", () => {
  const s = summarize([
    row("visit", "home", "tiktok", 0, 10), row("visit", "editor", "reddit", 2, 5), row("visit", "home", "tiktok", 8, 6),
    row("link_copied", "chat", "tiktok", 1, 3), row("link_copied", "chat", "twitch", 1, 1), row("link_copied", "goal", "", 9, 8),
    row("overlay_load", "chat", "live", 3, 7), row("overlay_load", "chat", "demo", 3, 50), row("overlay_load", "alerts", "live", 10, 2),
    row("plus_interest", "remote_link", "editor", 2, 5),
    row("plus_prompt", "action_limit", "shown", 1, 20), row("plus_prompt", "action_limit", "clicked", 1, 4), row("plus_prompt", "editor_tip", "shown", 9, 30), row("plus_prompt", "checkout", "clicked", 2, 3),
    row("helper_download", "win_exe", "site", 0, 4), row("helper_download", "win_exe", "tiktok", 2, 6), row("helper_download", "ms_store", "youtube", 8, 5), row("helper_download", "sha256", "site", 1, 3), row("helper_download", "source_repo", "site", 2, 2),
    row("pro_click", "footer", "", 4, 3), row("visit", "home", "tiktok", 40, 99), // (older than 28 days: ignored)
  ], T);
  assert.deepEqual([s.visits.today, s.visits.yesterday, s.visits.week, s.visits.before, s.visits.total], [10, 0, 15, 6, 21]);
  assert.deepEqual(s.visits.sources, [{ label: "tiktok", n: 16 }, { label: "reddit", n: 5 }]);
  assert.deepEqual(s.visits.sourcesWeek, [{ label: "tiktok", n: 10 }, { label: "reddit", n: 5 }]);
  assert.deepEqual(s.visits.pages, [{ label: "home", n: 16 }, { label: "editor", n: 5 }]);
  assert.equal(s.visits.perDay.length, 28);
  assert.deepEqual(s.visits.perDay.at(-1), { day: "2026-11-12", n: 10 });
  assert.deepEqual([s.copies.today, s.copies.yesterday, s.copies.week, s.copies.before], [0, 4, 4, 8]);
  assert.deepEqual(s.copies.byPlatform, [{ label: "tiktok", n: 3 }, { label: "twitch", n: 1 }]);
  assert.deepEqual([s.loads.live.week, s.loads.live.before, s.loads.demo.week], [7, 2, 50], "practice openings are counted apart from real ones");
  assert.deepEqual(s.loads.byKind, [{ label: "chat", n: 7 }, { label: "alerts", n: 2 }]);
  assert.deepEqual(s.plus.byFeature, [{ label: "remote_link", n: 5 }]);
  assert.deepEqual(s.prompts.shown, [{ label: "editor_tip", n: 30 }, { label: "action_limit", n: 20 }]);
  assert.deepEqual(s.prompts.shownWeek, [{ label: "action_limit", n: 20 }], "the editor tip was seen 9 days ago, so it is not in the week");
  assert.deepEqual(s.prompts.clicked, [{ label: "action_limit", n: 4 }, { label: "checkout", n: 3 }]);
  assert.deepEqual([s.prompts.shownTotal, s.prompts.clickedTotal], [50, 7]);
  assert.equal(Math.round(s.funnel.week.copyRate * 100), 27);
  assert.deepEqual([s.helper.today, s.helper.yesterday, s.helper.week, s.helper.before, s.helper.total], [4, 0, 10, 5, 15], "helper downloads count win_exe + ms_store installs");
  assert.equal(s.helper.perDay.length, 28);
  assert.deepEqual(s.helper.perDay.at(-1), { day: "2026-11-12", n: 4 });
  assert.equal(s.helper.sha256.total, 3);
  assert.equal(s.helper.sourceClicks.total, 2);
  assert.deepEqual(s.helper.byKind, [{ label: "win_exe", n: 10 }, { label: "ms_store", n: 5 }, { label: "sha256", n: 3 }, { label: "source_repo", n: 2 }]);
  assert.deepEqual(s.helper.bySource, [{ label: "tiktok", n: 6 }, { label: "youtube", n: 5 }, { label: "site", n: 4 }]);
  assert.deepEqual(s.others, [{ label: "pro_click", n: 3 }], "plus_prompt and helper_download are known events, so neither is listed under other counts");
});

test("different overlays this week, how many came back from the week before, and the scorecard for Frills Plus", () => {
  const ids = [["a", 0], ["b", 1], ["c", 3], ["a", 2], ["a", 8], ["b", 9], ["d", 12], ["e", 20]].map(([id, age]) => ({ id, d: day(age) }));
  const a = activeOverlays(ids, T);
  assert.deepEqual([a.today, a.week, a.before, a.month, a.returning], [1, 3, 3, 5, 2], "a today; a, b, c this week; a, b, d the week before; two of the three are back");
  assert.equal(Math.round(a.returningRate * 100), 67);
  assert.equal(activeOverlays([], T).returningRate, null, "no earlier week yet");
  const card = scorecard({ copies: { week: 120 } }, { week: 60, returningRate: 0.3 });
  assert.deepEqual(card.map((r) => [r.id, r.ok]), [["overlays", true], ["returning", false], ["copies", true]]);
  assert.equal(card[1].value, "30%");
  assert.equal(scorecard({ copies: { week: 1 } }, { week: 0, returningRate: null })[1].value, "no earlier week yet");
  assert.deepEqual(TARGETS, { overlays: 50, returningRate: 0.4, copies: 100 });
});

test("the report asks Cloudflare for both sites with the owner's token, checks relay health, and one site failing does not hide the other", async () => {
  assert.deepEqual(await report({}, { now: T }), { ok: false, error: "not_set" });
  const asked = [];
  const cloudflare = async (url, init = {}) => {
    if (url.startsWith("https://relay.")) {
      return Response.json({ ok: true, name: "frills-relay", version: "0.5.9", free: 24, level: "ok", slots: { used: 6, max: 30, waiting: 0 }, uptimeS: 3600 });
    }
    asked.push({ url, token: init.headers?.authorization, query: init.body });
    if (init.body.includes(DATASETS.valwidgets)) return new Response("nope", { status: 400 });
    if (init.body.includes("blob4 AS id")) return Response.json({ data: [{ id: "a", d: day(0) }] });
    return Response.json({ data: [row("visit", "home", "tiktok", 0, 3), row("link_copied", "chat", "", 0, 1)] });
  };
  const out = await report({ CF_ACCOUNT_ID: "acct", CF_API_TOKEN: "tok" }, { now: T, fetchImpl: cloudflare });
  assert.equal(out.ok, true);
  assert.equal(out.frills.visits.week, 3);
  assert.equal(out.frills.active.week, 1);
  assert.equal(out.frills.scorecard.length, 3);
  assert.equal(out.relays.length, 1);
  assert.equal(out.relays[0].ok, true);
  assert.equal(out.relays[0].free, 24);
  assert.equal(out.gsc.configured, false);
  assert.deepEqual(out.valwidgets, { error: "unreadable", status: 400 }, "Tally's counts could not be read: said so, and Frills' still show");
  assert.ok(asked.every((q) => q.token === "Bearer tok" && q.url === "https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql"));
  assert.ok(asked.some((q) => q.query.includes(`FROM ${DATASETS.frills}`)) && asked.some((q) => q.query.includes(`FROM ${DATASETS.valwidgets}`)));
});

test("multi-relay status check and Google Search Console integration", async () => {
  assert.deepEqual(parseRelayUrls({ RELAY_URLS: "https://relay.valwidgets.live/, https://relay2.valwidgets.live " }), ["https://relay.valwidgets.live", "https://relay2.valwidgets.live"]);
  const relays = await checkRelays(
    { RELAY_URLS: "https://relay1.example,https://relay2.example" },
    {
      fetchImpl: async (url) => {
        if (url.startsWith("https://relay1.example")) return Response.json({ ok: true, version: "0.5.9", slots: { used: 10, max: 30, waiting: 2 } });
        return new Response("down", { status: 502 });
      },
    },
  );
  assert.equal(relays.length, 2);
  assert.deepEqual([relays[0].ok, relays[0].free, relays[0].slots.waiting], [true, 20, 2]);
  assert.deepEqual([relays[1].ok, relays[1].level], [false, "down"]);

  const gsc = await fetchGsc(
    { GSC_CLIENT_ID: "id", GSC_CLIENT_SECRET: "sec", GSC_REFRESH_TOKEN: "ref" },
    {
      now: T,
      fetchImpl: async (url, init) => {
        if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "gsc-tok" });
        const body = JSON.parse(init.body);
        if (body.dimensions?.[0] === "query") return Response.json({ rows: [{ keys: ["free tiktok overlay"], clicks: 12, impressions: 150, ctr: 0.08, position: 4.2 }] });
        if (body.dimensions?.[0] === "country") return Response.json({ rows: [{ keys: ["usa"], clicks: 8, impressions: 90, ctr: 0.088, position: 3.9 }] });
        return Response.json({ rows: [{ clicks: 25, impressions: 400, ctr: 0.0625, position: 5.1 }] });
      },
    },
  );
  assert.equal(gsc.configured, true);
  assert.equal(gsc.month.clicks, 25);
  assert.equal(gsc.queries[0].key, "free tiktok overlay");
  assert.equal(gsc.countries[0].key, "usa");
});

test("the stats come only through the admin password: none without it, none with a wrong one, and the report with the right one", async () => {
  const env = { DB: localDatabase(":memory:"), ADMIN_KEY: "k".repeat(16) };
  const get = (key) => handleAdmin(new Request(`${SITE}/api/admin/stats`, { headers: key ? { authorization: `Bearer ${key}` } : {} }), env, { now: T });
  assert.equal((await get("")).status, 401);
  assert.equal((await get("wrong-password-here")).status, 401);
  const ok = await get("k".repeat(16));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: false, error: "not_set" }, "right password, no Cloudflare secrets yet: it says so");
  const post = await handleAdmin(new Request(`${SITE}/api/admin/stats`, { method: "POST", headers: { authorization: `Bearer ${"k".repeat(16)}`, origin: SITE } }), env);
  assert.equal(post.status, 405);
});

test("public /api/status probes relays cleanly and strips owner/private fields", async () => {
  const res = await handlePublicStatus(
    new Request(`${SITE}/api/status`),
    { RELAY_OWNER_KEY: "secret-owner-key", RELAY_URLS: "https://relay.valwidgets.live,https://plus-relay.valwidgets.live" },
    {
      now: T,
      fetchImpl: async (url) => {
        if (url.includes("plus-relay.")) return Response.json({ ok: true, version: "0.6.0", slots: { used: 2, max: 100, waiting: 0 }, uptimeS: 7200, signing: { busy: false, busyRecently: 0, pool: { activeSlot: 1 } }, roster: { accounts: [{ user: "hidden" }] } });
        return Response.json({ ok: true, version: "0.6.0", slots: { used: 10, max: 30, waiting: 1 }, uptimeS: 3600, signing: { busy: false, busyRecently: 0, quota: { rooms: { source: "euler", used: 81, cap: 100, remaining: 19, available: 19, exhausted: false, resetAt: null } } }, device: { cores: 4 } });
      },
    },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.relays.length, 2);
  assert.equal(body.relays[0].free, 20);
  assert.equal(body.relays[0].rooms.used, 81);
  assert.equal(body.relays[0].rooms.cap, 100);
  assert.equal(body.relays[0].rooms.available, 19);
  assert.equal(body.relays[0].rooms.source, "euler", "where the room count comes from is passed on");
  assert.equal(body.relays[1].free, 98);
  assert.equal("rooms" in body.relays[1], false);
  assert.equal("roster" in body.relays[1], false);
  assert.equal("device" in body.relays[0], false);
  assert.equal("pool" in (body.relays[1].signing ?? {}), false);
});
