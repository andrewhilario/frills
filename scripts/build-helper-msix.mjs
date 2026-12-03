// Packages `release/Frills-Helper.exe` into a Microsoft Store-ready Windows MSIX package
// (`release/Frills-Helper.msix`) using official Windows SDK tools (`makepri.exe` + `makeappx.exe`).
//
// For Microsoft Store Partner Center upload:
//   Set your reserved App Identity values in `msix.local.json` (gitignored) or env vars:
//     MSIX_IDENTITY_NAME      (from Partner Center -> Product management -> Product Identity -> Package/Identity/Name)
//     MSIX_PUBLISHER          (from Partner Center -> Package/Identity/Publisher, e.g. "CN=XXXXXXXX-XXXX-...")
//     MSIX_PUBLISHER_DISPLAY  (from Partner Center -> Package/Properties/PublisherDisplayName)
//     MSIX_DISPLAY_NAME       (default: "Frills PC Helper")
//   Then run:
//     npm run helper:build-msix
//   Upload the unsigned `release/Frills-Helper.msix` directly to Partner Center (Microsoft signs it for free!).

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { VERSION } from "../helper/server.mjs";
import { buildHelperExe } from "./build-helper-exe.mjs";
import { browser } from "./lib/chrome.mjs";

const xmlEsc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** Converts semver `"0.7.8"` into a 4-part Microsoft Store MSIX version `"0.7.8.0"`. */
export function toMsixVersion(version = VERSION) {
  const parts = String(version ?? "0.1.0")
    .trim()
    .replace(/^v/i, "")
    .split(".")
    .map((n) => Math.max(0, Math.min(65535, Number.parseInt(n, 10) || 0)));
  while (parts.length < 3) parts.push(0);
  // Store reserves the 4th segment (revision) for Store-managed updates, so always end in 0.
  return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
}

/** Generates a Microsoft Store Desktop Bridge (`runFullTrust`) `AppxManifest.xml`. */
export function renderAppxManifest({
  identityName = "Frills.PCHelper",
  publisher = "CN=FrillsLocalDev",
  publisherDisplayName = "Frills",
  displayName = "Frills PC Helper",
  version = VERSION,
  architecture = "x64",
} = {}) {
  const msixVersion = toMsixVersion(version);
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity
    Name="${xmlEsc(identityName)}"
    Publisher="${xmlEsc(publisher)}"
    Version="${xmlEsc(msixVersion)}"
    ProcessorArchitecture="${xmlEsc(architecture)}" />
  <Properties>
    <DisplayName>${xmlEsc(displayName)}</DisplayName>
    <PublisherDisplayName>${xmlEsc(publisherDisplayName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.22621.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application
      Id="FrillsPCHelper"
      Executable="Frills-Helper.exe"
      EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${xmlEsc(displayName)}"
        Description="Optional free local PC helper for Frills TikTok LIVE stream overlays. Reads public chat only with no TikTok login."
        BackgroundColor="#F7F5EE"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" ShortName="Frills Helper" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`;
}

/** Locates the newest installed x64 Windows SDK tool (`makeappx.exe`, `makepri.exe`, `signtool.exe`). */
export function findWindowsSdkTool(toolName, kitsRoot = "C:\\Program Files (x86)\\Windows Kits\\10\\bin") {
  if (!existsSync(kitsRoot)) return "";
  const versions = readdirSync(kitsRoot)
    .filter((d) => /^\d+\.\d+\.\d+\.\d+$/.test(d))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (let i = versions.length - 1; i >= 0; i--) {
    const candidate = join(kitsRoot, versions[i], "x64", toolName);
    if (existsSync(candidate)) return candidate;
  }
  return "";
}

/** Renders crisp Store & taskbar PNG assets directly from `public/favicon.svg` via headless Chrome. */
async function generateStoreIcons(assetsDir, svgContent) {
  mkdirSync(assetsDir, { recursive: true });
  const encodedSvg = Buffer.from(svgContent, "utf8").toString("base64");
  const iconDataUrl = `data:image/svg+xml;base64,${encodedSvg}`;

  const squareSpecs = [
    ["StoreLogo.scale-100.png", 50, 50, 74],
    ["StoreLogo.scale-200.png", 100, 100, 74],
    ["Square44x44Logo.scale-100.png", 44, 44, 82],
    ["Square44x44Logo.scale-200.png", 88, 88, 82],
    ["Square44x44Logo.targetsize-48.png", 48, 48, 84],
    ["Square44x44Logo.targetsize-256.png", 256, 256, 84],
    ["Square44x44Logo.targetsize-48_altform-unplated.png", 48, 48, 84],
    ["Square44x44Logo.targetsize-256_altform-unplated.png", 256, 256, 84],
    ["Square150x150Logo.scale-100.png", 150, 150, 62],
    ["Square150x150Logo.scale-200.png", 300, 300, 62],
  ];

  const wideSpecs = [
    ["Wide310x150Logo.scale-100.png", 310, 150],
    ["Wide310x150Logo.scale-200.png", 620, 300],
  ];

  await browser(async (page) => {
    for (const [name, w, h, pct] of squareSpecs) {
      const html = `<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;display:grid;place-items:center;background:transparent;"><img src="${iconDataUrl}" style="width:${pct}%;height:${pct}%;display:block;"></body></html>`;
      await page.viewport(w, h);
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { settle: 60 });
      writeFileSync(join(assetsDir, name), await page.screenshot({ transparent: true }));
    }
    for (const [name, w, h] of wideSpecs) {
      const iconPx = Math.round(h * 0.44);
      const titlePx = Math.round(h * 0.175);
      const subPx = Math.round(h * 0.1);
      const html = `<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center;gap:${Math.round(h * 0.12)}px;background:#F7F5EE;color:#12171B;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;"><img src="${iconDataUrl}" style="width:${iconPx}px;height:${iconPx}px;flex:none;"><div style="display:grid;gap:${Math.round(h * 0.03)}px;"><div style="font-size:${titlePx}px;font-weight:800;line-height:1.1;letter-spacing:-0.02em;">Frills PC Helper</div><div style="font-size:${subPx}px;font-weight:600;color:#475059;line-height:1.2;">TikTok LIVE Local Bridge</div></div></body></html>`;
      await page.viewport(w, h);
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { settle: 60 });
      writeFileSync(join(assetsDir, name), await page.screenshot({ transparent: false }));
    }
  });
}

function readLocalIdentity(root) {
  const file = join(root, "msix.local.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) || {};
  } catch (err) {
    throw new Error(`Could not parse msix.local.json: ${err.message}`);
  }
}

export async function buildHelperMsix({ root = join(import.meta.dirname, ".."), outDir = join(root, "release") } = {}) {
  if (process.platform !== "win32") {
    throw new Error("MSIX packaging requires Windows with the Windows 10/11 SDK installed.");
  }
  const makeappx = findWindowsSdkTool("makeappx.exe");
  const makepri = findWindowsSdkTool("makepri.exe");
  if (!makeappx || !makepri) {
    throw new Error("Windows SDK tools (makeappx.exe / makepri.exe) not found under C:\\Program Files (x86)\\Windows Kits\\10\\bin.");
  }

  const exePath = join(outDir, "Frills-Helper.exe");
  if (!existsSync(exePath)) {
    console.log("Frills-Helper.exe not found yet — building it first…");
    await buildHelperExe({ root, outDir });
  }

  const localCfg = readLocalIdentity(root);
  const identityName = (process.env.MSIX_IDENTITY_NAME ?? localCfg.identityName ?? "Frills.PCHelper").trim();
  const publisher = (process.env.MSIX_PUBLISHER ?? localCfg.publisher ?? "CN=FrillsLocalDev").trim();
  const publisherDisplayName = (process.env.MSIX_PUBLISHER_DISPLAY ?? localCfg.publisherDisplayName ?? "Frills").trim();
  const displayName = (process.env.MSIX_DISPLAY_NAME ?? localCfg.displayName ?? "Frills PC Helper").trim();
  const isStoreIdentity = publisher !== "CN=FrillsLocalDev" && identityName !== "Frills.PCHelper";

  const stageDir = join(outDir, "msix-stage");
  const assetsDir = join(stageDir, "Assets");
  const priConfigPath = join(outDir, "build", "priconfig.xml");
  const msixPath = join(outDir, "Frills-Helper.msix");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "build"), { recursive: true });
  mkdirSync(assetsDir, { recursive: true });

  console.log("1/4 Generating Microsoft Store PNG icons from public/favicon.svg…");
  const svg = readFileSync(join(root, "public", "favicon.svg"), "utf8");
  await generateStoreIcons(assetsDir, svg);

  console.log("2/4 Writing AppxManifest.xml & staging Frills-Helper.exe…");
  writeFileSync(
    join(stageDir, "AppxManifest.xml"),
    renderAppxManifest({ identityName, publisher, publisherDisplayName, displayName, version: VERSION }),
    "utf8",
  );
  copyFileSync(exePath, join(stageDir, "Frills-Helper.exe"));

  console.log("3/4 Compiling resources.pri (HiDPI & unplated taskbar icons)…");
  const cfgRun = spawnSync(makepri, ["createconfig", "/cf", priConfigPath, "/dq", "en-US", "/o"], { cwd: root, encoding: "utf8" });
  if (cfgRun.status !== 0) throw new Error(`makepri createconfig failed:\n${cfgRun.stdout}\n${cfgRun.stderr}`);
  const priRun = spawnSync(
    makepri,
    ["new", "/pr", stageDir, "/cf", priConfigPath, "/in", identityName, "/of", join(stageDir, "resources.pri"), "/o"],
    { cwd: root, encoding: "utf8" },
  );
  if (priRun.status !== 0) throw new Error(`makepri new failed:\n${priRun.stdout}\n${priRun.stderr}`);

  console.log("4/4 Packing release/Frills-Helper.msix via MakeAppx…");
  const packRun = spawnSync(makeappx, ["pack", "/d", stageDir, "/p", msixPath, "/o"], { cwd: root, encoding: "utf8" });
  if (packRun.status !== 0) throw new Error(`makeappx pack failed:\n${packRun.stdout}\n${packRun.stderr}`);

  const msixBytes = readFileSync(msixPath);
  const sha256 = createHash("sha256").update(msixBytes).digest("hex");
  const sizeMb = Number((msixBytes.length / (1024 * 1024)).toFixed(1));
  writeFileSync(join(outDir, "Frills-Helper.msix.sha256"), `${sha256}  Frills-Helper.msix\n`, "utf8");

  const manifest = {
    filename: "Frills-Helper.msix",
    version: toMsixVersion(VERSION),
    identityName,
    publisher,
    publisherDisplayName,
    displayName,
    isStoreIdentity,
    sha256,
    sizeBytes: msixBytes.length,
    sizeMb,
    builtAt: new Date().toISOString(),
  };
  writeFileSync(join(outDir, "msix-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  console.log(`\nBuilt ${msixPath}`);
  console.log(`  Identity:  ${identityName} (${publisher})`);
  console.log(`  Version:   ${manifest.version}`);
  console.log(`  Size:      ${sizeMb} MB (compressed MSIX — vs ${(statSync(exePath).size / (1024 * 1024)).toFixed(1)} MB raw .exe)`);
  console.log(`  SHA-256:   ${sha256}`);
  if (!isStoreIdentity) {
    console.log("\n  NOTE: Built with local placeholder identity (CN=FrillsLocalDev).");
    console.log("        Once your free Microsoft Store Partner Center account is ready, copy your");
    console.log("        Identity Name + Publisher CN=... into msix.local.json and re-run: npm run helper:build-msix\n");
  }
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildHelperMsix().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
