// Packages Frills PC Helper (local bridge mode) into a standalone single-file executable
// using Node.js 22 Single Executable Applications (SEA) + esbuild + postject.
//
// Outputs under release/ (gitignored):
//   - release/Frills-Helper.exe
//   - release/Frills-Helper.exe.sha256
//   - release/manifest.json
//
// Usage:
//   npm run helper:build-exe

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { inject } from "postject";
import { VERSION } from "../helper/server.mjs";

const SEA_SENTINEL_FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

/**
 * Strips any existing Authenticode signature from a Windows PE32 / PE32+ executable buffer.
 * Node.js ships `node.exe` signed by the Node.js Foundation; injecting the SEA resource without
 * stripping the old signature leaves a `HashMismatch` signature instead of a clean unsigned PE.
 */
export function stripPeSignature(input) {
  const buf = Buffer.from(input);
  if (buf.length < 0x100 || buf[0] !== 0x4d || buf[1] !== 0x5a) return buf; // not MZ
  const peOffset = buf.readUInt32LE(0x3c);
  if (peOffset + 0x100 > buf.length) return buf;
  if (buf.readUInt32LE(peOffset) !== 0x00004550) return buf; // not "PE\0\0"
  const optOffset = peOffset + 24;
  const magic = buf.readUInt16LE(optOffset);
  if (magic !== 0x10b && magic !== 0x20b) return buf; // neither PE32 nor PE32+
  const dataDirOffset = optOffset + (magic === 0x20b ? 112 : 96);
  const numDataDirs = buf.readUInt32LE(dataDirOffset - 4);
  if (numDataDirs <= 4) return buf;
  const securityEntryOffset = dataDirOffset + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY
  const certOffset = buf.readUInt32LE(securityEntryOffset);
  const certSize = buf.readUInt32LE(securityEntryOffset + 4);
  if (!certOffset || !certSize) return buf;
  // Clear CheckSum (optOffset + 64) and Security Directory entry
  buf.writeUInt32LE(0, optOffset + 64);
  buf.writeUInt32LE(0, securityEntryOffset);
  buf.writeUInt32LE(0, securityEntryOffset + 4);
  // Truncate trailing certificate table when located at EOF (standard for Authenticode)
  if (certOffset < buf.length && certOffset + certSize >= buf.length - 8) {
    return buf.subarray(0, certOffset);
  }
  return buf;
}

export async function buildHelperExe({ root = join(import.meta.dirname, ".."), outDir = join(root, "release") } = {}) {
  const helperNodeModules = join(root, "helper", "node_modules");
  if (!existsSync(join(helperNodeModules, "tiktok-live-connector")) || !existsSync(join(helperNodeModules, "@tiktool", "live"))) {
    throw new Error("Helper dependencies missing. Run: npm run tiktok:setup");
  }
  const buildDir = join(outDir, "build");
  mkdirSync(buildDir, { recursive: true });

  const bundlePath = join(buildDir, "frills-helper-bridge.cjs");
  const blobPath = join(buildDir, "sea-prep.blob");
  const seaConfigPath = join(buildDir, "sea-config.json");
  const filename = process.platform === "win32" ? "Frills-Helper.exe" : "frills-helper";
  const exePath = join(outDir, filename);

  console.log(`1/4 Bundling Frills PC Helper v${VERSION} (with TikTok connectors)…`);
  await esbuild.build({
    entryPoints: [join(root, "helper", "bridge-entry.mjs")],
    outfile: bundlePath,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    nodePaths: [helperNodeModules],
    // Optional native perf addons of `ws` (pure-JS fallback is built into ws) and local-only SQLite dev helper
    external: ["bufferutil", "utf-8-validate"],
    logLevel: "warning",
  });
  const bundleKb = Math.round(statSync(bundlePath).size / 1024);
  console.log(`    Bundled JS: ${bundleKb} KB`);

  console.log("2/4 Generating Node.js SEA preparation blob…");
  writeFileSync(
    seaConfigPath,
    JSON.stringify(
      {
        main: bundlePath,
        output: blobPath,
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: true,
      },
      null,
      2,
    ),
  );
  const prep = spawnSync(process.execPath, ["--experimental-sea-config", seaConfigPath], { cwd: root, encoding: "utf8" });
  if (prep.status !== 0) {
    throw new Error(`Node SEA prep failed:\n${prep.stderr || prep.stdout}`);
  }

  console.log("3/4 Preparing runtime binary and injecting SEA blob…");
  copyFileSync(process.execPath, exePath);
  if (process.platform === "win32") {
    const stripped = stripPeSignature(readFileSync(exePath));
    writeFileSync(exePath, stripped);
  }
  const blob = readFileSync(blobPath);
  await inject(exePath, "NODE_SEA_BLOB", blob, {
    sentinelFuse: SEA_SENTINEL_FUSE,
    ...(process.platform === "darwin" ? { machoSegmentName: "NODE_SEA" } : {}),
  });

  console.log("4/4 Computing SHA-256 checksum & manifest…");
  const exeBytes = readFileSync(exePath);
  const sha256 = createHash("sha256").update(exeBytes).digest("hex");
  const sizeBytes = exeBytes.length;
  const sizeMb = Number((sizeBytes / (1024 * 1024)).toFixed(1));
  const shaFile = join(outDir, `${filename}.sha256`);
  const manifestFile = join(outDir, "manifest.json");
  writeFileSync(shaFile, `${sha256}  ${filename}\n`, "utf8");
  const manifest = {
    filename,
    version: VERSION,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    sha256,
    sizeBytes,
    sizeMb,
    builtAt: new Date().toISOString(),
  };
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  console.log(`\nBuilt ${exePath}`);
  console.log(`  Version: v${VERSION}`);
  console.log(`  Size:    ${sizeMb} MB (${sizeBytes.toLocaleString("en-US")} bytes)`);
  console.log(`  SHA-256: ${sha256}`);
  console.log(`  Files:   ${filename}, ${filename}.sha256, manifest.json\n`);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildHelperExe().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
