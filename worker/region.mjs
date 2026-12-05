// Regional availability and the status answer for paid Frills Plus features (AI Talking Pet voices). Who has Plus is decided by an account (accounts.mjs, plus-gate.mjs); there is no key.
// Enforced server-side inside the Worker using Cloudflare's `request.cf.country`. Regular static pages remain globally free.

import { resolveCredential } from "./plus-credential.mjs";
import { isCompPlus, plusActive } from "./accounts.mjs";
import { NEVER_PLUS_COUNTRIES, PLUS_COUNTRIES } from "../src/js/plus-regions.js";

// The list lives in src/js/plus-regions.js so the pages that name the countries say the same thing. The Philippines is never on it.
export const DEFAULT_PRO_COUNTRIES = new Set(PLUS_COUNTRIES);

export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });

/** Returns the visitor's 2-letter uppercase country code from Cloudflare, or "DEV" on localhost/test harness. */
export function regionOf(request, env) {
  const raw = request.cf?.country;
  if (typeof raw === "string" && /^[A-Za-z]{2}$/.test(raw.trim())) return raw.trim().toUpperCase();

  // Only local dev servers (`env.DEV === true`) accept a simulated country override for paywall/region testing.
  if (env?.DEV) {
    try {
      const url = new URL(request.url);
      const sim = request.headers.get("x-frills-country") || url.searchParams.get("country") || "";
      const clean = String(sim).trim().toUpperCase();
      if (clean === "DEV") return "DEV";
      if (/^[A-Z]{2}$/.test(clean)) return clean;
    } catch { /* ignore malformed url */ }
  }

  try {
    const host = new URL(request.url).hostname;
    if (host === "127.0.0.1" || host === "localhost") return "DEV";
  } catch { /* malformed url */ }
  return "XX";
}

/** Parses optional comma-separated PRO_COUNTRIES override, falling back to DEFAULT_PRO_COUNTRIES. */
export function allowedCountries(env) {
  const raw = String(env?.PRO_COUNTRIES ?? "").trim();
  if (!raw) return DEFAULT_PRO_COUNTRIES;
  // (an override can narrow or widen the list, but never sells where the owner said no: see NEVER_PLUS_COUNTRIES)
  return new Set(raw.split(",").map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c) && !NEVER_PLUS_COUNTRIES.includes(c)));
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** Expands a standard IPv6 address into 8 lowercase 4-hex-digit groups, or returns null if invalid. */
function expandIpv6(raw) {
  const ip = String(raw ?? "").trim().toLowerCase();
  if (!ip.includes(":") || ip.includes(".") || !/^[0-9a-f:]+$/.test(ip)) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (halves.length === 2 && missing < 1) return null;
  const parts = [...left, ...Array(Math.max(0, missing)).fill("0"), ...right];
  if (parts.length !== 8 || parts.some((p) => !/^[0-9a-f]{1,4}$/.test(p))) return null;
  return parts.map((p) => p.padStart(4, "0"));
}

/** Parses optional comma-separated PRO_ALLOW_IPS secret (exact IPv4, exact IPv6, or IPv6 /64 prefix for owner testing). */
export function allowedIps(env) {
  const raw = String(env?.PRO_ALLOW_IPS ?? "").trim();
  const exact = new Set();
  const prefixes64 = new Set();
  if (!raw) return { exact, prefixes64 };
  for (const entry of raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (IPV4.test(entry)) {
      exact.add(entry);
    } else if (entry.endsWith("/64")) {
      const hextets = expandIpv6(entry.slice(0, -3));
      if (hextets) prefixes64.add(hextets.slice(0, 4).join(":"));
    } else {
      const hextets = expandIpv6(entry);
      if (hextets) exact.add(hextets.join(":"));
    }
  }
  return { exact, prefixes64 };
}

/** Returns true when an edge-verified IP matches an exact entry or IPv6 /64 prefix in PRO_ALLOW_IPS. */
export function isAllowedIp(ip, env) {
  const clean = String(ip ?? "").trim().toLowerCase();
  if (!clean) return false;
  const { exact, prefixes64 } = allowedIps(env);
  if (!exact.size && !prefixes64.size) return false;
  if (IPV4.test(clean)) return exact.has(clean);
  const hextets = expandIpv6(clean);
  if (!hextets) return false;
  return exact.has(hextets.join(":")) || prefixes64.has(hextets.slice(0, 4).join(":"));
}

/** Reads Cloudflare's edge-verified visitor IP (`cf-connecting-ip`); never trusts spoofable forwarded headers. */
export function clientIp(request) {
  return String(request.headers.get("cf-connecting-ip") ?? "").trim().toLowerCase();
}

/** The shortest PRO_DEV_KEY that is accepted. Anyone can try this header on a public route with no lockout, so a short key would be guessable. */
export const MIN_DEV_KEY = 16;

/** Whether two strings are equal, looking at every character either way, so the time taken does not say how much of a guess was right. */
export function sameSecret(a, b) {
  const x = new TextEncoder().encode(String(a ?? ""));
  const y = new TextEncoder().encode(String(b ?? ""));
  let difference = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) difference |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return difference === 0;
}

/**
 * Checks whether the current request is allowed to purchase or use paid features.
 * Allows local dev ("DEV"), the owner's override header (`x-frills-dev`, which must match PRO_DEV_KEY), an edge-verified IP listed in `PRO_ALLOW_IPS`, or a country in the allowed set.
 * The admin password is never accepted here: this check runs on public routes with no lockout, and the admin password has to stay behind its own.
 */
export function checkProRegion(request, env) {
  const country = regionOf(request, env);
  if (country === "DEV") return { eligible: true, country, reason: "local_dev" };

  const devSecret = String(env?.PRO_DEV_KEY ?? "").trim();
  if (devSecret.length >= MIN_DEV_KEY && sameSecret(request.headers.get("x-frills-dev") ?? "", devSecret)) {
    return { eligible: true, country, reason: "dev_override" };
  }

  const ip = clientIp(request);
  if (isAllowedIp(ip, env)) return { eligible: true, country, reason: "allowed_ip" };

  const eligible = allowedCountries(env).has(country);
  return { eligible, country, reason: eligible ? "allowed_country" : "region_unavailable" };
}

/** GET /api/pro/status — region eligibility, AI provider readiness, and (for an overlay link's code or a signed-in browser) what Frills Plus has left this month. */
export async function handleProStatus(request, env, { now = Date.now() } = {}) {
  if (request.method !== "GET") return json(405, { ok: false, error: "method_not_allowed" }, { allow: "GET" });
  const url = new URL(request.url);
  const overlayCode = String(request.headers.get("x-overlay") || url.searchParams.get("overlay") || "").trim();

  const check = checkProRegion(request, env);
  const aiReady = Boolean(env?.OPENAI_TTS_KEY || env?.GOOGLE_TTS_KEY || env?.GROQ_TTS_KEY);
  const out = { ok: true, ...check, aiReady };

  if (env?.DEV) out.dev = true;
  // A Frills Plus account (an overlay link's code, or a signed-in browser): what it has bought and what is left of this month.
  const who = await resolveCredential(request, env, { now, overlayCode });
  if (who.kind !== "none") {
    if (who.kind === "invalid" || !plusActive(who.plus, now)) out.pass = { valid: false, error: "invalid_pass" };
    else {
      const p = who.plus;
      const comp = isCompPlus(p);
      if (comp && !out.eligible) { out.eligible = true; out.reason = "comp_vip"; }
      out.pass = { valid: true, status: p.status, ...(comp ? { comp: true } : {}), used: p.tts_used, limit: p.tts_limit, remaining: Math.max(0, p.tts_limit - p.tts_used), periodStart: p.period_start };
    }
  }
  return json(200, out);
}
