// Makes the three pictures at the top of the Frills Plus page (public/plus-scene/): the real overlays in their practice mode, laid out like a 1-Link Master Scene, in three of
// the themes the account page's "Apply theme to all overlays" button offers. The looks come from the same function that button uses, so the pictures show what it really does.
// Run after a build: node build.mjs && node scripts/make-plus-scene.mjs

import http from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { launch, sleep } from "./lib/chrome.mjs";
import { GLOBAL_THEMES, applyThemeToQuery } from "../worker/cloud-overlays.mjs";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
const out = join(root, "public", "plus-scene");
const THEMES = ["neko", "matcha", "night"];
const WIDTH = 1600; // the picture is saved at 1280 x 720
const HEIGHT = 900;
/** kind, its page, its settings, and where it sits in the scene (percent). */
const LAYERS = [
  ["timer", "/overlay/timer/", "demo=1&platform=tiktok&start=90", [2, 3, 27, 30]],
  ["alerts", "/overlay/alerts/", "demo=1&platform=tiktok&only=follow&pace=7000", [30, 8, 40, 36]],
  ["chat", "/overlay/", "demo=1&platform=tiktok&pace=1300&max=4", [2, 34, 29, 64]],
  ["goal", "/overlay/goal/", "demo=1&platform=tiktok&type=follow&label=Follows&goal=200&start=120&pace=2500", [30, 66, 40, 33]],
  ["jar", "/overlay/jar/", "demo=1&platform=tiktok&pace=450", [71, 18, 28, 80]],
];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
// The same made-up viewers and gifts in every picture, so only the theme changes between them.
const SEED = `<script>{let s=7;Math.random=()=>{s=(s*1664525+1013904223)%4294967296;return s/4294967296}}</script>`;

const scene = (theme) => `<!doctype html><style>body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:#191d2d}p{position:absolute;left:30%;width:40%;top:44%;margin:0;text-align:center;font:600 30px sans-serif;color:#aab0c4}iframe{position:absolute;border:0}</style><p>Your game or camera</p>${LAYERS.map(
  ([kind, path, query, [x, y, w, h]]) => `<iframe src="${path}?${applyThemeToQuery(kind, query, theme).replaceAll("&", "&amp;")}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"></iframe>`,
).join("")}`;

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const theme = /^\/scene\/(\w+)$/.exec(pathname)?.[1];
  let file = join(dist, decodeURIComponent(pathname));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (theme && !GLOBAL_THEMES[theme]) { res.writeHead(404); return res.end(); }
  if (!theme && !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": theme ? TYPES[".html"] : TYPES[extname(file)] ?? "application/octet-stream" });
  if (theme) return res.end(scene(theme));
  const body = readFileSync(file);
  res.end(extname(file) === ".html" ? body.toString("utf8").replace("<head>", `<head>${SEED}`) : body);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
mkdirSync(out, { recursive: true });
const page = await launch();
try {
  await page.viewport(WIDTH, HEIGHT);
  for (const theme of process.argv[2] ? [process.argv[2]] : THEMES) {
    await page.goto(`http://127.0.0.1:${server.address().port}/scene/${theme}`, { settle: 500 });
    await sleep(7000); // (the jar fills, chat arrives)
    await page.waitFor(`[...document.querySelectorAll("iframe")].some((f) => f.src.includes("/alerts/") && /followed/.test(f.contentDocument.body.innerText))`, { timeout: 15000 });
    await sleep(900); // (the alert has finished coming in)
    const { data } = await page.send("Page.captureScreenshot", { format: "webp", quality: 82, clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT, scale: 0.8 } });
    writeFileSync(join(out, `${theme}.webp`), Buffer.from(data, "base64"));
    console.log(`${theme}.webp`, Math.round(Buffer.from(data, "base64").length / 1024), "KB");
  }
} finally {
  await page.close();
  server.close();
}
