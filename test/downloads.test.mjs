import test from "node:test";
import assert from "node:assert/strict";
import { handleDownloads } from "../worker/downloads.mjs";
import { stripPeSignature } from "../scripts/build-helper-exe.mjs";
import { renderAppxManifest, toMsixVersion } from "../scripts/build-helper-msix.mjs";
import { buildZip } from "../scripts/build-helper-source.mjs";

function fakeR2(entries) {
  return {
    async head(key) {
      const data = entries[key];
      if (!data) return null;
      const buf = Buffer.from(data);
      return { size: buf.length, httpEtag: `"etag-${key}"` };
    },
    async get(key, opts) {
      const data = entries[key];
      if (!data) return null;
      const buf = Buffer.from(data);
      if (opts?.range) {
        const header = opts.range.get("range") || "";
        const m = /^bytes=(\d+)-(\d*)$/.exec(header);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(buf.length - 1, Number(m[2])) : buf.length - 1;
          const slice = buf.subarray(start, end + 1);
          return { body: slice, size: buf.length, httpEtag: `"etag-${key}"`, range: { offset: start, length: slice.length } };
        }
      }
      return { body: buf, size: buf.length, httpEtag: `"etag-${key}"` };
    },
  };
}

test("handleDownloads streams whitelisted helper binary and checksum, supports HEAD + Range, and blocks traversal", async () => {
  const env = {
    DOWNLOADS: fakeR2({
      "Frills-Helper.exe": "MZ-fake-pe-binary-payload-1234567890",
      "Frills-Helper.exe.sha256": "abcd1234  Frills-Helper.exe\n",
    }),
  };

  // Full GET .exe
  const exeRes = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe"), env);
  assert.equal(exeRes.status, 200);
  assert.equal(exeRes.headers.get("content-type"), "application/vnd.microsoft.portable-executable");
  assert.equal(exeRes.headers.get("content-disposition"), 'attachment; filename="Frills-Helper.exe"');
  assert.equal(exeRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await exeRes.text(), "MZ-fake-pe-binary-payload-1234567890");

  // HEAD .exe
  const headRes = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { method: "HEAD" }), env);
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("content-length"), String("MZ-fake-pe-binary-payload-1234567890".length));
  assert.equal(await headRes.text(), "");

  // Partial Range GET
  const rangeRes = await handleDownloads(
    new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { headers: { Range: "bytes=0-9" } }),
    env,
  );
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("content-range"), `bytes 0-9/${"MZ-fake-pe-binary-payload-1234567890".length}`);
  assert.equal(await rangeRes.text(), "MZ-fake-pe");

  // Checksum file
  const shaRes = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe.sha256"), env);
  assert.equal(shaRes.status, 200);
  assert.equal(await shaRes.text(), "abcd1234  Frills-Helper.exe\n");

  // Unknown path / traversal -> 404
  const badPath = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/../secret.txt"), env);
  assert.equal(badPath.status, 404);

  // Method not allowed -> 405
  const postRes = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { method: "POST" }), env);
  assert.equal(postRes.status, 405);

  // Missing R2 binding -> graceful 404
  const noBucket = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe"), {});
  assert.equal(noBucket.status, 404);
});

test("handleDownloads counts real GET + initial large Range downloads anonymously without double-counting probes, resume chunks, HEAD, or DNT/GPC", async () => {
  const bigExe = Buffer.alloc(200_000, 0x41);
  bigExe[0] = 0x4d;
  bigExe[1] = 0x5a;
  const points = [];
  const env = {
    DOWNLOADS: fakeR2({
      "Frills-Helper.exe": bigExe,
      "Frills-Helper.exe.sha256": "abcd1234  Frills-Helper.exe\n",
    }),
    EVENTS: { writeDataPoint(p) { points.push(p); } },
  };

  // Full GET from site guide -> counted once as win_exe / site
  const full = await handleDownloads(
    new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", {
      headers: { referer: "https://frills.valwidgets.live/guides/tiktok/" },
    }),
    env,
  );
  assert.equal(full.status, 200);
  assert.equal(points.length, 1);
  assert.deepEqual(points[0], { indexes: ["helper_download"], blobs: ["helper_download", "win_exe", "site", ""], doubles: [1] });

  // HEAD request -> 0 events
  await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { method: "HEAD" }), env);
  assert.equal(points.length, 1);

  // Tiny 2-byte magic probe (Range: bytes=0-1) -> 0 events
  const probe = await handleDownloads(
    new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { headers: { Range: "bytes=0-1" } }),
    env,
  );
  assert.equal(probe.status, 206);
  assert.equal(points.length, 1);

  // Download manager chunk 1 (Range: bytes=0-99999, >= 64KB) with ?ref=tiktok -> 1 event
  const chunk1 = await handleDownloads(
    new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe?ref=tiktok", { headers: { Range: "bytes=0-99999" } }),
    env,
  );
  assert.equal(chunk1.status, 206);
  assert.equal(points.length, 2);
  assert.deepEqual(points[1].blobs, ["helper_download", "win_exe", "tiktok", ""]);

  // Download manager chunk 2 (Range: bytes=100000-199999) -> 0 events (no double-counting!)
  const chunk2 = await handleDownloads(
    new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { headers: { Range: "bytes=100000-199999" } }),
    env,
  );
  assert.equal(chunk2.status, 206);
  assert.equal(points.length, 2);

  // DNT and Sec-GPC -> 0 events
  await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { headers: { dnt: "1" } }), env);
  await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe", { headers: { "sec-gpc": "1" } }), env);
  assert.equal(points.length, 2);

  // .sha256 download -> 1 sha256 event (direct)
  const sha = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe.sha256"), env);
  assert.equal(sha.status, 200);
  assert.equal(points.length, 3);
  assert.deepEqual(points[2].blobs, ["helper_download", "sha256", "direct", ""]);

  // .zip source download -> 1 source_repo event
  const zipEnv = {
    DOWNLOADS: fakeR2({
      "Frills-Helper-source.zip": buildZip([["frills-helper/README.md", Buffer.from("# Frills Helper\n")]]),
    }),
    EVENTS: env.EVENTS,
  };
  const zipRes = await handleDownloads(
    new Request("https://frills.valwidgets.live/downloads/Frills-Helper-source.zip", {
      headers: { referer: "https://frills.valwidgets.live/guides/tiktok/" },
    }),
    zipEnv,
  );
  assert.equal(zipRes.status, 200);
  assert.equal(zipRes.headers.get("content-type"), "application/zip");
  const zipBytes = Buffer.from(await zipRes.arrayBuffer());
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50, "starts with valid PKZIP local header");
  assert.equal(points.length, 4);
  assert.deepEqual(points[3].blobs, ["helper_download", "source_repo", "site", ""]);

  // Failing Analytics Engine never blocks downloads
  const resilient = await handleDownloads(new Request("https://frills.valwidgets.live/downloads/Frills-Helper.exe"), {
    DOWNLOADS: env.DOWNLOADS,
    EVENTS: { writeDataPoint() { throw new Error("analytics down"); } },
  });
  assert.equal(resilient.status, 200);
});

test("stripPeSignature cleanly clears PE32+ Authenticode directory + checksum and truncates trailing cert table", () => {
  const bodySize = 0x200;
  const certSize = 64;
  const buf = Buffer.alloc(bodySize + certSize, 0);
  // MZ header + e_lfanew = 0x80
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  buf.writeUInt32LE(0x80, 0x3c);
  // PE\0\0 signature at 0x80
  buf.writeUInt32LE(0x00004550, 0x80);
  // Optional header (PE32+ magic 0x20b) at 0x80 + 24 = 0x98
  const opt = 0x98;
  buf.writeUInt16LE(0x20b, opt);
  buf.writeUInt32LE(0xdeadbeef, opt + 64); // CheckSum
  buf.writeUInt32LE(16, opt + 108); // NumberOfRvaAndSizes
  const secDir = opt + 112 + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY
  buf.writeUInt32LE(bodySize, secDir); // file offset of cert table
  buf.writeUInt32LE(certSize, secDir + 4); // size of cert table
  buf.fill(0xaa, bodySize);

  const stripped = stripPeSignature(buf);
  assert.equal(stripped.length, bodySize);
  assert.equal(stripped.readUInt32LE(opt + 64), 0);
  assert.equal(stripped.readUInt32LE(secDir), 0);
  assert.equal(stripped.readUInt32LE(secDir + 4), 0);
});

test("MSIX packager produces valid 4-part Store version and escaped Desktop Bridge AppxManifest.xml", () => {
  assert.equal(toMsixVersion("0.7.6"), "0.7.6.0");
  assert.equal(toMsixVersion("v1.2.3"), "1.2.3.0");
  const xml = renderAppxManifest({
    identityName: "12345Frills.FrillsPCHelper",
    publisher: "CN=ABC-123",
    publisherDisplayName: "Frills & Co",
    displayName: "Frills PC Helper",
    version: "0.7.6",
  });
  assert.ok(xml.includes('Name="12345Frills.FrillsPCHelper"'));
  assert.ok(xml.includes('Publisher="CN=ABC-123"'));
  assert.ok(xml.includes('Version="0.7.6.0"'));
  assert.ok(xml.includes("<PublisherDisplayName>Frills &amp; Co</PublisherDisplayName>"));
  assert.ok(xml.includes('Executable="Frills-Helper.exe"'));
  assert.ok(xml.includes('rescap:Capability Name="runFullTrust"'));
  assert.ok(xml.includes('Capability Name="internetClient"'));
});
