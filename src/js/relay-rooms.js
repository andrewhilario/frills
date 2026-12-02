// Editor-only `/tiktok/ping` probe & safe parser for aggregate daily distinct-room telemetry on the shared relay.
// Kept separate from `tiktok.js` so `/overlay/` stays strictly within its 24 KB gzipped bundle budget.

import { LOCAL_HELPER, canProbeLocalHelper } from "./tiktok.js";

/** Validates `/tiktok/ping`'s optional `rooms` object, or returns null when absent/invalid. */
export function acceptRelayRooms(raw) {
  if (!raw || typeof raw !== "object") return null;
  const cap = Math.round(Number(raw.cap) || 0);
  if (!(cap > 0 && cap <= 100000)) return null;
  const used = Math.max(0, Math.min(cap, Math.round(Number(raw.used) || 0)));
  const remaining = Math.max(0, Math.min(cap, raw.remaining != null ? Math.round(Number(raw.remaining) || 0) : cap - used));
  const available = Math.max(0, Math.min(remaining, raw.available != null ? Math.round(Number(raw.available) || 0) : remaining));
  const resetAt = typeof raw.resetAt === "string" && Number.isFinite(Date.parse(raw.resetAt)) ? raw.resetAt : null;
  return {
    used,
    cap,
    remaining,
    available,
    exhausted: raw.exhausted === true || available <= 0,
    editorBlocked: raw.editorBlocked === true,
    resetAt,
  };
}

/**
 * Editor-side equivalent of `findTikTokSource` that also reads the optional `rooms` block from `/tiktok/ping`
 * in the exact same request (zero extra round trips, zero bytes added to `/overlay/`).
 */
export async function probeTikTokSource(relayBase = "", { timeoutMs = 8000, localBase } = {}) {
  const ask = async (base, limit = timeoutMs) => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), limit);
    try {
      const res = await fetch(base + "/tiktok/ping", { cache: "no-store", signal: stop.signal });
      if (!res.ok) return null;
      const body = await res.json();
      if (body?.ok !== true) return null;
      const features = Array.isArray(body.features) ? body.features.map(String) : ["chat"];
      if (body.name === "frills-helper") return { kind: "helper", base, features };
      if (body.name === "frills-relay") {
        const rooms = acceptRelayRooms(body.rooms);
        return { kind: "relay", base, features, ...(rooms ? { rooms } : {}) };
      }
    } catch { /* nothing answered there */ } finally {
      clearTimeout(timer);
    }
    return null;
  };
  const bridge = localBase ?? (relayBase && canProbeLocalHelper() ? LOCAL_HELPER : "");
  const [own, local, shared] = await Promise.all([
    !relayBase && localBase ? null : ask(""),
    bridge ? ask(bridge.replace(/\/+$/, ""), Math.min(timeoutMs, 1200)) : null,
    relayBase ? ask(relayBase.replace(/\/+$/, "")) : null,
  ]);
  return own ?? (local?.kind === "helper" ? { ...local, bridge: true } : null) ?? shared;
}
