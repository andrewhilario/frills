// Security & functional tests for POST /api/webhook/fire (worker/webhook-fire.mjs):
//   - Strict SSRF protection (blocks http, credentials, non-443 ports, raw IPv4/IPv6/hex IPs, localhost, .local, .internal, metadata, and self-loop *.valwidgets.live)
//   - Same-origin / TikTok LIVE Studio Referer enforcement
//   - JSON vs plain-text content-type, redirect: "manual", zero response-body exfiltration
//   - Per-IP rate limiting (20/min)

import test from "node:test";
import assert from "node:assert/strict";
import { handleWebhookFire, resetWebhookRates, validateWebhookUrl } from "../worker/webhook-fire.mjs";

const SITE = "https://frills.valwidgets.live";

test("validateWebhookUrl accepts public HTTPS endpoints and blocks every SSRF vector", () => {
  assert.equal(validateWebhookUrl("https://discord.com/api/webhooks/123456/token_abc").ok, true);
  assert.equal(validateWebhookUrl("https://maker.ifttt.com/trigger/gift/with/key/abc").ok, true);

  const bad = [
    ["", "bad_url"],
    ["http://discord.com/api/webhooks/1/2", "https_only"],
    ["file:///etc/passwd", "https_only"],
    ["https://user:pass@discord.com/hook", "no_credentials"],
    ["https://discord.com:8443/hook", "bad_port"],
    ["https://localhost/hook", "bad_host"],
    ["https://sub.localhost/hook", "blocked_host"],
    ["https://printer.local/hook", "blocked_host"],
    ["https://metadata.google.internal/computeMetadata/v1/", "blocked_host"],
    ["https://frills.valwidgets.live/api/webhook/fire", "blocked_host"],
    ["https://valwidgets.live/hook", "blocked_host"],
    ["https://127.0.0.1/hook", "no_ip_literal"],
    ["https://169.254.169.254/latest/meta-data/", "no_ip_literal"],
    ["https://10.0.0.1/hook", "no_ip_literal"],
    ["https://192.168.1.5/hook", "no_ip_literal"],
    ["https://0x7f000001/hook", "no_ip_literal"],
    ["https://[::1]/hook", "no_ip_literal"],
  ];
  for (const [url, expected] of bad) {
    const res = validateWebhookUrl(url);
    assert.equal(res.ok, false, `must reject ${url}`);
    assert.equal(res.error, expected, `error code for ${url}`);
  }
});

test("handleWebhookFire enforces same-origin, dispatches JSON/text with manual redirect, hides upstream body, and rate-limits", async () => {
  resetWebhookRates();
  const T0 = Date.parse("2026-12-12T12:00:00Z");

  // Method & origin guards
  assert.equal((await handleWebhookFire(new Request(`${SITE}/api/webhook/fire`, { method: "GET" }), {})).status, 405);
  assert.equal((await handleWebhookFire(new Request(`${SITE}/api/webhook/fire`, {
    method: "POST",
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    body: JSON.stringify({ url: "https://discord.com/api/webhooks/1/2" }),
  }), {})).status, 403);

  // Dispatches POST JSON with redirect: manual and never echoes upstream body
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response("SECRET_UPSTREAM_BODY_SHOULD_NOT_LEAK", { status: 200 });
  };

  const okRes = await handleWebhookFire(new Request(`${SITE}/api/webhook/fire`, {
    method: "POST",
    headers: { origin: SITE, "cf-connecting-ip": "203.0.113.5", "content-type": "application/json" },
    body: JSON.stringify({ url: "https://discord.com/api/webhooks/1/2", method: "POST", body: '{"content":"Pond Pal sent Galaxy!"}' }),
  }), {}, { fetchFn: fakeFetch, now: T0 });
  assert.equal(okRes.status, 200);
  const okText = await okRes.text();
  assert.equal(okText.includes("SECRET_UPSTREAM_BODY"), false, "never leaks upstream body");
  assert.deepEqual(JSON.parse(okText), { ok: true, status: 200 });
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[0].init.headers["content-type"], "application/json; charset=utf-8");

  // TikTok LIVE Studio fallback (no Origin, same-origin Referer) + plain text body
  const ttRes = await handleWebhookFire(new Request(`${SITE}/api/webhook/fire`, {
    method: "POST",
    headers: { referer: `${SITE}/overlay/actions/?channel=mochi`, "cf-connecting-ip": "203.0.113.6", "content-type": "application/json" },
    body: JSON.stringify({ url: "https://maker.ifttt.com/trigger/gift/with/key/abc", method: "POST", body: "plain alert text" }),
  }), {}, { fetchFn: fakeFetch, now: T0 });
  assert.equal(ttRes.status, 200);
  assert.equal(calls[1].init.headers["content-type"], "text/plain; charset=utf-8");

  // Rate limit: 20 requests allowed per IP in 60s, 21st returns 429
  for (let i = 0; i < 19; i++) {
    const r = await handleWebhookFire(new Request(`${SITE}/api/webhook/fire`, {
      method: "POST",
      headers: { origin: SITE, "cf-connecting-ip": "203.0.113.5", "content-type": "application/json" },
      body: JSON.stringify({ url: "https://discord.com/api/webhooks/1/2", method: "GET" }),
    }), {}, { fetchFn: fakeFetch, now: T0 + i * 100 });
    assert.equal(r.status, 200);
  }
  const limited = await handleWebhookFire(new Request(`${SITE}/api/webhook/fire`, {
    method: "POST",
    headers: { origin: SITE, "cf-connecting-ip": "203.0.113.5", "content-type": "application/json" },
    body: JSON.stringify({ url: "https://discord.com/api/webhooks/1/2", method: "GET" }),
  }), {}, { fetchFn: fakeFetch, now: T0 + 3000 });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, "rate_limited");
});
