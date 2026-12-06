// What the account itself says, sent by the relay when it connects and now and then after: whether the LIVE is on, the follower count and how many
// are watching. The relay sends the numbers as they come from TikTok, so every page that uses them checks them here first. This is kept out of
// tiktok.js on purpose: the chat overlay loads that file and has no use for these numbers, and it has almost no room to spare (see site.test.mjs).

/**
 * The numbers worth passing on ({ live, followers, viewers }, each 0 or false when not said), or null when there is nothing in it. The Gift Gallery editor is also told
 * which gifts the account can be sent, as `gifts`: [name, diamonds] pairs (at most 500, names of at most 36 characters), left out when there are none.
 */
export function acceptInfo(raw) {
  const whole = (value, max) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) && n > 0 && n < max ? n : 0;
  };
  const followers = whole(raw?.followers, 1e10);
  const viewers = whole(raw?.viewers, 1e9);
  const live = raw?.live === true;
  const gifts = (Array.isArray(raw?.gifts) ? raw.gifts : []).slice(0, 500)
    .map((g) => [String(g?.[0] ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 36), Math.round(Number(g?.[1]))])
    .filter(([name, diamonds]) => name && diamonds >= 0 && diamonds <= 1e6);
  return followers || viewers || live || gifts.length ? { live, followers, viewers, ...(gifts.length ? { gifts } : {}) } : null;
}
