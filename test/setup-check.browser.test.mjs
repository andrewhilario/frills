// "Check my setup" in a real headless Chrome: the button sits beside "Copy link" in the editors, asks the server about the account in the link, and says in plain
// words what it found. The server's answer is made up here (the real Worker's part is in seen.test.mjs). Skipped on a computer with no Chrome or Edge.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch } from "../scripts/lib/chrome.mjs";
import { createStatic } from "../scripts/lib/static.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "editor", "index.html"))) throw new Error("dist/ is empty. Run `npm run build` first (`npm test` does that for you).");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

let server;
let base;
let page;
let answer = { ok: true, enabled: true, seen: {} };
const asked = [];
before(async () => {
  if (skip) return;
  const files = createStatic(dist);
  server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/seen")) {
      asked.push(new URL(req.url, "http://x").searchParams.get("a"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
      return;
    }
    files(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  page = await launch();
  await page.viewport(1280, 900);
});
after(async () => {
  await page?.close();
  server?.closeAllConnections?.();
  server?.close();
});

const type = (selector, value) => page.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const text = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`);
const press = () => page.evaluate(`document.querySelector("[data-setup-check]").click()`);

test("editor: the button sits beside Copy link, and with no name yet it says the link isn't ready, without asking the server", { skip }, async () => {
  asked.length = 0;
  await page.goto(base + "/editor/", { settle: 700 });
  assert.equal(await page.evaluate(`[...document.querySelectorAll(".linkfield__actions .btn")].map((b) => b.textContent.trim()).join("|")`), "Copy link|Check my setup");
  assert.equal(await page.evaluate(`document.querySelector(".linkfield__check").hidden`), true, "nothing is shown until it is pressed");
  await press();
  await page.waitFor(`!document.querySelector(".linkfield__check").hidden`);
  assert.equal(await text(".linkfield__check-title"), "Your link isn't ready yet.");
  assert.equal(await page.evaluate(`document.querySelector(".linkfield__check").dataset.state`), "wait");
  assert.deepEqual(asked, []);
});

test("editor: an overlay the server has not seen says what to do, and the same press finds it once it opened", { skip }, async () => {
  asked.length = 0;
  answer = { ok: true, enabled: true, seen: {} };
  await page.goto(base + "/editor/", { settle: 700 });
  await type("#source-channel", "Pond.Pal");
  await page.waitFor(`document.getElementById("link").value.includes("pond.pal")`);
  await press();
  await page.waitFor(`document.querySelector(".linkfield__check")?.dataset.state === "missing"`);
  assert.equal(await text(".linkfield__check-title"), "Your chat overlay hasn't opened in the last hour.");
  assert.deepEqual(await page.evaluate(`[...document.querySelectorAll(".linkfield__check-links a")].map((a) => a.getAttribute("href"))`), ["/guides/obs/", "/guides/live-studio/"]);
  assert.equal(await text("[data-setup-check]"), "Check again");
  assert.deepEqual(asked, ["tiktok:pond.pal"], "the account in the link, cleaned, and nothing else");
  answer = { ok: true, enabled: true, seen: { chat: 75 } };
  await press();
  await page.waitFor(`document.querySelector(".linkfield__check")?.dataset.state === "found"`);
  assert.equal(await text(".linkfield__check-title"), "Found it. Your chat overlay opened a minute ago.");
  assert.equal(await page.evaluate(`document.querySelector("[data-setup-check]").disabled`), false);
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("editor: the practice name is never checked, and a server that can't answer says so plainly", { skip }, async () => {
  asked.length = 0;
  await page.goto(base + "/editor/", { settle: 700 });
  await type("#source-channel", "frills_demo");
  await page.waitFor(`document.getElementById("link").value.includes("frills_demo")`);
  await press();
  await page.waitFor(`!document.querySelector(".linkfield__check").hidden`);
  assert.equal(await text(".linkfield__check-title"), "That's the practice name.");
  assert.deepEqual(asked, []);
  await type("#source-channel", "pond.pal");
  await page.waitFor(`document.getElementById("link").value.includes("pond.pal")`);
  answer = { ok: false };
  await press();
  await page.waitFor(`document.querySelector(".linkfield__check")?.dataset.state === "unknown"`);
  assert.equal(await text(".linkfield__check-title"), "Couldn't check right now.");
});

test("actions: the button asks about the Actions overlay of the name in the link, and finds it", { skip }, async () => {
  asked.length = 0;
  answer = { ok: true, enabled: true, seen: {} };
  await page.goto(base + "/actions/", { settle: 900 });
  assert.equal(await page.evaluate(`[...document.querySelectorAll(".linkfield__actions .btn")].map((b) => b.textContent.trim()).join("|")`), "Copy link|Check my setup");
  await type("#source-channel", "Pond.Pal");
  await page.waitFor(`document.getElementById("link").value.includes("/overlay/actions/")`);
  await press();
  await page.waitFor(`document.querySelector(".linkfield__check")?.dataset.state === "missing"`);
  assert.equal(await text(".linkfield__check-title"), "Your actions overlay hasn't opened in the last hour.");
  assert.deepEqual(asked, ["tiktok:pond.pal"]);
  answer = { ok: true, enabled: true, seen: { actions: 20 } };
  await press();
  await page.waitFor(`document.querySelector(".linkfield__check")?.dataset.state === "found"`);
  assert.equal(await text(".linkfield__check-title"), "Found it. Your actions overlay opened just now.");
  assert.match(await text(".linkfield__check-body"), /Shutdown source when not visible unticked/);
  assert.deepEqual(page.problems, [], page.problems.join(" | "));
});

test("the button is on every editor that has a link box", { skip }, async () => {
  for (const path of ["/alerts/", "/jar/", "/goal/", "/matcha/", "/timer/", "/actions/"]) {
    await page.goto(base + path, { settle: 600 });
    const count = await page.evaluate(`document.querySelectorAll("[data-setup-check]").length`);
    assert.ok(count >= 1, `${path} has the button`);
    assert.equal(await page.evaluate(`document.querySelectorAll(".linkfield").length`), count, `${path}: one per link box`);
  }
});

test("Stream Outline has no name in its link, so it has no button that could never find anything", { skip }, async () => {
  await page.goto(base + "/outline/", { settle: 600 });
  assert.equal(await page.evaluate(`document.querySelectorAll("[data-setup-check]").length`), 0);
});
