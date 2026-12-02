// Serves public standalone Frills PC Helper downloads from Cloudflare R2 (`env.DOWNLOADS`).
// Strictly whitelisted filenames (zero path traversal), free & unauthenticated, with Range + HEAD support and anonymous download counting.

import { countHelperDownload } from "./stats.mjs";

const MIN_RANGED_DOWNLOAD_BYTES = 65_536;

const FILES = Object.freeze({
  "/downloads/Frills-Helper.exe": {
    key: "Frills-Helper.exe",
    metric: "win_exe",
    contentType: "application/vnd.microsoft.portable-executable",
    disposition: 'attachment; filename="Frills-Helper.exe"',
  },
  "/downloads/Frills-Helper.exe.sha256": {
    key: "Frills-Helper.exe.sha256",
    metric: "sha256",
    contentType: "text/plain; charset=utf-8",
    disposition: 'inline; filename="Frills-Helper.exe.sha256"',
  },
  "/downloads/Frills-Helper-source.zip": {
    key: "Frills-Helper-source.zip",
    metric: "source_repo",
    contentType: "application/zip",
    disposition: 'attachment; filename="Frills-Helper-source.zip"',
  },
});

const plain = (status, body, extra = {}) =>
  new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });

export async function handleDownloads(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(405, "Method not allowed.", { allow: "GET, HEAD" });
  }
  const { pathname } = new URL(request.url);
  const spec = FILES[pathname];
  if (!spec) return plain(404, "Not found.");
  const bucket = env?.DOWNLOADS;
  if (!bucket) return plain(404, "Download not published yet.");

  if (request.method === "HEAD") {
    const head = await bucket.head(spec.key);
    if (!head) return plain(404, "Download not published yet.");
    const headers = new Headers();
    headers.set("content-type", spec.contentType);
    headers.set("content-disposition", spec.disposition);
    headers.set("content-length", String(head.size));
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "public, max-age=3600");
    headers.set("x-content-type-options", "nosniff");
    if (head.httpEtag) headers.set("etag", head.httpEtag);
    return new Response(null, { status: 200, headers });
  }

  const rangeHeader = request.headers.get("range");
  const obj = rangeHeader
    ? await bucket.get(spec.key, { range: request.headers })
    : await bucket.get(spec.key);
  if (!obj) return plain(404, "Download not published yet.");

  const headers = new Headers();
  headers.set("content-type", spec.contentType);
  headers.set("content-disposition", spec.disposition);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "public, max-age=3600");
  headers.set("x-content-type-options", "nosniff");
  if (obj.httpEtag) headers.set("etag", obj.httpEtag);

  let status = 200;
  if (rangeHeader && obj.range && typeof obj.range.offset === "number" && typeof obj.range.length === "number") {
    const start = obj.range.offset;
    const end = start + obj.range.length - 1;
    headers.set("content-range", `bytes ${start}-${end}/${obj.size}`);
    headers.set("content-length", String(obj.range.length));
    status = 206;
  } else {
    headers.set("content-length", String(obj.size));
  }

  // Count full GETs and the opening chunk of multi-range download managers; ignore HEAD, mid-file resume chunks, and tiny magic-byte probes.
  const isInitialChunk = status === 206 && obj.range.offset === 0 && obj.range.length >= Math.min(obj.size, MIN_RANGED_DOWNLOAD_BYTES);
  if (status === 200 || isInitialChunk) {
    countHelperDownload(request, env, spec.metric);
  }

  return new Response(obj.body, { status, headers });
}
