// Shared TikTok LIVE Gift Catalog & Coin/Diamond Calculator (pure module, tested in Node).
// Pricing notes:
//   - On TikTok LIVE, 1 Gift Coin sent by a viewer converts into ~0.5 Creator Diamonds (~$0.005 USD baseline).
//   - Viewer recharge cost is roughly ~$0.0105 USD per coin on TikTok Web (recharge.tiktok.com) and ~$0.0138 USD
//     per coin via iOS/Android in-app purchases due to mobile app store fees. Actual pricing varies by region.

import { GALLERY_CATALOG, normalizeGiftKey } from "./gallery.js";

/** Approximate exchange multipliers from USD for display estimates. */
export const CURRENCIES = Object.freeze({
  USD: { code: "USD", symbol: "$", name: "US Dollar ($)", rate: 1, decimals: 2 },
  EUR: { code: "EUR", symbol: "€", name: "Euro (€)", rate: 0.92, decimals: 2 },
  GBP: { code: "GBP", symbol: "£", name: "British Pound (£)", rate: 0.79, decimals: 2 },
  CAD: { code: "CAD", symbol: "C$", name: "Canadian Dollar (C$)", rate: 1.38, decimals: 2 },
  AUD: { code: "AUD", symbol: "A$", name: "Australian Dollar (A$)", rate: 1.54, decimals: 2 },
  PHP: { code: "PHP", symbol: "₱", name: "Philippine Peso (₱)", rate: 58.0, decimals: 2 },
  JPY: { code: "JPY", symbol: "¥", name: "Japanese Yen (¥)", rate: 152.0, decimals: 0 },
});

export const RATES_USD = Object.freeze({
  webPerCoin: 0.0106,     // approx TikTok Web recharge cost per coin
  appPerCoin: 0.014,      // approx iOS / Android in-app recharge cost per coin
  creatorPerCoin: 0.005,  // approx creator diamond payout baseline (~50% of 1¢ coin value)
});

/** Additional widely-sent TikTok LIVE gifts beyond GALLERY_CATALOG. */
const EXTRA_GIFTS = [
  { gift: "Glow Stick", coins: 1, tier: "starter" },
  { gift: "Love You", coins: 1, tier: "starter" },
  { gift: "Rosa", coins: 10, tier: "starter" },
  { gift: "Friendship Necklace", coins: 10, tier: "starter" },
  { gift: "Tiny Diny", coins: 10, tier: "starter" },
  { gift: "White Rose", coins: 15, tier: "starter" },
  { gift: "Capybara", coins: 30, tier: "starter" },
  { gift: "Paper Heart", coins: 50, tier: "starter" },
  { gift: "Origami", coins: 99, tier: "starter" },
  { gift: "Hat and Mustache", coins: 99, tier: "starter" },
  { gift: "Cap", coins: 99, tier: "starter" },
  { gift: "Mishka Bear", coins: 100, tier: "mid" },
  { gift: "Hearts", coins: 199, tier: "mid" },
  { gift: "Pinch Cheek", coins: 199, tier: "mid" },
  { gift: "Boxing Gloves", coins: 299, tier: "mid" },
  { gift: "Rosa Nebula", coins: 299, tier: "mid" },
  { gift: "Forever Rosa", coins: 399, tier: "mid" },
  { gift: "Coral", coins: 499, tier: "mid" },
  { gift: "You're Awesome", coins: 500, tier: "mid" },
  { gift: "Train", coins: 899, tier: "mid" },
  { gift: "Fireworks", coins: 1088, tier: "big" },
  { gift: "Diamond Tree", coins: 1088, tier: "big" },
  { gift: "Disco Ball", coins: 1000, tier: "big" },
  { gift: "Garland Headpiece", coins: 1500, tier: "big" },
  { gift: "Motorcycle", coins: 2988, tier: "big" },
  { gift: "Meteor Shower", coins: 3000, tier: "big" },
  { gift: "Ferris Wheel", coins: 3000, tier: "big" },
  { gift: "Private Jet", coins: 4888, tier: "big" },
  { gift: "Unicorn Fantasy", coins: 5000, tier: "big" },
  { gift: "Sports Car", coins: 7000, tier: "big" },
  { gift: "Interstellar", coins: 10000, tier: "mega" },
  { gift: "Falcon", coins: 10999, tier: "mega" },
  { gift: "Planet", coins: 15000, tier: "mega" },
  { gift: "Castle Fantasy", coins: 20000, tier: "mega" },
  { gift: "TikTok Shuttle", coins: 20000, tier: "mega" },
  { gift: "Phoenix", coins: 25999, tier: "mega" },
  { gift: "Zeus", coins: 34000, tier: "mega" },
  { gift: "TikTok Stars", coins: 39999, tier: "mega" },
];

export function tierForCoins(coins) {
  const n = Number(coins) || 0;
  if (n >= 10000) return "mega";
  if (n >= 1000) return "big";
  if (n >= 100) return "mid";
  return "starter";
}

function buildCatalog() {
  const seen = new Set();
  const list = [];
  for (const g of GALLERY_CATALOG) {
    const key = normalizeGiftKey(g.gift);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      id: key.replace(/[^a-z0-9]+/g, "-"),
      gift: g.gift,
      coins: g.diamonds,
      tier: tierForCoins(g.diamonds),
    });
  }
  for (const g of EXTRA_GIFTS) {
    const key = normalizeGiftKey(g.gift);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      id: key.replace(/[^a-z0-9]+/g, "-"),
      gift: g.gift,
      coins: g.coins,
      tier: g.tier || tierForCoins(g.coins),
    });
  }
  return list.sort((a, b) => a.coins - b.coins || a.gift.localeCompare(b.gift));
}

export const TIKTOK_GIFTS = Object.freeze(buildCatalog());

export const GIFT_TIERS = Object.freeze([
  ["all", "All gifts"],
  ["starter", "1 – 99 coins"],
  ["mid", "100 – 999 coins"],
  ["big", "1,000 – 9,999"],
  ["mega", "10,000+ Mega"],
]);

/** Convert any coin count into estimated viewer web cost, viewer app cost, and creator payout. */
export function calcGiftValue(rawCoins, currencyCode = "USD") {
  const coins = Math.max(0, Math.min(100_000_000, Math.round(Number(rawCoins) || 0)));
  const cur = CURRENCIES[currencyCode] ?? CURRENCIES.USD;
  const webUsd = coins * RATES_USD.webPerCoin;
  const appUsd = coins * RATES_USD.appPerCoin;
  const creatorUsd = coins * RATES_USD.creatorPerCoin;
  return {
    coins,
    currency: cur.code,
    webCost: webUsd * cur.rate,
    appCost: appUsd * cur.rate,
    creatorPayout: creatorUsd * cur.rate,
  };
}

/** Format a numeric amount cleanly for the selected currency. */
export function formatMoney(amount, currencyCode = "USD") {
  const cur = CURRENCIES[currencyCode] ?? CURRENCIES.USD;
  const num = Number.isFinite(amount) ? amount : 0;
  const formatted = num.toLocaleString("en-US", {
    minimumFractionDigits: cur.decimals,
    maximumFractionDigits: cur.decimals,
  });
  return `${cur.symbol}${formatted}`;
}

/** Filter the TikTok LIVE gift catalog by text search and optional tier. */
export function searchGifts(query = "", tier = "all") {
  const q = normalizeGiftKey(query);
  const wantTier = tier && tier !== "all" ? tier : "";
  return TIKTOK_GIFTS.filter((item) => {
    if (wantTier && item.tier !== wantTier) return false;
    if (!q) return true;
    return normalizeGiftKey(item.gift).includes(q) || String(item.coins).includes(q);
  });
}

/** Compute totals across a multi-gift bundle: [{ gift, coins, qty }]. */
export function calcBundle(items = [], currencyCode = "USD") {
  let totalCoins = 0;
  let totalItems = 0;
  const rows = [];
  for (const raw of items) {
    const qty = Math.max(0, Math.min(9999, Math.round(Number(raw?.qty) || 0)));
    const coins = Math.max(0, Math.round(Number(raw?.coins) || 0));
    if (qty <= 0 || coins <= 0) continue;
    const subtotalCoins = qty * coins;
    totalCoins += subtotalCoins;
    totalItems += qty;
    rows.push({
      id: String(raw.id || normalizeGiftKey(raw.gift)),
      gift: String(raw.gift || "Gift"),
      coins,
      qty,
      subtotalCoins,
    });
  }
  return {
    rows,
    totalItems,
    ...calcGiftValue(totalCoins, currencyCode),
  };
}
