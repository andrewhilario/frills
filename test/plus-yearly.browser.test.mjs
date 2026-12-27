// The Monthly / Yearly choice for Frills Plus on the Plus page and the account page, in a real headless Chrome against the built site. The account service is a small stand-in here
// (this checks the PAGE: what it shows for each answer the Worker can give, and what it sends when someone pays); the Worker's own side is in plus-yearly.test.mjs.
// Skipped on a computer with no Chrome or Edge. `npm test` builds first.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launch } from "../scripts/lib/chrome.mjs";
import { createStatic } from "../scripts/lib/static.mjs";

const dist = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "plus", "index.html"))) throw new Error("dist/ has no Plus page. Run `npm run build` first (`npm test` does that for you).");
let skip = false;
try { findChrome(); } catch { skip = "No Chrome or Edge on this computer"; }

let server;
let base;
let page;
let me = { ok: true, signedIn: false, yearly: false };
let checkoutBodies = [];
before(async () => {
  if (skip) return;
  const files = createStatic(dist);
  server = http.createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    if (path === "/api/account/me") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(me)); return; }
    if (path === "/api/account/checkout" && req.method === "POST") {
      let raw = "";
      req.on("data", (chunk) => { raw += chunk; });
      req.on("end", () => {
        checkoutBodies.push(raw ? JSON.parse(raw) : {});
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, url: `${base}/pretend-checkout/` }));
      });
      return;
    }
    if (path === "/pretend-checkout/") { res.writeHead(200, { "content-type": "text/html" }); res.end("<title>Pretend checkout</title>"); return; }
    if (path.startsWith("/api/")) { res.writeHead(404, { "content-type": "application/json" }); res.end("{}"); return; }
    files(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  page = await launch();
  await page.viewport(1000, 900);
});
after(async () => {
  await page?.close();
  server?.closeAllConnections?.();
  server?.close();
});

const open = async (path, answer) => {
  me = answer;
  checkoutBodies = [];
  await page.goto(`${base}${path}`, { settle: 700 });
  await page.waitFor(`document.readyState === "complete"`);
  await new Promise((resolve) => setTimeout(resolve, 400));
};
const visible = (selector) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return Boolean(e) && !e.hidden && getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0; })()`);
const text = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() ?? null`);
const chips = () => page.evaluate(`[...document.querySelectorAll(".plan-pick .chip")].map((b) => [b.textContent, b.getAttribute("aria-pressed")])`);
const pick = (plan) => page.evaluate(`document.querySelector('.plan-pick .chip[data-plan="${plan}"]').click()`);
const signedIn = (over = {}) => ({ ok: true, signedIn: true, yearly: true, email: "streamer@example.com", checkout: true, portal: false, overlayLink: false, plus: null, ...over });
const problems = () => page.problems.filter((p) => !p.includes("/api/"));

test("Plus page, nobody signed in: monthly as always; with yearly on, one line says yearly exists and the sign-in form stays", { skip }, async () => {
  await open("/plus/", { ok: true, signedIn: false, yearly: false });
  assert.equal(await text(".plus-card__price"), "$5.99 / month");
  assert.equal(await visible("#plus-plan"), false);
  assert.equal(await visible("#plus-yearly-line"), false);
  assert.equal(await page.evaluate(`[...document.querySelectorAll("[data-yearly-only]")].every((e) => e.hidden)`), true, "nothing about a yearly price is shown while it is not on sale");
  assert.equal(await visible("#plus-inline-form"), true);

  await open("/plus/", { ok: true, signedIn: false, yearly: true });
  assert.equal(await visible("#plus-yearly-line"), true);
  assert.match(await text("#plus-yearly-line"), /monthly or yearly after you sign in/);
  assert.match(await text(".plus-card__alt"), /\$59\.99 a year, about two months free/);
  assert.equal(await visible("#plus-plan"), false, "the choice comes after signing in");
  assert.equal(await visible("#plus-inline-form"), true);
  assert.equal(await page.evaluate(`document.querySelectorAll("[data-yearly-only]:not([hidden])").length`) > 0, true, "the billing words say yearly exists");
  assert.match(await page.evaluate(`document.querySelector("[data-yearly-only]").textContent`), /\$59\.99 a year/);
  assert.deepEqual(problems(), []);
});

test("Plus page: the scene at the top changes when a theme is pressed, and price and sign-in come before the feature cards", { skip }, async () => {
  await open("/plus/", { ok: true, signedIn: false, yearly: false });
  for (const theme of ["neko", "night", "matcha"]) {
    await page.evaluate(`document.querySelector('[data-demo-theme="${theme}"]').click()`);
    await page.waitFor(`(() => { const i = document.getElementById("plus-demo-scene"); return i.src.endsWith("/plus-scene/${theme}.webp") && i.complete && i.naturalWidth === 1280; })()`);
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('[data-demo-theme][aria-pressed="true"]')].map((b) => b.dataset.demoTheme)`), [theme]);
  }
  assert.equal(await page.evaluate(`Boolean(document.getElementById("plus-inline-form").compareDocumentPosition(document.querySelector(".plus-highlights")) & Node.DOCUMENT_POSITION_FOLLOWING)`), true);
  assert.deepEqual(problems(), []);
});

test("Plus page, signed in with yearly on: Monthly is chosen first, Yearly changes the price words, and paying sends the chosen plan", { skip }, async () => {
  await open("/plus/", signedIn());
  assert.equal(await visible("#plus-plan"), true);
  assert.deepEqual(await chips(), [["Monthly $5.99", "true"], ["Yearly $59.99", "false"]]);
  assert.equal(await visible("#plus-yearly-line"), false, "the line for visitors who are not signed in is gone");
  assert.equal(await text(".plus-card__price"), "$5.99 / month");

  await pick("year");
  assert.deepEqual(await chips(), [["Monthly $5.99", "false"], ["Yearly $59.99", "true"]]);
  assert.equal(await text(".plus-card__price"), "$59.99 / year");
  assert.match(await text(".plus-card__meta"), /^Renews yearly until cancelled/);
  assert.equal(await text(".plus-card__top .acct-badge"), "Yearly");
  assert.match(await text(".plan-pick .form__hint"), /Paid once a year, about two months free.*150,000 AI voice characters every month/);
  assert.equal(await visible(".plus-promo"), false, "the founding offer is worded as a monthly price, so it is not shown with the yearly choice");

  await pick("month");
  assert.equal(await text(".plus-card__price"), "$5.99 / month");
  assert.match(await text(".plus-card__meta"), /^Renews monthly until cancelled/);
  assert.equal(await text(".plus-card__top .acct-badge"), "Monthly");
  assert.equal(await visible(".plus-promo"), true, "and it is back with the monthly one");

  await pick("year");
  await page.evaluate(`document.getElementById("plus-direct-buy").click()`);
  await page.waitFor(`location.pathname === "/pretend-checkout/"`, { timeout: 5000 });
  assert.deepEqual(checkoutBodies, [{ plan: "year" }]);

  await open("/plus/", signedIn());
  await page.evaluate(`document.getElementById("plus-direct-buy").click()`);
  await page.waitFor(`location.pathname === "/pretend-checkout/"`, { timeout: 5000 });
  assert.deepEqual(checkoutBodies, [{}], "monthly sends nothing extra, the way it always did");
  assert.deepEqual(problems(), []);
});

test("Plus page, signed in with yearly off (or already on Plus): no choice is offered", { skip }, async () => {
  await open("/plus/", signedIn({ yearly: false }));
  assert.equal(await visible("#plus-plan"), false);
  assert.equal(await visible("#plus-direct-buy"), true);
  assert.equal(await text(".plus-card__price"), "$5.99 / month");

  await open("/plus/", signedIn({ plus: { status: "active", active: true, renewsAt: Date.now() + 86_400_000 * 20, used: 0, limit: 150000 }, checkout: false }));
  assert.equal(await visible("#plus-plan"), false);
  assert.equal(await visible("#plus-direct-buy"), false);
  assert.deepEqual(problems(), []);
});

test("account page: the choice sits above Get Frills Plus, Yearly is sent when paying, and it is gone once Plus is on", { skip }, async () => {
  await open("/account/", signedIn());
  assert.equal(await visible("#acct-plan"), true);
  assert.deepEqual(await chips(), [["Monthly $5.99", "true"], ["Yearly $59.99", "false"]]);
  assert.equal(await visible("#acct-promo"), true, "the founding offer is shown with the monthly price");
  await pick("year");
  assert.equal(await visible("#acct-promo"), false);
  await page.evaluate(`document.getElementById("acct-buy").click()`);
  await page.waitFor(`location.pathname === "/pretend-checkout/"`, { timeout: 5000 });
  assert.deepEqual(checkoutBodies, [{ plan: "year" }]);

  await open("/account/", signedIn({ yearly: false }));
  assert.equal(await visible("#acct-plan"), false);
  assert.equal(await visible("#acct-buy"), true);

  await open("/account/", signedIn({ plus: { status: "active", active: true, renewsAt: Date.now() + 86_400_000 * 300, used: 0, limit: 150000 }, checkout: false }));
  assert.equal(await visible("#acct-plan"), false);
  assert.equal(await visible("#acct-buy"), false);
  assert.deepEqual(problems(), []);
});

test("the choice stays on one line and inside the screen from a 320 px phone up", { skip }, async () => {
  for (const [path, id] of [["/plus/", "plus-plan"], ["/account/", "acct-plan"]]) {
    for (const width of [320, 375, 414, 768, 1280]) {
      await page.viewport(width, 900);
      await open(path, signedIn());
      const got = await page.evaluate(`(() => {
        const d = document.documentElement;
        const chips = [...document.querySelectorAll("#${id} .chip")].map((c) => { const r = c.getBoundingClientRect(); return { h: Math.round(r.height), w: Math.round(r.width), right: Math.round(r.right) }; });
        const hint = document.querySelector("#${id} .form__hint").getBoundingClientRect();
        return { overflow: d.scrollWidth - d.clientWidth, chips, hintRight: Math.round(hint.right), vw: d.clientWidth };
      })()`);
      assert.ok(got.overflow <= 0, `${path} at ${width}: the page does not scroll sideways (${got.overflow})`);
      assert.equal(got.chips.length, 2);
      for (const c of got.chips) {
        assert.ok(c.h >= 44 && c.h <= 48, `${path} at ${width}: each chip is one line, 44 px tall (${c.h})`);
        assert.ok(c.right <= got.vw, `${path} at ${width}: each chip is inside the screen`);
      }
      assert.ok(got.hintRight <= got.vw, `${path} at ${width}: the explanation is inside the screen`);
    }
  }
  await page.viewport(1000, 900);
});
