// The Simple setup of the Actions editor in a real headless Chrome against the local server: ready-made actions to pick from (only the ones that
// work on the chosen platform), one plain sentence and a few blanks per action, Step 2 showing only what the actions need, the same actions in
// Advanced, and the Twitch follow box on the Actions page feeding a redeemed channel point reward to the overlay. No real Twitch, OBS or TikTok.
// Skipped on a computer with no Chrome or Edge.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome, launch, sleep, waitForServer } from "../scripts/lib/chrome.mjs";
import { decodeRules, encodeRules, FREE_ACTIONS_LIMIT, sanitizeRule } from "../src/js/actions.js";
import { recipeById } from "../src/js/actions-recipes.js";

const root = join(import.meta.dirname, "..");
if (!existsSync(join(root, "dist", "actions", "index.html"))) throw new Error("dist/ has no actions page. Run `npm run build` first (`npm test` does that for you).");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

const port = 5700 + Math.floor(Math.random() * 300);
const base = `http://localhost:${port}`;
const folder = mkdtempSync(join(tmpdir(), "frills-actions-simple-"));
const CODE = "abcdefghij654321";
const KEY = "k".repeat(32);
let server;
let page;

before(async () => {
  if (skip) return;
  server = spawn(process.execPath, ["scripts/serve.mjs", String(port)], { cwd: root, stdio: "ignore", env: { ...process.env, FEEDBACK_DB: join(folder, "db.sqlite") } });
  await waitForServer(base);
  page = await launch();
  await page.viewport(1280, 900);
  // Twitch's chat and OBS are never reached from the test
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };" });
});
after(async () => {
  await page?.close();
  server?.kill();
  await sleep(300);
  try { rmSync(folder, { recursive: true, force: true }); } catch { /* a temp folder */ }
});

const visible = (sel) => page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); return Boolean(n) && !n.hidden && n.offsetParent !== null; })()`);
const recipes = () => page.evaluate(`[...document.querySelectorAll(".act-recipe")].map((b) => b.dataset.recipe)`);
const link = () => page.evaluate(`document.getElementById("link").value`);
const linkRules = async () => {
  const raw = new URL(await link()).searchParams.get("rules");
  return raw ? decodeRules(raw, { limit: 100 }) : [];
};
const sentences = () => page.evaluate(`[...document.querySelectorAll(".act-quick__says")].map((n) => n.textContent)`);
const cards = () => page.evaluate(`document.querySelectorAll(".act-rule").length`);
const pick = (id) => page.evaluate(`document.querySelector('.act-recipe[data-recipe="${id}"]').click()`);
const open = async (path) => {
  await page.goto(`${base}${path}`, { settle: 500 });
  await page.evaluate(`localStorage.clear()`);
  await page.goto(`${base}${path}`, { settle: 900 });
  await page.evaluate(`document.getElementById("source-channel").value = "pond_cafe"; document.getElementById("source-channel").dispatchEvent(new Event("input", { bubbles: true }))`);
};
/** Types into the blank (inside the first quick card) whose label starts with `label`. */
const fill = (label, value) => page.evaluate(`(() => {
  const field = [...document.querySelector(".act-quick").querySelectorAll(".act-field")].find((f) => f.querySelector(".act-field__label").textContent.startsWith(${JSON.stringify(label)}));
  const input = field.querySelector("input, select");
  input.value = ${JSON.stringify(value)};
  input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
})()`);
/** Deletes every action, each with the Delete button of its sentence card (the page starts with the two every link starts with). */
const clearAll = async () => {
  while (await cards()) await page.evaluate(`[...document.querySelector(".act-quick__actions").querySelectorAll("button")].find((b) => b.textContent === "Delete").click()`);
};
const until = async (check, ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await check()) return; await sleep(100); }
  throw new Error("Timed out");
};

test("Simple setup: only the actions that work on TikTok are offered, the starters and builder are out of the way, and Step 2 says nothing needs connecting", { skip }, async () => {
  await open("/actions/?platform=tiktok");
  assert.equal(await page.evaluate(`document.body.dataset.editorMode`), "simple");
  assert.equal(await visible("#act-recipes"), true);
  assert.equal(await visible("#act-starters"), false, "the old starter chips belong to Advanced");
  const ids = await recipes();
  assert.ok(ids.includes("clip") && ids.includes("thank-gift") && ids.includes("thank-follow"));
  assert.ok(!ids.includes("reward-sound") && !ids.includes("sub-banner") && !ids.includes("bits-banner"), "no Twitch-only action on TikTok");
  // the two actions every link starts with, as sentences with their blanks, and OBS shown because they need it
  assert.equal(await cards(), 2);
  assert.deepEqual(await sentences(), ["When a mod types !clip, save a clip, then play a sound.", "When a mod types !replay, play an instant replay."]);
  assert.equal(await page.evaluate(`document.getElementById("act-connect").dataset.needsObs`), "true");
  assert.equal(await visible(".act-obs__core"), true);
  assert.equal(await visible("#act-s2-none"), false);
  await clearAll();
  assert.equal(await cards(), 0);
  assert.match(await page.evaluate(`document.querySelector("#act-rules").textContent`), /Pick what should happen above/);
  assert.equal(await page.evaluate(`document.getElementById("act-connect").dataset.needsObs`), "false");
  assert.equal(await visible(".act-obs__core"), false, "OBS has nothing to do now");
  assert.equal(await visible(".act-vts"), false);
  assert.equal(await visible("#act-s2-none"), true);
  assert.deepEqual(await linkRules(), [], "no rules left in the link");
});

test("Simple setup: picking an action shows one sentence and its blanks, the blanks change the link, and Step 2 shows what that action needs", { skip }, async () => {
  await open("/actions/?platform=tiktok");
  await clearAll();
  await pick("thank-gift");
  assert.equal(await cards(), 1);
  assert.deepEqual(await sentences(), ["When someone sends a gift worth 100 diamonds or more, show “Thank you!”, then play a sound."]);
  assert.equal(await visible(".act-obs__core"), false, "a banner and a sound connect nothing");
  assert.equal(await visible("#act-s2-none"), true);
  assert.equal(await visible(".act-rule__build"), false, "the builder is Advanced");
  // the card just picked is open, so its sentence and blanks show
  assert.equal(await page.evaluate(`document.querySelector(".act-rule").open`), true);
  assert.equal(await visible(".act-quick"), true);

  await fill("Smallest gift", "500");
  await fill("Banner title", "Big thanks");
  assert.deepEqual(await sentences(), ["When someone sends a gift worth 500 diamonds or more, show “Big thanks”, then play a sound."]);
  await fill("Wait between uses", "30");
  const rules = await linkRules();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].trigger.minDiamonds, 500);
  assert.equal(rules[0].steps[0].title, "Big thanks");
  assert.equal(rules[0].cooldownSec, 30);
  assert.equal(rules[0].recipe, "thank-gift");

  await pick("clip");
  assert.equal(await cards(), 2);
  assert.equal(await page.evaluate(`document.getElementById("act-connect").dataset.needsObs`), "true");
  assert.equal(await visible(".act-obs__core"), true, "Save a clip needs OBS, so the connection shows");
  assert.equal(await visible("#act-s2-none"), false);
  assert.equal(await visible(".act-vts"), false, "and nothing needs VTube Studio");
  assert.equal(await visible(".act-s2-hint"), true);

  // an action switched off needs nothing: Step 2 folds away again
  await page.evaluate(`document.querySelectorAll(".act-rule")[1].querySelector(".act-rule__on").click()`);
  assert.equal(await page.evaluate(`document.getElementById("act-connect").dataset.needsObs`), "false");
  assert.equal(await visible(".act-obs__core"), false);
});

test("Simple setup: a scene that is still empty is said out loud, and the sentence names it once it is typed", { skip }, async () => {
  await open("/actions/?platform=twitch");
  await clearAll();
  await pick("raid-scene");
  assert.equal(await visible(".act-quick__need"), true);
  assert.match(await page.evaluate(`document.querySelector(".act-quick__need").textContent`), /Fill in: Scene name/);
  assert.match((await sentences())[0], /switch to a scene for 20 seconds\.$/);
  await fill("Scene name", "Zoom Cam");
  assert.equal(await visible(".act-quick__need"), false);
  assert.match((await sentences())[0], /switch to “Zoom Cam” for 20 seconds\.$/);
  assert.equal((await linkRules())[0].steps[0].scene, "Zoom Cam");
});

test("Simple setup: Delete takes the action out, and the empty note comes back", { skip }, async () => {
  await open("/actions/?platform=tiktok");
  await clearAll();
  await pick("hype");
  assert.equal(await cards(), 1);
  await page.evaluate(`[...document.querySelectorAll(".act-quick__actions button")].find((b) => b.textContent === "Delete").click()`);
  assert.equal(await cards(), 0);
  assert.deepEqual(await linkRules(), []);
  assert.match(await page.evaluate(`document.querySelector("#act-rules").textContent`), /Pick what should happen above/);
});

test("Simple and Advanced show the same actions: Advanced has the builder and the starters, a change there shows in the sentence back in Simple", { skip }, async () => {
  await open("/actions/?platform=tiktok");
  await clearAll();
  await pick("clip");
  await page.evaluate(`document.querySelector('.ed-mode__btn[data-mode="advanced"]').click()`);
  await until(async () => (await page.evaluate(`document.body.dataset.editorMode`)) === "advanced");
  assert.equal(await visible("#act-starters"), true);
  assert.equal(await visible("#act-recipes"), false);
  assert.equal(await visible(".act-quick"), false);
  assert.equal(await visible(".act-rule__build"), true);
  assert.equal(await visible(".act-obs__core"), true, "Advanced always shows the connection");
  // change the command by hand in the builder
  await page.evaluate(`(() => {
    const field = [...document.querySelectorAll(".act-rule__build .act-field")].find((f) => f.querySelector(".act-field__label").textContent === "Command (after !)");
    const input = field.querySelector("input");
    input.value = "snap";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await page.evaluate(`document.querySelector('.ed-mode__btn[data-mode="simple"]').click()`);
  await until(async () => (await page.evaluate(`document.body.dataset.editorMode`)) === "simple");
  await until(async () => (await sentences())[0]?.includes("!snap"));
  assert.equal((await sentences())[0], "When a mod types !snap, save a clip, then play a sound.");
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("an action changed by hand into another kind loses its blanks but keeps its sentence", { skip }, async () => {
  await open("/actions/?platform=tiktok");
  await clearAll();
  await pick("thank-follow");
  await page.evaluate(`document.querySelector('.ed-mode__btn[data-mode="advanced"]').click()`);
  await until(async () => (await page.evaluate(`document.body.dataset.editorMode`)) === "advanced");
  await page.evaluate(`(() => {
    const field = [...document.querySelectorAll(".act-rule__build .act-field")].find((f) => f.querySelector(".act-field__label").textContent === "Trigger");
    const select = field.querySelector("select");
    select.value = "share";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await page.evaluate(`document.querySelector('.ed-mode__btn[data-mode="simple"]').click()`);
  await until(async () => (await page.evaluate(`document.body.dataset.editorMode`)) === "simple");
  await until(async () => (await sentences())[0]?.includes("shares your LIVE"));
  const labels = await page.evaluate(`[...document.querySelector(".act-quick").querySelectorAll(".act-field__label")].map((n) => n.textContent)`);
  assert.deepEqual(labels, ["Wait between uses (seconds)"], "only the wait is left to fill in");
});

test("the Twitch actions: the Twitch ones are offered, the follow box is on the page, and ticking it puts the code in the link (TikTok has neither)", { skip }, async () => {
  await open("/actions/?platform=twitch");
  await clearAll();
  const ids = await recipes();
  assert.ok(ids.includes("reward-sound") && ids.includes("sub-banner") && ids.includes("thank-follow"));
  assert.ok(!ids.includes("thank-gift") && !ids.includes("gift-scene"), "no TikTok gift action on Twitch");
  assert.equal(await visible(".followbox"), true);
  assert.ok(!(await link()).includes("follows="));
  await page.evaluate(`document.getElementById("follows-on").click()`);
  const code = await page.evaluate(`JSON.parse(localStorage.getItem("frills:twitch:bridge")).code`);
  assert.match(code, /^[A-Za-z0-9_-]{16}$/);
  assert.equal(new URL(await link()).searchParams.get("follows"), code);
  await pick("reward-banner");
  assert.match(await page.evaluate(`document.querySelector(".act-quick .ctl__hint")?.textContent ?? ""`), /In Step 4, log in with Twitch, tick Also show channel point rewards/, "a reward needs the Twitch login and the action says so");
  await page.evaluate(`[...document.querySelectorAll("#source .chip")].find((b) => b.textContent.trim() === "TikTok").click()`);
  assert.equal(await visible(".followbox"), false);
  assert.ok(!(await link()).includes("follows="));
  assert.ok((await recipes()).includes("thank-gift"), "the gallery follows the platform");
  assert.ok(!(await recipes()).includes("reward-sound"));
});

test("the overlay: a channel point reward put in the box runs the action (the banner shows the reward), and the same reward twice runs it once", { skip }, async () => {
  const rule = sanitizeRule({ ...recipeById("reward-banner").rule, id: "rw1" });
  const rules = encodeRules([rule], { limit: FREE_ACTIONS_LIMIT });
  await page.goto(`${base}/overlay/actions/?channel=pond_cafe&platform=twitch&follows=${CODE}&rules=${encodeURIComponent(rules)}`, { settle: 1500 });
  const post = async (body) => {
    const res = await fetch(`${base}/api/follows/${CODE}`, { method: "POST", headers: { origin: base, "x-key": KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  };
  await post({ id: "rd-1", user: "pond_pal", name: "Pond Pal", kind: "redeem", reward: "Hydrate!", cost: 300, input: "sip" });
  await until(async () => (await page.evaluate(`[...document.querySelectorAll(".actions__toast")].some((t) => t.textContent.includes("Pond Pal: Hydrate! sip"))`)));
  await post({ id: "rd-1", user: "pond_pal", name: "Pond Pal", kind: "redeem", reward: "Hydrate!", cost: 300, input: "sip" });
  await sleep(2500);
  assert.equal(await page.evaluate(`[...document.querySelectorAll(".actions__toast")].filter((t) => t.textContent.includes("Pond Pal: Hydrate! sip") && !t.classList.contains("actions__toast--out")).length <= 1`), true);
});
