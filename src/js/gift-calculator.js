// Interactive TikTok LIVE Gift Calculator & Searchable Gift Database (/tools/gift-calculator/).
// 100% client-side, zero inline style="" attributes, zero server calls.

import { initNav } from "./nav.js";
import {
  CURRENCIES,
  GIFT_TIERS,
  TIKTOK_GIFTS,
  calcBundle,
  calcGiftValue,
  formatMoney,
  searchGifts,
} from "./tiktok-gifts.js";

initNav();

const $ = (id) => document.getElementById(id);

const coinsInput = $("calc-coins");
const currencySelect = $("calc-currency");
const outCreator = $("calc-out-creator");
const outWeb = $("calc-out-web");
const outApp = $("calc-out-app");
const outCoins = $("calc-out-coins");

const searchInput = $("gift-search");
const tierGroup = $("gift-tiers");
const catalogCount = $("gift-count");
const catalogGrid = $("gift-grid");

const bundleList = $("bundle-list");
const bundleEmpty = $("bundle-empty");
const bundleTotals = $("bundle-totals");
const bundleClear = $("bundle-clear");

if (coinsInput && currencySelect && catalogGrid) {
  let currency = "USD";
  let activeTier = "all";
  const bundle = new Map(); // id -> { id, gift, coins, qty }

  // Populate currency options
  for (const cur of Object.values(CURRENCIES)) {
    const opt = document.createElement("option");
    opt.value = cur.code;
    opt.textContent = cur.name;
    currencySelect.append(opt);
  }

  // Populate tier chips
  for (const [id, label] of GIFT_TIERS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.dataset.tier = id;
    btn.setAttribute("aria-pressed", id === activeTier ? "true" : "false");
    btn.textContent = label;
    btn.addEventListener("click", () => {
      activeTier = id;
      for (const b of tierGroup.querySelectorAll(".chip")) {
        b.setAttribute("aria-pressed", b.dataset.tier === activeTier ? "true" : "false");
      }
      renderCatalog();
    });
    tierGroup.append(btn);
  }

  function renderConverter() {
    const res = calcGiftValue(coinsInput.value, currency);
    if (outCoins) outCoins.textContent = `${res.coins.toLocaleString("en-US")} coins`;
    if (outCreator) outCreator.textContent = formatMoney(res.creatorPayout, currency);
    if (outWeb) outWeb.textContent = formatMoney(res.webCost, currency);
    if (outApp) outApp.textContent = formatMoney(res.appCost, currency);
  }

  function addToBundle(item, delta = 1) {
    const existing = bundle.get(item.id);
    const nextQty = (existing ? existing.qty : 0) + delta;
    if (nextQty <= 0) bundle.delete(item.id);
    else bundle.set(item.id, { id: item.id, gift: item.gift, coins: item.coins, qty: Math.min(9999, nextQty) });
    renderBundle();
  }

  function renderBundle() {
    if (!bundleList || !bundleEmpty || !bundleTotals) return;
    const summary = calcBundle([...bundle.values()], currency);
    bundleList.replaceChildren();
    const hasRows = summary.rows.length > 0;
    bundleEmpty.hidden = hasRows;
    bundleTotals.hidden = !hasRows;
    if (bundleClear) bundleClear.hidden = !hasRows;

    for (const row of summary.rows) {
      const li = document.createElement("li");
      li.className = "gcalc-bundle__row";

      const meta = document.createElement("div");
      meta.className = "gcalc-bundle__meta";
      const nameEl = document.createElement("strong");
      nameEl.textContent = row.gift;
      const subEl = document.createElement("span");
      subEl.className = "gcalc-bundle__sub";
      subEl.textContent = `${row.coins.toLocaleString("en-US")} ${row.coins === 1 ? "coin" : "coins"} × ${row.qty} = ${row.subtotalCoins.toLocaleString("en-US")} ${row.subtotalCoins === 1 ? "coin" : "coins"}`;
      meta.append(nameEl, subEl);

      const steppers = document.createElement("div");
      steppers.className = "gcalc-bundle__qty";
      const minus = document.createElement("button");
      minus.type = "button";
      minus.className = "btn btn--soft btn--sm gcalc-step";
      minus.textContent = "−";
      minus.setAttribute("aria-label", `Remove one ${row.gift}`);
      minus.addEventListener("click", () => addToBundle(row, -1));

      const qtyVal = document.createElement("span");
      qtyVal.className = "gcalc-bundle__num";
      qtyVal.textContent = String(row.qty);

      const plus = document.createElement("button");
      plus.type = "button";
      plus.className = "btn btn--soft btn--sm gcalc-step";
      plus.textContent = "+";
      plus.setAttribute("aria-label", `Add one ${row.gift}`);
      plus.addEventListener("click", () => addToBundle(row, 1));

      steppers.append(minus, qtyVal, plus);
      li.append(meta, steppers);
      bundleList.append(li);
    }

    if (hasRows) {
      $("bundle-coins").textContent = `${summary.coins.toLocaleString("en-US")} coins (${summary.totalItems} ${summary.totalItems === 1 ? "gift" : "gifts"})`;
      $("bundle-creator").textContent = formatMoney(summary.creatorPayout, currency);
      $("bundle-web").textContent = formatMoney(summary.webCost, currency);
    }
  }

  function renderCatalog() {
    const matches = searchGifts(searchInput?.value ?? "", activeTier);
    if (catalogCount) {
      catalogCount.textContent = `Showing ${matches.length} of ${TIKTOK_GIFTS.length} popular TikTok LIVE gifts`;
    }
    catalogGrid.replaceChildren();
    if (!matches.length) {
      const empty = document.createElement("p");
      empty.className = "form__hint";
      empty.textContent = "No gifts matched that search. Try searching “Rose”, “Galaxy”, “Lion”, or a coin amount like “1000”.";
      catalogGrid.append(empty);
      return;
    }

    for (const item of matches) {
      const val = calcGiftValue(item.coins, currency);
      const card = document.createElement("article");
      card.className = "gcalc-item";

      const head = document.createElement("div");
      head.className = "gcalc-item__head";
      const name = document.createElement("h3");
      name.className = "gcalc-item__name";
      name.textContent = item.gift;
      const coinBadge = document.createElement("span");
      coinBadge.className = "gcalc-item__coins";
      coinBadge.textContent = `${item.coins.toLocaleString("en-US")} ${item.coins === 1 ? "coin" : "coins"}`;
      head.append(name, coinBadge);

      const stats = document.createElement("p");
      stats.className = "gcalc-item__stats";
      stats.textContent = `Creator ~${formatMoney(val.creatorPayout, currency)} · Web ~${formatMoney(val.webCost, currency)}`;

      const actions = document.createElement("div");
      actions.className = "gcalc-item__actions";

      const useBtn = document.createElement("button");
      useBtn.type = "button";
      useBtn.className = "btn btn--soft btn--sm";
      useBtn.textContent = "Calculate";
      useBtn.addEventListener("click", () => {
        coinsInput.value = String(item.coins);
        renderConverter();
        coinsInput.scrollIntoView({ behavior: "smooth", block: "center" });
      });

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn btn--sm";
      addBtn.textContent = "+ Bundle";
      addBtn.addEventListener("click", () => addToBundle(item, 1));

      actions.append(useBtn, addBtn);
      card.append(head, stats, actions);
      catalogGrid.append(card);
    }
  }

  // Preset quick-pick buttons
  for (const btn of document.querySelectorAll("[data-preset-coins]")) {
    btn.addEventListener("click", () => {
      coinsInput.value = btn.dataset.presetCoins;
      renderConverter();
    });
  }

  coinsInput.addEventListener("input", renderConverter);
  currencySelect.addEventListener("change", () => {
    currency = currencySelect.value;
    renderConverter();
    renderBundle();
    renderCatalog();
  });
  searchInput?.addEventListener("input", renderCatalog);
  bundleClear?.addEventListener("click", () => {
    bundle.clear();
    renderBundle();
  });

  // Seed a relatable example bundle on first visit? Keep empty so the calculator feels crisp and instant.
  renderConverter();
  renderBundle();
  renderCatalog();
}
