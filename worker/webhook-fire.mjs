// Hardened same-origin outbound webhook relay for Frills Actions (POST /api/webhook/fire).
// Lets free and Frills Plus Actions trigger Discord webhooks, IFTTT smart lights, Home Assistant Cloud,
// Zapier, Make, n8n, or custom HTTPS endpoints while enforcing strict SSRF protection, rate limits, and
// zero response-body exfiltration.

import { json, sameOrigin } from "./box.mjs";

const MAX_REQ_BYTES = 4096;
const MAX_URL_CHARS = 500;
const MAX_BODY_CHARS = 2048;
const TIMEOUT_MS = 4000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 20;

const BLOCKED_HOST_RE = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa|.*\.lan|.*\.localdomain|metadata\.google\.internal|metadata\.goog|instance-data|valwidgets\.live|.*\.valwidgets\.live)$/i;
const IPV4_OR_INT_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|0x[0-9a-f]+|\d+)$/i;

const rateBuckets = new Map();

function checkRate(ip, now) {
  const key = String(ip || "local").slice(0, 64);
  const cutoff = now - RATE_WINDOW_MS;
  const list = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
  if (list.length >= RATE_MAX_PER_MIN) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || v[v.length - 1] <= cutoff) rateBuckets.delete(k);
    }
  }
  return true;
}

/** Validates an outbound webhook URL strictly: public HTTPS domain on port 443, no credentials, no private/IP/self targets. */
export function validateWebhookUrl(raw) {
  const str = String(raw ?? "").trim();
  if (!str || str.length > MAX_URL_CHARS || /[\u0000-\u001f\u007f\s]/.test(str)) {
    return { ok: false, error: "bad_url" };
  }
  let u;
  try {
    u = new URL(str);
  } catch {
    return { ok: false, error: "bad_url" };
  }
  if (u.protocol !== "https:") return { ok: false, error: "https_only" };
  if (u.username || u.password) return { ok: false, error: "no_credentials" };
  if (u.port && u.port !== "443") return { ok: false, error: "bad_port" };
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || host.length > 253) return { ok: false, error: "bad_host" };
  if (host.startsWith("[") || host.includes(":") || IPV4_OR_INT_RE.test(host)) {
    return { ok: false, error: "no_ip_literal" };
  }
  if (!host.includes(".")) return { ok: false, error: "bad_host" };
  if (BLOCKED_HOST_RE.test(host)) return { ok: false, error: "blocked_host" };
  return { ok: true, url: u.toString() };
}

/** POST /api/webhook/fire — validates, rate-limits, and dispatches one fire-and-forget HTTPS webhook. */
export async function handleWebhookFire(request, _env, { fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  if (request.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" }, { allow: "POST" });
  if (!sameOrigin(request)) return json(403, { ok: false, error: "wrong_origin" });

  const rawText = await request.text();
  if (rawText.length > MAX_REQ_BYTES) return json(413, { ok: false, error: "too_big" });

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return json(400, { ok: false, error: "bad_json" });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json(400, { ok: false, error: "bad_data" });
  }

  const check = validateWebhookUrl(payload.url);
  if (!check.ok) return json(400, { ok: false, error: check.error });

  const method = String(payload.method ?? "POST").toUpperCase() === "GET" ? "GET" : "POST";
  const bodyStr = method === "POST" ? String(payload.body ?? "").slice(0, MAX_BODY_CHARS) : "";

  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
  if (!checkRate(ip, now)) {
    return json(429, { ok: false, error: "rate_limited" });
  }

  const headers = { "user-agent": "Frills-Actions/1.0 (+https://frills.valwidgets.live)" };
  if (method === "POST" && bodyStr) {
    const trimmed = bodyStr.trim();
    let isJson = false;
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        JSON.parse(trimmed);
        isJson = true;
      } catch { /* send as plain text */ }
    }
    headers["content-type"] = isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8";
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetchFn(check.url, {
      method,
      headers,
      ...(method === "POST" && bodyStr ? { body: bodyStr } : {}),
      redirect: "manual",
      signal: ctl.signal,
    });
    const status = Number(upstream?.status) || 0;
    const ok = status >= 200 && status < 400;
    return json(ok ? 200 : 502, { ok, status, ...(ok ? {} : { error: "upstream_error" }) });
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    return json(timedOut ? 504 : 502, { ok: false, error: timedOut ? "timeout" : "network_error" });
  } finally {
    clearTimeout(timer);
  }
}

/** Test-only helper to clear the in-memory rate-limit window. */
export function resetWebhookRates() {
  rateBuckets.clear();
}
