// Unit tests for Twitch profile pictures: Worker endpoint (/api/twitch/avatars), client resolver/batcher,
// and Rotating Highlights Twitch avatar preservation. Run with: node --test test/twitch-avatars.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { handleTwitchAvatars, parseLogins, safeTwitchAvatar, MAX_LOGINS } from "../worker/twitch-avatars.mjs";
import worker from "../worker/index.mjs";
import { cleanTwitchLogin, createTwitchAvatarClient, isTwitchAvatarUrl, resolveTwitchEventAvatar } from "../src/js/twitch-avatars.js";
import { LABELS, LabelBoard } from "../src/js/labels.js";

function memoryCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const hit = store.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      store.set(req.url, res.clone());
    },
  };
}

const PIC = (name) => `https://static-cdn.jtvnw.net/jtv_user_pictures/${name}-profile_image-300x300.png`;

// ── Worker: parseLogins & validation ────────────────────────────────────────────────────────────────────────────────

test("parseLogins cleans, deduplicates, skips anonymous nicks, and caps at MAX_LOGINS", () => {
  const sp = new URLSearchParams("logins=Alice,bob,ALICE,bad name,ananonymousgifter,justinfan12345,_ok_9&login=carol");
  assert.deepEqual(parseLogins(sp), ["_ok_9", "alice", "bob", "carol"]);
  const many = Array.from({ length: 80 }, (_, i) => `user_${i}`).join(",");
  assert.equal(parseLogins(new URLSearchParams(`logins=${many}`)).length, MAX_LOGINS);
  assert.equal(safeTwitchAvatar(PIC("alice")), PIC("alice"));
  assert.equal(safeTwitchAvatar("https://evil.example/a.png"), "");
  assert.equal(safeTwitchAvatar("javascript:alert(1)"), "");
});

test("handleTwitchAvatars rejects non-GET and gracefully returns empty map when unconfigured or empty", async () => {
  const post = await handleTwitchAvatars(new Request("https://frills.example/api/twitch/avatars?logins=alice", { method: "POST" }), {});
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET");

  const unconfigured = await handleTwitchAvatars(new Request("https://frills.example/api/twitch/avatars?logins=alice"), {});
  assert.equal(unconfigured.status, 200);
  assert.equal(unconfigured.headers.get("cache-control"), "no-store");
  assert.deepEqual(await unconfigured.json(), { ok: true, avatars: {} });

  const empty = await handleTwitchAvatars(
    new Request("https://frills.example/api/twitch/avatars?logins=justinfan999,bad!"),
    { TWITCH_CLIENT_ID: "cid", TWITCH_CLIENT_SECRET: "sec" },
  );
  assert.deepEqual(await empty.json(), { ok: true, avatars: {} });
});

test("handleTwitchAvatars fetches App Access Token once, batches Helix /users, caches per login, and strips unsafe URLs", async () => {
  const calls = { token: 0, helix: [] };
  const cache = memoryCache();
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const tokenState = { clientId: "", token: "", expiresAt: 0, pending: null };
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith("https://id.twitch.tv/oauth2/token")) {
      calls.token += 1;
      assert.equal(init.method, "POST");
      return new Response(JSON.stringify({ access_token: "app_tok_1", expires_in: 3600 }), { status: 200 });
    }
    calls.helix.push(String(url));
    assert.equal(init.headers.Authorization, "Bearer app_tok_1");
    assert.equal(init.headers["Client-Id"], "cid");
    return new Response(JSON.stringify({
      data: [
        { login: "alice", profile_image_url: PIC("alice") },
        { login: "spoofed", profile_image_url: "https://evil.example/pic.png" },
      ],
    }), { status: 200 });
  };
  const env = { TWITCH_CLIENT_ID: "cid", TWITCH_CLIENT_SECRET: "sec" };

  // First call: alice (hit), spoofed (unsafe URL -> dropped), ghost (not found -> negative cached)
  const r1 = await handleTwitchAvatars(
    new Request("https://frills.example/api/twitch/avatars?logins=alice,spoofed,ghost"),
    env,
    { fetchImpl, cache, ctx, now: () => 1000, tokenState },
  );
  await Promise.all(pending.splice(0));
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("cache-control"), "public, max-age=1800");
  assert.deepEqual(await r1.json(), { ok: true, avatars: { alice: PIC("alice") } });
  assert.equal(calls.token, 1);
  assert.equal(calls.helix.length, 1);

  // Second call: alice + ghost are BOTH edge-cached -> zero Helix calls!
  const r2 = await handleTwitchAvatars(
    new Request("https://frills.example/api/twitch/avatars?logins=alice,ghost"),
    env,
    { fetchImpl, cache, ctx, now: () => 2000, tokenState },
  );
  assert.deepEqual(await r2.json(), { ok: true, avatars: { alice: PIC("alice") } });
  assert.equal(calls.helix.length, 1, "per-login edge cache satisfied both hit and negative cache");

  // Third call: alice (cached) + bob (miss) -> Helix asks ONLY for bob, reuses App Token!
  const fetchBob = async (url) => {
    calls.helix.push(String(url));
    return new Response(JSON.stringify({ data: [{ login: "bob", profile_image_url: PIC("bob") }] }), { status: 200 });
  };
  const r3 = await handleTwitchAvatars(
    new Request("https://frills.example/api/twitch/avatars?logins=alice,bob"),
    env,
    { fetchImpl: fetchBob, cache, ctx, now: () => 3000, tokenState },
  );
  await Promise.all(pending.splice(0));
  assert.deepEqual(await r3.json(), { ok: true, avatars: { alice: PIC("alice"), bob: PIC("bob") } });
  assert.equal(calls.token, 1, "warm App Access Token reused");
  assert.match(calls.helix[1], /login=bob$/);
  assert.doesNotMatch(calls.helix[1], /login=alice/);
});

test("handleTwitchAvatars refreshes token once on Helix 401 and does not poison cache on Helix 429", async () => {
  const cache = memoryCache();
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const tokenState = { clientId: "cid", token: "stale_tok", expiresAt: 99999999, pending: null };
  let step = 0;
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith("https://id.twitch.tv/oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "fresh_tok", expires_in: 3600 }), { status: 200 });
    }
    step += 1;
    if (step === 1) {
      assert.equal(init.headers.Authorization, "Bearer stale_tok");
      return new Response("unauthorized", { status: 401 });
    }
    assert.equal(init.headers.Authorization, "Bearer fresh_tok");
    return new Response(JSON.stringify({ data: [{ login: "alice", profile_image_url: PIC("alice") }] }), { status: 200 });
  };
  const env = { TWITCH_CLIENT_ID: "cid", TWITCH_CLIENT_SECRET: "sec" };
  const res = await handleTwitchAvatars(
    new Request("https://frills.example/api/twitch/avatars?logins=alice"),
    env,
    { fetchImpl, cache, ctx, now: () => 1000, tokenState },
  );
  await Promise.all(pending.splice(0));
  assert.deepEqual(await res.json(), { ok: true, avatars: { alice: PIC("alice") } });
  assert.equal(step, 2);

  // When Helix rate-limits (429) on bob, alice still returns from edge cache, response is no-store, and bob is NOT negative-cached.
  const rateLimited = await handleTwitchAvatars(
    new Request("https://frills.example/api/twitch/avatars?logins=alice,bob"),
    env,
    { fetchImpl: async () => new Response("rate limited", { status: 429 }), cache, ctx, now: () => 2000, tokenState },
  );
  await Promise.all(pending.splice(0));
  assert.equal(rateLimited.status, 200);
  assert.equal(rateLimited.headers.get("cache-control"), "no-store");
  assert.deepEqual(await rateLimited.json(), { ok: true, avatars: { alice: PIC("alice") } });
  assert.equal(cache.store.has("https://twitch-avatars.cache.invalid/v1/bob"), false, "429 must not negative-cache bob");
});

test("worker/index.mjs routes /api/twitch/avatars cleanly for free visitors", async () => {
  const res = await worker.fetch(
    new Request("https://frills.example/api/twitch/avatars?logins=alice"),
    { ASSETS: { fetch: async () => new Response("asset") } },
    { waitUntil() {} },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, avatars: {} });
});

// ── Client: cleanTwitchLogin, isTwitchAvatarUrl, batching, resolveTwitchEventAvatar ─────────────────────────────────

test("cleanTwitchLogin & isTwitchAvatarUrl enforce strict Twitch login and CDN rules", () => {
  assert.equal(cleanTwitchLogin("twitch:Alice_99"), "alice_99");
  assert.equal(cleanTwitchLogin("  Bob "), "bob");
  assert.equal(cleanTwitchLogin("ananonymousgifter"), "");
  assert.equal(cleanTwitchLogin("justinfan88123"), "");
  assert.equal(cleanTwitchLogin("Pond Pal"), "");

  assert.equal(isTwitchAvatarUrl(PIC("alice")), true);
  assert.equal(isTwitchAvatarUrl("https://static-cdn.jtvnw.net@evil.com/x.png"), false);
  assert.equal(isTwitchAvatarUrl("http://static-cdn.jtvnw.net/x.png"), false);
  assert.equal(isTwitchAvatarUrl("https://cdn.other.com/x.png"), false);
});

test("createTwitchAvatarClient micro-batches rapid lookups, deduplicates in-flight users, and caches hits/misses", async () => {
  const requests = [];
  const client = createTwitchAvatarClient({
    batchMs: 15,
    fetchImpl: async (url) => {
      requests.push(String(url));
      return {
        ok: true,
        async json() {
          return { ok: true, avatars: { alice: PIC("alice"), bob: PIC("bob"), evil: "https://evil.example/x.png" } };
        },
      };
    },
  });

  const [a1, a2, b, ghost, evil] = await Promise.all([
    client.lookup("twitch:alice"),
    client.lookup("alice"),
    client.lookup("bob"),
    client.lookup("ghost"),
    client.lookup("evil"),
  ]);
  assert.equal(requests.length, 1, "all rapid lookups combined into one HTTP request");
  assert.equal(a1, PIC("alice"));
  assert.equal(a2, PIC("alice"));
  assert.equal(b, PIC("bob"));
  assert.equal(ghost, "");
  assert.equal(evil, "", "untrusted URL stripped client-side too");
  assert.equal(client.peek("alice"), PIC("alice"));
  assert.equal(client.peek("ghost"), "");
  assert.equal(await client.lookup("alice"), PIC("alice"));
  assert.equal(requests.length, 1, "cached hit makes no extra request");
});

test("resolveTwitchEventAvatar returns fast hits before alert entry, and invokes onLate for slow lookups", async () => {
  // Fast path
  const fastClient = createTwitchAvatarClient({
    fetchImpl: async () => ({
      ok: true,
      async json() { return { ok: true, avatars: { raider: PIC("raider") } }; },
    }),
  });
  const enriched = await resolveTwitchEventAvatar(
    { kind: "raid", id: "r1", user: "raider", name: "Raider", avatar: "", count: 50 },
    { client: fastClient, waitMs: 300 },
  );
  assert.equal(enriched.avatar, PIC("raider"));

  // Slow path: alert returns on time at waitMs, then onLate fires when fetch finishes
  let lateUrl = "";
  const slowClient = createTwitchAvatarClient({
    fetchImpl: async () => {
      await new Promise((r) => setTimeout(r, 80));
      return { ok: true, async json() { return { ok: true, avatars: { slowuser: PIC("slowuser") } }; } };
    },
  });
  const onTime = await resolveTwitchEventAvatar(
    { kind: "sub", id: "s1", user: "slowuser", name: "SlowUser", avatar: "", count: 1 },
    { client: slowClient, waitMs: 15, onLate: (u) => { lateUrl = u; } },
  );
  assert.equal(onTime.avatar, "", "alert did not block past waitMs");
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(lateUrl, PIC("slowuser"), "onLate delivered the resolved photo");

  // Practice events and events that already carry a TikTok avatar are never fetched
  let fetched = 0;
  const guardClient = createTwitchAvatarClient({ fetchImpl: async () => { fetched += 1; return { ok: true, async json() { return { avatars: {} }; } }; } });
  await resolveTwitchEventAvatar({ kind: "sub", id: "practice-1", user: "alice", name: "Alice", avatar: "" }, { client: guardClient });
  await resolveTwitchEventAvatar({ kind: "gift", id: "g1", user: "alice", name: "Alice", avatar: "https://p16.tiktokcdn.com/a.jpg" }, { client: guardClient });
  assert.equal(fetched, 0);
});

test("LabelBoard preserves Twitch avatars on lastFollower, lastSub, lastBits, topSubGifter, topBitSender, and supports setAvatar", () => {
  const board = new LabelBoard(LABELS.defaults, { platform: "twitch" });
  board.add({ kind: "follow", user: "f1", name: "FollowOne", avatar: PIC("f1") });
  board.add({ kind: "sub", user: "s1", name: "SubOne", count: 3, resub: true, avatar: PIC("s1") });
  board.add({ kind: "bits", user: "b1", name: "BitKing", count: 500, avatar: "" });
  board.add({ kind: "subgift", user: "g1", name: "GiftQueen", count: 5, avatar: PIC("g1") });

  const byId = () => Object.fromEntries(board.cards().map((c) => [c.id, c.avatar]));
  assert.deepEqual(byId(), {
    lastFollower: PIC("f1"),
    lastSub: PIC("s1"),
    lastBits: "",
    topSubGifter: PIC("g1"),
    topBitSender: "",
  });

  // Late avatar fills BOTH lastBits and topBitSender for b1!
  assert.equal(board.setAvatar("b1", PIC("b1")), true);
  assert.equal(byId().lastBits, PIC("b1"));
  assert.equal(byId().topBitSender, PIC("b1"));
  board.stop();
});
