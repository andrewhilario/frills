// Practice alerts: made-up follows, gifts of every size and shares, so alerts can be designed and tried without anybody being live.
// The same shape the relay sends (and acceptAlert checks), so they go through exactly the same engine and drawing.

export const practiceName = () => NAMES[Math.floor(Math.random() * NAMES.length)]; // a made-up name, for the practice events
const NAMES = ["Pond Pal", "Mochi Bun", "frogfan 🐸", "Mattcha", "Little Lily", "Croaker", "Nori Neko", "Sunny Side", "Bubbletea", "Kero-chan"];
const GIFTS = [
  ["Rose", 1, "#ff5f86"],
  ["Finger Heart", 5, "#ffb347"],
  ["Heart", 20, "#ff4d6d"],
  ["Hand Hearts", 100, "#f43f5e"],
  ["Super GG", 100, "#7c3aed"],
  ["Panda", 100, "#6c7a89"],
  ["Galaxy", 1000, "#7b61ff"],
  ["Lion", 29999, "#e8a33d"],
];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
let counter = 0;

/** A small round gift picture drawn in a color, as an address that carries its own drawing. */
const giftPicture = (color) =>
  "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="${color}"/><path d="M32 18l4.6 9.4 10.4 1.5-7.5 7.3 1.8 10.3L32 41.6l-9.3 4.9 1.8-10.3-7.5-7.3 10.4-1.5z" fill="#fff"/></svg>`);

/** Made-up sizes for the Twitch kinds: [small ones, medium ones, big ones]. */
const AMOUNTS = { bits: [[10, 25, 50], [100, 250, 500], [1000, 5000]], subgift: [[1, 2, 3], [5, 10], [20, 50]], raid: [[8, 15], [25, 60], [150, 400]] };
const pickAmount = (kind, size) => pick(AMOUNTS[kind][(size ?? 1 + Math.floor(Math.random() * 3)) - 1]);

/** Made-up channel point rewards: [name, cost], from cheap to costly, and sometimes the words a viewer typed. */
const REWARDS = [[["Hydrate!", 100], ["Say hi to me", 200], ["Pick a song", 300]], [["Show my pet", 1000], ["Choose my next game", 2500]], [["Dare of the day", 10000], ["Name a new emote", 25000]]];
const REWARD_WORDS = ["drink some water", "for the pond!", "you've got this", ""];

/**
 * One made-up alert of a kind: "follow", "share", "gift", "box", or a Twitch one ("sub", "subgift", "bits", "raid", "redeem"). `size` is 1 small, 2 medium,
 * 3 big, or leave it out for any (a gift, a batch of subs, bits, a raid). `resub` makes a sub a renewal, with a number of months.
 * Names that are given are used as they are; otherwise one is picked.
 */
export function fakeAlert(kind, { size, name, resub = false } = {}) {
  const who = name ?? pick(NAMES);
  const base = { kind, id: `practice-${++counter}`, user: who, name: who, avatar: "" };
  if (kind === "sub") return { ...base, resub, count: resub ? 2 + Math.floor(Math.random() * 30) : 1, tier: "1000" };
  if (kind === "subgift" || kind === "bits" || kind === "raid") return { ...base, count: pickAmount(kind, size) };
  if (kind === "redeem") {
    const [reward, cost] = pick(REWARDS[(size ?? 1 + Math.floor(Math.random() * 3)) - 1]);
    return { ...base, reward, cost, input: pick(REWARD_WORDS) };
  }
  if (kind === "box") return { ...base, diamonds: pick([20, 100, 500, 1000]) };
  if (kind !== "gift") return base;
  const [gift, diamonds, color] = pick(GIFTS.filter(([, d]) => !size || (size === 1 ? d < 100 : size === 2 ? (d >= 100 && d < 1000) : d >= 1000)));
  const count = diamonds >= 100 ? 1 : 1 + Math.floor(Math.random() * 5);
  return { ...base, gift, picture: giftPicture(color), diamonds, count, total: diamonds * count };
}

/** One made-up multi-send TikTok gift combo streak (e.g. Rose ×25 or Hand Hearts ×12) for testing Top Streak. */
export function fakeStreak({ name, count } = {}) {
  const who = name ?? pick(NAMES);
  const pool = [["Rose", 1], ["Finger Heart", 5], ["Hand Hearts", 100], ["Super GG", 100]];
  const [gift, diamonds] = pick(pool);
  const streakCount = count ?? (diamonds >= 100 ? 5 + Math.floor(Math.random() * 12) : 15 + Math.floor(Math.random() * 45));
  return {
    kind: "gift",
    id: `practice-streak-${++counter}`,
    user: who,
    name: who,
    avatar: "",
    gift,
    picture: "",
    diamonds,
    count: streakCount,
    total: diamonds * streakCount,
  };
}

/** A crowd of follows (or shares) arriving together, to see them join. */
export const fakeCrowd = (kind = "follow", size = 6) => Array.from({ length: size }, () => fakeAlert(kind));

/**
 * Sends practice alerts to `push` now and then, at a pace you can change. `only` (a list of kinds) keeps the practice to those kinds,
 * with no crowds. Returns { stop() }.
 */
export function fakeAlertSource(push, getPace = () => [1800, 4200], only = []) {
  let stopped = false;
  let timer = 0;
  const loop = () => {
    if (stopped) return;
    const roll = Math.random();
    if (only.length) {
      const kind = only[Math.floor(Math.random() * only.length)];
      push(fakeAlert(kind, { resub: kind === "sub" && Math.random() < 0.4 }));
    }
    else if (roll < 0.08) fakeCrowd().forEach((a, i) => setTimeout(() => !stopped && push(a), i * 200));
    else push(fakeAlert(roll < 0.45 ? "follow" : roll < 0.6 ? "share" : "gift"));
    const [lo, hi] = getPace();
    timer = setTimeout(loop, lo + Math.random() * (hi - lo));
  };
  timer = setTimeout(loop, 400);
  return { stop() { stopped = true; clearTimeout(timer); } };
}

const LIKERS = ["Pond Pal", "Mochi Bun", "frogfan 🐸", "Mattcha", "Little Lily", "Croaker", "Nori Neko", "Sunny Side", "Bubbletea", "Kero-chan", "Leafy", "Tadpole Tim", "Matcha Mia", "Toad Tom"];

/** One made-up line of likes from a person (a number of taps), in the shape the relay sends. */
export function fakeLike({ name, count } = {}) {
  const who = name ?? pick(LIKERS);
  return { kind: "like", id: "", user: who, name: who, avatar: "", count: count ?? 1 + Math.floor(Math.random() * 15), total: 0 };
}

/** Practice likers for the Top Likers overlay's demo: the first is a few likes short of a milestone, so the celebration shows soon after the page opens. */
export function demoLikers(every = 1000) {
  const base = Math.max(1000, every);
  return [["Pond Pal", base - 12], ["Mochi Bun", 0.62], ["frogfan 🐸", 0.41], ["Mattcha", 0.3], ["Little Lily", 0.19], ["Croaker", 0.11]]
    .map(([name, share]) => ({ user: name, name, avatar: "", count: share < 1 ? Math.round(base * share) : share }));
}

/** Sends practice likes to `push` every moment, from a handful of people, so a ranking fills and changes. Returns { stop() }. */
export function fakeLikeSource(push, getPace = () => [350, 900]) {
  let stopped = false;
  let timer = 0;
  const weights = LIKERS.map((_, i) => 1 + (LIKERS.length - i) * 0.4); // the first few tap more, so the order settles but still changes
  const loop = () => {
    if (stopped) return;
    let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
    let at = 0;
    while (at < weights.length - 1 && (roll -= weights[at]) > 0) at += 1;
    push(fakeLike({ name: LIKERS[at] }));
    const [lo, hi] = getPace();
    timer = setTimeout(loop, lo + Math.random() * (hi - lo));
  };
  timer = setTimeout(loop, 300);
  return { stop() { stopped = true; clearTimeout(timer); } };
}

// ── practice song requests ──────────────────────────────────────────────────────────────────────────────────────────

const SONGS = [
  ["Blinding Lights", "The Weeknd", 200, "#e0483e"], ["Levitating", "Dua Lipa", 203, "#7b61ff"], ["Golden Hour", "JVKE", 209, "#e8a33d"],
  ["Espresso", "Sabrina Carpenter", 175, "#d98a5f"], ["Good 4 U", "Olivia Rodrigo", 178, "#9b4dca"], ["Stay", "The Kid LAROI, Justin Bieber", 141, "#3d8fd6"],
  ["As It Was", "Harry Styles", 167, "#e87aa0"], ["Heat Waves", "Glass Animals", 238, "#4caf7d"],
];

const songPicture = (color) =>
  "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/><circle cx="32" cy="32" r="18" fill="#00000033"/><circle cx="32" cy="32" r="6" fill="#fff"/></svg>`);

/** The practice catalog: the made-up list above, found by any word of the title or artist; anything else becomes a song of its own name. */
export async function fakeLookup(query) {
  const words = String(query).toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  // the song with the most of the typed words in its title and artist (so "The" in one artist's name does not pull in another song)
  const score = ([title, artist]) => words.filter((w) => ` ${title} ${artist} `.toLowerCase().includes(` ${w}`)).length;
  const best = SONGS.map((song) => [song, score(song)]).sort((x, y) => y[1] - x[1])[0];
  const hit = best && best[1] > 0 ? best[0] : null;
  if (hit) return { id: `practice-${hit[0]}`, title: hit[0], artist: hit[1], cover: songPicture(hit[3]), seconds: hit[2], link: "" };
  const title = String(query).replace(/\b\w/g, (c) => c.toUpperCase());
  return { id: `practice-${query}`, title, artist: "Practice Band", cover: songPicture("#6c7a89"), seconds: 180, link: "" };
}

/** A made-up request ({ user, name, avatar, query }) for the queue's request(). */
export function fakeRequest({ name, avoid = [], busy = [] } = {}) {
  const asked = new Set(avoid.map((q) => String(q).toLowerCase()));
  const fresh = SONGS.filter(([title, artist]) => !asked.has(`${title} ${artist.split(",")[0]}`.toLowerCase()));
  const [title, artist] = pick(fresh.length ? fresh : SONGS); // a song not in the queue already, so a test button always adds one
  const idle = NAMES.filter((n) => !busy.includes(n)); // somebody not waiting already, so a person is never over the limit
  const who = name ?? pick(idle.length ? idle : NAMES);
  return { user: `practice-${who}`, name: who, avatar: "", query: `${title} ${artist.split(",")[0]}` };
}

/** Sends practice requests to `push` now and then. Returns { stop() }. */
export function fakeSongSource(push, getPace = () => [2500, 5000]) {
  let stopped = false;
  let timer = 0;
  const loop = () => {
    if (stopped) return;
    push(fakeRequest());
    const [lo, hi] = getPace();
    timer = setTimeout(loop, lo + Math.random() * (hi - lo));
  };
  timer = setTimeout(loop, 300);
  return { stop() { stopped = true; clearTimeout(timer); } };
}

// ── practice counter ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Made-up numbers for the Live Counter: the people watching drift up and down, and the likes of the LIVE keep growing (each like event carries the
 * total, as TikTok's do). `onViewers(n)` and `onLike({ kind: "like", count, total })` are called now and then. Returns { stop() }.
 */
export function fakeCounterSource({ onViewers, onLike }, getPace = () => [600, 1500]) {
  let stopped = false;
  let timer = 0;
  let viewers = 86;
  let total = 4200;
  const loop = () => {
    if (stopped) return;
    viewers = Math.max(5, viewers + Math.round((Math.random() - 0.42) * 7));
    onViewers(viewers);
    const count = 1 + Math.floor(Math.random() * 38);
    total += count;
    onLike({ kind: "like", id: "", user: "practice", name: "practice", avatar: "", count, total });
    const [lo, hi] = getPace();
    timer = setTimeout(loop, lo + Math.random() * (hi - lo));
  };
  onViewers(viewers);
  onLike({ kind: "like", id: "", user: "practice", name: "practice", avatar: "", count: 0, total });
  timer = setTimeout(loop, 500);
  return { stop() { stopped = true; clearTimeout(timer); } };
}

// ── practice gifters & rotating labels ──────────────────────────────────────────────────────────────────────────────

/** Starting entries for the Top Gifters demo overlay, close to a celebration milestone when reasonable. */
export function demoGifters(platform = "tiktok", twitchMode = "subgift", every = 1000) {
  if (platform === "both") {
    return [
      { user: "Pond Pal", name: "Pond Pal", avatar: "", diamonds: 920, subgifts: 0, bits: 0 },
      { user: "Mochi Bun", name: "Mochi Bun", avatar: "", diamonds: 0, subgifts: 2, bits: 0 },
      { user: "frogfan", name: "frogfan 🐸", avatar: "", diamonds: 450, subgifts: 0, bits: 300 },
      { user: "Mattcha", name: "Mattcha", avatar: "", diamonds: 0, subgifts: 0, bits: 650 },
      { user: "Little Lily", name: "Little Lily", avatar: "", diamonds: 240, subgifts: 0, bits: 0 },
    ];
  }
  if (platform === "twitch") {
    const subsNear = twitchMode === "subgift" && every <= 100 ? Math.max(1, every - 1) : 12;
    const bitsNear = twitchMode === "bits" ? Math.max(50, every - 50) : 1400;
    return [
      { user: "Pond Pal", name: "Pond Pal", avatar: "", subgifts: subsNear, bits: bitsNear },
      { user: "Mochi Bun", name: "Mochi Bun", avatar: "", subgifts: 7, bits: 850 },
      { user: "frogfan", name: "frogfan 🐸", avatar: "", subgifts: 5, bits: 500 },
      { user: "Mattcha", name: "Mattcha", avatar: "", subgifts: 3, bits: 250 },
      { user: "Little Lily", name: "Little Lily", avatar: "", subgifts: 1, bits: 100 },
    ];
  }
  const base = Math.max(100, every);
  return [["Pond Pal", base - 25], ["Mochi Bun", 0.68], ["frogfan 🐸", 0.45], ["Mattcha", 0.3], ["Little Lily", 0.16]]
    .map(([name, share]) => ({ user: name, name, avatar: "", diamonds: share < 1 ? Math.round(base * share) : share }));
}

/** Periodically sends practice gift events (`gift` on TikTok, `subgift`/`bits` on Twitch). */
export function fakeGifterSource(push, platform = "tiktok", getPace = () => [900, 1800], twitchMode = "subgift") {
  let stopped = false;
  let timer = 0;
  const loop = () => {
    if (stopped) return;
    if (platform === "both") {
      const kind = Math.random() < 0.45 ? "gift" : Math.random() < 0.5 ? "bits" : "subgift";
      push(fakeAlert(kind, { size: 1 + Math.floor(Math.random() * 2) }));
    } else if (platform === "twitch") {
      const kind = twitchMode === "bits" ? "bits" : twitchMode === "subgift" ? "subgift" : Math.random() < 0.55 ? "bits" : "subgift";
      push(fakeAlert(kind, { size: 1 + Math.floor(Math.random() * 2) }));
    } else {
      push(fakeAlert("gift", { size: Math.random() < 0.7 ? 1 : 2 }));
    }
    const [lo, hi] = getPace();
    timer = setTimeout(loop, lo + Math.random() * (hi - lo));
  };
  timer = setTimeout(loop, 400);
  return { stop() { stopped = true; clearTimeout(timer); } };
}

/** Practice events seeded on load for /overlay/labels/?demo=1 so all enabled cards can rotate immediately. */
export function demoLabelEvents(platform = "tiktok") {
  if (platform === "both") {
    return [
      { kind: "gift", id: `practice-seed-${++counter}`, user: "Mochi Bun", name: "Mochi Bun", avatar: "", gift: "Hand Hearts", picture: "", diamonds: 100, count: 1, total: 100 },
      fakeAlert("sub", { name: "Little Lily", resub: true }),
      fakeAlert("bits", { name: "Mattcha", size: 2 }),
      fakeAlert("subgift", { name: "Mochi Bun", size: 2 }),
      fakeAlert("follow", { name: "Pond Pal" }),
      fakeLike({ name: "frogfan 🐸", count: 340 }),
    ];
  }
  if (platform === "twitch") {
    return [
      fakeAlert("subgift", { name: "Mochi Bun", size: 2 }),
      fakeAlert("bits", { name: "Mattcha", size: 2 }),
      fakeAlert("sub", { name: "Little Lily", resub: true }),
      fakeAlert("follow", { name: "Pond Pal" }),
    ];
  }
  return [
    { kind: "gift", id: `practice-seed-${++counter}`, user: "Mochi Bun", name: "Mochi Bun", avatar: "", gift: "Hand Hearts", picture: "", diamonds: 100, count: 1, total: 100 },
    { kind: "gift", id: `practice-seed-${++counter}`, user: "Mattcha", name: "Mattcha", avatar: "", gift: "Rose", picture: "", diamonds: 1, count: 25, total: 25 },
    fakeAlert("follow", { name: "Pond Pal" }),
    fakeLike({ name: "frogfan 🐸", count: 340 }),
  ];
}

/** Sends occasional practice events matching Rotating Highlights on TikTok, Twitch, or Both. */
export function fakeLabelSource(push, platform = "tiktok", getPace = () => [2200, 4200]) {
  const kinds = platform === "twitch"
    ? ["follow", "sub", "bits", "subgift"]
    : platform === "both"
      ? ["gift", "follow", "sub", "bits", "subgift", "like"]
      : ["gift", "follow", "like"];
  let stopped = false;
  let timer = 0;
  const loop = () => {
    if (stopped) return;
    const kind = pick(kinds);
    push(kind === "like" ? fakeLike() : fakeAlert(kind, { resub: kind === "sub" && Math.random() < 0.45 }));
    const [lo, hi] = getPace();
    timer = setTimeout(loop, lo + Math.random() * (hi - lo));
  };
  timer = setTimeout(loop, 1400);
  return { stop() { stopped = true; clearTimeout(timer); } };
}

/**
 * A practice battle that scores by itself, ends, and starts again a little after the winner was shown. `score(side)` and `finish()` are for the editor's buttons (side 0 is
 * the streamer). The events are the ones the relay sends.
 */
export function fakeBattleSource(push, { seconds = 45, scores = [0, 0] } = {}) {
  let timer = 0;
  let fight = null;
  const send = (state) => push({ kind: "battle", id: fight.id, state, left: Math.max(0, fight.endsAt - Date.now()), sides: ["Mochi Bun", "Pond Pal"].map((name, i) => ({ name, avatar: "", score: fight.scores[i] })) });
  const start = () => {
    fight = { id: `practice-${Date.now()}`, endsAt: Date.now() + seconds * 1000, scores: [...scores], over: false };
    send("on");
    timer = setTimeout(loop, 1200);
  };
  const score = (side) => {
    if (fight.over) { clearTimeout(timer); start(); }
    fight.scores[side] += 5 + Math.floor(Math.random() * 150);
    send("on");
  };
  const finish = () => {
    if (fight.over) return;
    clearTimeout(timer);
    fight.over = true;
    send("done");
    timer = setTimeout(start, 9000);
  };
  const loop = () => {
    if (Date.now() >= fight.endsAt) { finish(); return; }
    score(Math.random() < 0.5 ? 0 : 1);
    timer = setTimeout(loop, 900 + Math.random() * 1600);
  };
  start();
  return { score, finish, stop() { clearTimeout(timer); } };
}
