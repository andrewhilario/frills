// Packages the open-source Frills PC Helper (helper/ + LICENSE, no node_modules, no internal docs)
// into a clean, deterministic ZIP archive (release/Frills-Helper-source.zip) for direct self-hosted download.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");

const SOURCE_FILES = [
  ["LICENSE", "LICENSE"],
  ["helper/README.md", "README.md"],
  ["helper/package.json", "package.json"],
  ["helper/package-lock.json", "package-lock.json"],
  ["helper/alerts.mjs", "alerts.mjs"],
  ["helper/bridge-entry.mjs", "bridge-entry.mjs"],
  ["helper/browser-sender.mjs", "browser-sender.mjs"],
  ["helper/demo.mjs", "demo.mjs"],
  ["helper/keep.mjs", "keep.mjs"],
  ["helper/local-bridge.mjs", "local-bridge.mjs"],
  ["helper/map.mjs", "map.mjs"],
  ["helper/owner.mjs", "owner.mjs"],
  ["helper/rooms.mjs", "rooms.mjs"],
  ["helper/server.mjs", "server.mjs"],
  ["helper/status.mjs", "status.mjs"],
  ["helper/tiktools.mjs", "tiktools.mjs"],
];

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a standard deterministic PKZIP archive (deflate) from `[zipPath, Buffer]` entries. */
export function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const compressed = deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed (2.0)
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(8, 8); // method: deflate
    local.writeUInt16LE(0, 10); // mod time (deterministic)
    local.writeUInt16LE(0x5b82, 12); // mod date (deterministic)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central directory header
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 flag
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5b82, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, eocd]);
}

export function buildHelperSourceZip(outFile = join(root, "release", "Frills-Helper-source.zip")) {
  const entries = SOURCE_FILES.map(([srcRel, dstName]) => [
    `frills-helper/${dstName}`,
    readFileSync(join(root, srcRel)),
  ]);
  const zip = buildZip(entries);
  mkdirSync(resolve(outFile, ".."), { recursive: true });
  writeFileSync(outFile, zip);
  return { outFile, bytes: zip.length, count: entries.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = buildHelperSourceZip();
  console.log(`Built ${res.outFile} (${(res.bytes / 1024).toFixed(1)} KB, ${res.count} files)`);
}
