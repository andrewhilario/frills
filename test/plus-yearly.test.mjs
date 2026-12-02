// The yearly Frills Plus (worker/polar.mjs, worker/accounts.mjs, worker/account-routes.mjs, worker/admin.mjs), over a real in-memory SQLite database with the real schema.
// A yearly Plus is the same Plus billed once a year, as a second product on Polar. What these prove: the checkout opens the right product (and refuses a yearly one that is not set up),
// the payment notices of either product are accepted and any other product is not, and the AI voice allowance is still a MONTH's worth (Polar tells us only once a year, so the
// months in between are counted here): twelve allowances in a year, none for a monthly subscription, a VIP pass or a hand-added one, and a payment notice never gives one back early.

import test from "node:test";
import assert from "node:assert/strict";
import { COOKIE, handleAccount } from "../worker/account-routes.mjs";
import { handlePolarWebhook, polarConfig, polarYearlyReady } from "../worker/polar.mjs";
import { ALLOWANCE_MONTH_MS, getPlus, grantCompPlus, grantManualPlus, isYearlyPlus, listPlusAccounts } from "../worker/accounts.mjs";
import { handleAdmin, PLUS_PRICE_USD, PLUS_YEARLY_PRICE_USD } from "../worker/admin.mjs";
import { localDatabase } from "../scripts/lib/d1-sqlite.mjs";

const SITE = "https://frills.valwidgets.live";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const DAY = 86_400_000;
const SECRET_BYTES = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
const SECRET = "whsec_" + Buffer.from(SECRET_BYTES).toString("base64");
const MONTHLY = "prod_monthly_001";
const YEARLY = "prod_yearly_001";
const config = (over = {}) => ({ DB: localDatabase(":memory:"), POLAR_ACCESS_TOKEN: "polar_oat_test", POLAR_PRODUCT_ID: MONTHLY, POLAR_YEARLY_PRODUCT_ID: YEARLY, POLAR_WEBHOOK_SECRET: SECRET, ...over });

async function signedIn(env, email = "creator@example.com") {
  const sent = [];
  const mailer = { send: async (m) => { sent.push(m); return { ok: true }; } };
  await handleAccount(new Request(`${SITE}/api/account/login`, { method: "POST", headers: { origin: SITE, "content-type": "application/json", "cf-connecting-ip": "203.0.113.5" }, body: JSON.stringify({ email }) }), env, { now: T0, mailer });
  const token = /#([A-Za-z0-9_-]{43})/.exec(sent[0].text)[1];
  const verified = await handleAccount(new Request(`${SITE}/api/account/verify`, { method: "POST", headers: { origin: SITE, "content-type": "application/json" }, body: JSON.stringify({ token }) }), env, { now: T0 + 1000 });
  const id = env.DB.raw.prepare("SELECT id FROM accounts WHERE email = ?").get(email).id;
  return { id, cookie: `${COOKIE}=${/frills_session=([^;]*)/.exec(verified.headers.get("set-cookie"))[1]}` };
}

async function sign(raw, atMs, id) {
  const key = await crypto.subtle.importKey("raw", SECRET_BYTES, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const ts = Math.floor(atMs / 1000);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
  return { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${Buffer.from(sig).toString("base64")}` };
}
const deliver = async (env, type, data, atMs) => {
  const raw = JSON.stringify({ type, timestamp: new Date(atMs).toISOString(), data });
  const res = await handlePolarWebhook(new Request(`${SITE}/api/webhooks/polar`, { method: "POST", headers: { "content-type": "application/json", ...(await sign(raw, atMs, `msg_${atMs}_${type}`)) }, body: raw }), env, { now: atMs + 1000 });
  return { status: res.status, body: await res.json() };
};
const subscription = (acct, over = {}) => ({
  id: "sub_year_1", status: "active", product_id: YEARLY, cancel_at_period_end: false, customer: { id: "cust_1", external_id: acct.id },
  current_period_start: new Date(T0).toISOString(), current_period_end: new Date(T0 + 365 * DAY).toISOString(), ...over,
});
const checkout = (env, acct, body = "{}") => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ url: "https://buy.polar.sh/checkout/chk_1" }), { status: 201 }); };
  return handleAccount(new Request(`${SITE}/api/account/checkout`, { method: "POST", headers: { origin: SITE, cookie: acct.cookie, "content-type": "application/json" }, body }), env, { now: T0 + 5000, fetchFn }).then(async (res) => ({ status: res.status, body: await res.json(), calls }));
};

test("the yearly product is on only when its id is set, and a sandbox falls back to the live yearly id like the monthly one does", () => {
  assert.equal(polarYearlyReady(config()), true);
  assert.equal(polarYearlyReady(config({ POLAR_YEARLY_PRODUCT_ID: "" })), false);
  assert.equal(polarYearlyReady(config({ POLAR_ACCESS_TOKEN: "" })), false);
  assert.equal(polarConfig(config()).yearlyProductId, YEARLY);
  assert.equal(polarConfig(config({ POLAR_SANDBOX: "1", POLAR_SANDBOX_YEARLY_PRODUCT_ID: "prod_sandbox_year" })).yearlyProductId, "prod_sandbox_year");
  assert.equal(polarConfig(config({ POLAR_SANDBOX: "1" })).yearlyProductId, YEARLY);
});

test("checkout opens the monthly product by default and the yearly one when asked, and a yearly checkout that is not set up is refused without calling Polar", async () => {
  const env = config();
  const acct = await signedIn(env);
  const month = await checkout(env, acct);
  assert.equal(month.status, 200);
  assert.deepEqual(month.calls[0].body.products, [MONTHLY]);
  const alsoMonth = await checkout(env, acct, JSON.stringify({ plan: "month" }));
  assert.deepEqual(alsoMonth.calls[0].body.products, [MONTHLY]);
  const odd = await checkout(env, acct, JSON.stringify({ plan: "forever" }));
  assert.deepEqual(odd.calls[0].body.products, [MONTHLY], "anything but \"year\" is the monthly one");
  const year = await checkout(env, acct, JSON.stringify({ plan: "year" }));
  assert.equal(year.status, 200);
  assert.deepEqual(year.calls[0].body.products, [YEARLY]);
  assert.equal(year.calls[0].body.external_customer_id, acct.id, "the payment is still tied to this account");

  const off = config({ POLAR_YEARLY_PRODUCT_ID: "" });
  const acct2 = await signedIn(off);
  const refused = await checkout(off, acct2, JSON.stringify({ plan: "year" }));
  assert.deepEqual([refused.status, refused.body.error, refused.calls.length], [503, "checkout_off", 0]);
  assert.equal((await checkout(off, acct2)).status, 200, "the monthly one is not affected");
});

test("the account answer says whether a yearly Plus can be bought, signed in or not", async () => {
  const me = async (env, cookie) => (await handleAccount(new Request(`${SITE}/api/account/me`, { headers: cookie ? { cookie } : {} }), env, { now: T0 + 2000 })).json();
  const on = config();
  assert.equal((await me(on)).yearly, true);
  assert.equal((await me(on, (await signedIn(on)).cookie)).yearly, true);
  const off = config({ POLAR_YEARLY_PRODUCT_ID: "" });
  assert.equal((await me(off)).yearly, false);
  assert.equal((await me(off, (await signedIn(off)).cookie)).yearly, false);
});

test("a payment notice for the yearly product turns Plus on, one for the monthly product still does, and any other product is ignored", async () => {
  const env = config();
  const acct = await signedIn(env);
  const stranger = await deliver(env, "subscription.created", subscription(acct, { id: "sub_other", product_id: "prod_something_else" }), T0 + 2000);
  assert.equal(stranger.body.reason, "wrong_product");
  assert.equal(await getPlus(env.DB, acct.id, T0 + 3000), null);

  const created = await deliver(env, "subscription.created", subscription(acct), T0 + 4000);
  assert.equal(created.body.result, "applied");
  const row = await getPlus(env.DB, acct.id, T0 + 5000);
  assert.deepEqual([row.status, row.tts_limit, row.renews_at, row.period_start], ["active", 150_000, T0 + 365 * DAY, T0]);
  assert.equal(isYearlyPlus(row), true);

  const env2 = config();
  const acct2 = await signedIn(env2, "monthly@example.com");
  await deliver(env2, "subscription.created", subscription(acct2, { id: "sub_m", product_id: MONTHLY, current_period_end: new Date(T0 + 30 * DAY).toISOString() }), T0 + 4000);
  assert.equal(isYearlyPlus(await getPlus(env2.DB, acct2.id, T0 + 5000)), false);
});

test("a yearly subscription gets a fresh month of AI voice every 30 days: twelve allowances in the year, and never more", async () => {
  const env = config();
  const acct = await signedIn(env);
  await deliver(env, "subscription.created", subscription(acct), T0 + 2000);
  let resets = 0;
  const starts = [];
  for (let day = 0; day < 365; day += 1) {
    env.DB.raw.prepare("UPDATE plus SET tts_used = MAX(tts_used, 1000) WHERE account_id = ?").run(acct.id); // some use every day, so a fresh window shows as a reset to 0
    const before = env.DB.raw.prepare("SELECT tts_used FROM plus WHERE account_id = ?").get(acct.id).tts_used;
    const row = await getPlus(env.DB, acct.id, T0 + day * DAY + 3000);
    if (before > 0 && row.tts_used === 0) { resets += 1; starts.push((row.period_start - T0) / DAY); }
  }
  assert.equal(resets, 11, "the first allowance is the one paid for, so eleven more make twelve");
  assert.deepEqual(starts, [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]);
  assert.equal(env.DB.raw.prepare("SELECT period_start FROM plus WHERE account_id = ?").get(acct.id).period_start, T0 + 330 * DAY, "the last short stretch of the year gets no thirteenth allowance");
});

test("an allowance is given back once per window: a second request in the same window does not clear what was used since", async () => {
  const env = config();
  const acct = await signedIn(env);
  await deliver(env, "subscription.created", subscription(acct), T0 + 2000);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(acct.id);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 31 * DAY)).tts_used, 0);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 5000 WHERE account_id = ?").run(acct.id);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 31 * DAY + 60_000)).tts_used, 5000);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 59 * DAY)).tts_used, 5000);
  const both = await Promise.all([getPlus(env.DB, acct.id, T0 + 61 * DAY), getPlus(env.DB, acct.id, T0 + 61 * DAY)]);
  assert.deepEqual(both.map((r) => [r.tts_used, r.period_start]), [[0, T0 + 60 * DAY], [0, T0 + 60 * DAY]]);
});

test("after a long quiet spell the allowance is fresh once, and the windows stay on their 30-day steps", async () => {
  const env = config();
  const acct = await signedIn(env);
  await deliver(env, "subscription.created", subscription(acct), T0 + 2000);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(acct.id);
  const row = await getPlus(env.DB, acct.id, T0 + 100 * DAY);
  assert.deepEqual([row.tts_used, row.period_start], [0, T0 + 90 * DAY]);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(acct.id);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 119 * DAY)).tts_used, 150000, "the next one is at day 120, not 100 + 30");
  assert.equal((await getPlus(env.DB, acct.id, T0 + 120 * DAY)).tts_used, 0);
});

test("a monthly subscription never gets an extra allowance: its month resets when Polar's renewal arrives, as before", async () => {
  const env = config();
  const acct = await signedIn(env);
  await deliver(env, "subscription.created", subscription(acct, { id: "sub_m", product_id: MONTHLY, current_period_end: new Date(T0 + 31 * DAY).toISOString() }), T0 + 2000);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(acct.id);
  for (let day = 0; day <= 31; day += 1) assert.equal((await getPlus(env.DB, acct.id, T0 + day * DAY + 3000)).tts_used, 150000, `day ${day}`);
  await deliver(env, "subscription.updated", subscription(acct, { id: "sub_m", product_id: MONTHLY, current_period_start: new Date(T0 + 31 * DAY).toISOString(), current_period_end: new Date(T0 + 62 * DAY).toISOString() }), T0 + 31 * DAY + 5000);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 31 * DAY + 9000)).tts_used, 0);
});

test("Polar's notices during the year do not give an allowance back early, and the yearly renewal does", async () => {
  const env = config();
  const acct = await signedIn(env);
  await deliver(env, "subscription.created", subscription(acct), T0 + 2000);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(acct.id);
  await getPlus(env.DB, acct.id, T0 + 95 * DAY); // moves the window on to day 90 and gives a fresh month
  env.DB.raw.prepare("UPDATE plus SET tts_used = 70000 WHERE account_id = ?").run(acct.id);
  // an ordinary update (the period is still the first year's): nothing is given back and the window is not moved back
  await deliver(env, "subscription.updated", subscription(acct), T0 + 100 * DAY);
  let row = await getPlus(env.DB, acct.id, T0 + 100 * DAY + 5000);
  assert.deepEqual([row.tts_used, row.period_start], [70000, T0 + 90 * DAY]);
  // cancelling at the end of the year keeps the allowance windows going, because it is paid until then
  await deliver(env, "subscription.updated", subscription(acct, { cancel_at_period_end: true }), T0 + 110 * DAY);
  row = await getPlus(env.DB, acct.id, T0 + 125 * DAY);
  assert.deepEqual([row.status, row.tts_used, row.period_start], ["canceled", 0, T0 + 120 * DAY]);
  // the renewal: a new year starts, so a fresh month and the window moves to the new year
  env.DB.raw.prepare("UPDATE plus SET status = 'active', tts_used = 99000 WHERE account_id = ?").run(acct.id);
  await deliver(env, "subscription.updated", subscription(acct, { current_period_start: new Date(T0 + 365 * DAY).toISOString(), current_period_end: new Date(T0 + 730 * DAY).toISOString() }), T0 + 365 * DAY + 5000);
  row = await getPlus(env.DB, acct.id, T0 + 365 * DAY + 9000);
  assert.deepEqual([row.tts_used, row.period_start, row.renews_at], [0, T0 + 365 * DAY, T0 + 730 * DAY]);
});

test("a subscription that has ended gets no more allowances, and a VIP pass or one added by hand keeps working the way it did", async () => {
  const env = config();
  const acct = await signedIn(env);
  await deliver(env, "subscription.created", subscription(acct), T0 + 2000);
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(acct.id);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 400 * DAY)).tts_used, 150000, "past the end of what was paid, nothing is given");
  await deliver(env, "order.refunded", { id: "ord_1", subscription_id: "sub_year_1", product_id: YEARLY, status: "refunded", amount: 5999, refunded_amount: 5999 }, T0 + 10 * DAY);
  assert.equal((await getPlus(env.DB, acct.id, T0 + 40 * DAY)).tts_used, 150000, "a refunded one is off, so no fresh month either");

  const hand = await grantManualPlus(env.DB, "paid@example.com", { days: 366, now: T0 });
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(hand.accountId);
  assert.equal((await getPlus(env.DB, hand.accountId, T0 + 100 * DAY)).tts_used, 150000, "a hand-added Plus is not touched (an admin resets it by hand)");

  const vip = await grantCompPlus(env.DB, "vip@example.com", { now: T0 });
  env.DB.raw.prepare("UPDATE plus SET tts_used = 150000 WHERE account_id = ?").run(vip.accountId);
  assert.equal((await getPlus(env.DB, vip.accountId, T0 + ALLOWANCE_MONTH_MS - 1000)).tts_used, 150000);
  assert.equal((await getPlus(env.DB, vip.accountId, T0 + ALLOWANCE_MONTH_MS)).tts_used, 0, "a VIP pass still refreshes every 30 days");
});

test("the admin list marks a yearly subscriber, and the revenue guide counts one as a twelfth of the yearly price", async () => {
  const env = config({ ADMIN_KEY: "a-long-enough-password" });
  const yearly = await signedIn(env, "year@example.com");
  const monthly = await signedIn(env, "month@example.com");
  await deliver(env, "subscription.created", subscription(yearly), T0 + 2000);
  await deliver(env, "subscription.created", subscription(monthly, { id: "sub_m", product_id: MONTHLY, current_period_end: new Date(T0 + 30 * DAY).toISOString() }), T0 + 2500);
  const list = await listPlusAccounts(env.DB, { now: T0 + 5000 });
  assert.deepEqual(list.map((p) => [p.email, p.yearly]).sort(), [["month@example.com", false], ["year@example.com", true]]);

  const res = await handleAdmin(new Request(`${SITE}/api/admin/overview`, { headers: { authorization: "Bearer a-long-enough-password" } }), env, { now: T0 + 5000 });
  const body = await res.json();
  assert.equal(body.plus.paid, 2);
  assert.equal(body.plus.yearly, 1);
  assert.equal(body.plus.monthlyUsd, Math.round((PLUS_PRICE_USD + PLUS_YEARLY_PRICE_USD / 12) * 100) / 100);
});
