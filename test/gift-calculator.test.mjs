import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CURRENCIES,
  TIKTOK_GIFTS,
  calcBundle,
  calcGiftValue,
  formatMoney,
  searchGifts,
  tierForCoins,
} from "../src/js/tiktok-gifts.js";

describe("TikTok LIVE Gift Calculator & Catalog", () => {
  it("contains sorted unique gifts covering Rose through Universe", () => {
    assert.ok(TIKTOK_GIFTS.length >= 45);
    const names = TIKTOK_GIFTS.map((g) => g.gift.toLowerCase());
    assert.equal(new Set(names).size, names.length, "gift names must be unique");
    assert.ok(names.includes("rose"));
    assert.ok(names.includes("galaxy"));
    assert.ok(names.includes("lion"));
    assert.ok(names.includes("universe"));

    for (let i = 1; i < TIKTOK_GIFTS.length; i++) {
      assert.ok(TIKTOK_GIFTS[i].coins >= TIKTOK_GIFTS[i - 1].coins, "catalog stays sorted by coins ascending");
    }
  });

  it("computes creator payout, web cost, and app cost accurately across currencies", () => {
    const galaxyUsd = calcGiftValue(1000, "USD");
    assert.equal(galaxyUsd.coins, 1000);
    assert.equal(Number(galaxyUsd.creatorPayout.toFixed(2)), 5.0);
    assert.equal(Number(galaxyUsd.webCost.toFixed(2)), 10.6);
    assert.equal(Number(galaxyUsd.appCost.toFixed(2)), 14.0);

    const galaxyJpy = calcGiftValue(1000, "JPY");
    assert.equal(formatMoney(galaxyJpy.creatorPayout, "JPY"), `¥${(5 * CURRENCIES.JPY.rate).toLocaleString("en-US", { maximumFractionDigits: 0 })}`);

    const clamped = calcGiftValue(-50, "USD");
    assert.equal(clamped.coins, 0);
    assert.equal(clamped.creatorPayout, 0);
  });

  it("filters gifts by search query, coin value, and tier", () => {
    assert.equal(tierForCoins(1), "starter");
    assert.equal(tierForCoins(500), "mid");
    assert.equal(tierForCoins(1000), "big");
    assert.equal(tierForCoins(29999), "mega");

    const galaxies = searchGifts("galaxy", "all");
    assert.ok(galaxies.some((g) => g.gift === "Galaxy" && g.coins === 1000));

    const byCoins = searchGifts("29999", "mega");
    assert.equal(byCoins.length, 1);
    assert.equal(byCoins[0].gift, "Lion");

    const allMega = searchGifts("", "mega");
    assert.ok(allMega.every((g) => g.coins >= 10000));
  });

  it("totals multi-gift stream bundles accurately", () => {
    const summary = calcBundle([
      { id: "galaxy", gift: "Galaxy", coins: 1000, qty: 5 },
      { id: "rose", gift: "Rose", coins: 1, qty: 20 },
      { id: "zero", gift: "Ignored", coins: 50, qty: 0 },
    ], "USD");
    assert.equal(summary.rows.length, 2);
    assert.equal(summary.totalItems, 25);
    assert.equal(summary.coins, 5020);
    assert.equal(Number(summary.creatorPayout.toFixed(2)), 25.1);
  });
});
