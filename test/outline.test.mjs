import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_GIFT_MENU,
  FREE_FRAME_STYLES,
  FREE_ROW_LIMIT,
  OUTLINE,
  PLUS_FRAME_STYLES,
  PLUS_ROW_LIMIT,
  TIKTOK_SAFE_ZONES,
  clampBoxRect,
  computeOutlineGeometry,
  effectiveOutlineSettings,
  encodeCardRows,
  encodeCustomBoxes,
  listEditableBoxes,
  outlineUrl,
  parseCardRows,
  parseCustomBoxes,
  parseSocials,
  plusFeaturesUsed,
} from "../src/js/outline.js";

test("gift menu & commands card rows round-trip cleanly and strip control delimiters", () => {
  const parsed = parseCardRows(DEFAULT_GIFT_MENU);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { label: "🌹 Rose", value: "Shoutout" });
  assert.deepEqual(parsed[3], { label: "🌌 Galaxy", value: "VIP + Follow" });

  const noisy = [
    { label: "🌹 Rose | Extra", value: "10 Pushups ~ Now" },
    { label: "   ", value: "" },
    { label: "!sr", value: "Request a song" },
  ];
  const encoded = encodeCardRows(noisy);
  assert.equal(encoded, "🌹 Rose Extra~10 Pushups Now|!sr~Request a song");
  assert.deepEqual(parseCardRows(encoded), [
    { label: "🌹 Rose Extra", value: "10 Pushups Now" },
    { label: "!sr", value: "Request a song" },
  ]);
});

test("Free vs. Frills Plus effective settings enforce caps without breaking previewAll", () => {
  const tenRows = Array.from({ length: 10 }, (_, i) => ({ label: `Gift ${i + 1}`, value: `Reward ${i + 1}` }));
  const raw = {
    ...OUTLINE.defaults,
    sideMode: "gifts",
    frameStyle: "cyber",
    motion: "orbit",
    matMode: "stars",
    matImage: "WallPaper1234567",
    cardStyle: "quest",
    cardItems: encodeCardRows(tenRows),
    highlightRow: 8,
    socials: "TikTok @frills | Twitch /frills",
    customBadge: "AbCdEfGh12345678",
  };

  const used = plusFeaturesUsed(raw);
  assert.ok(used.includes("collector frame style"));
  assert.ok(used.includes("animated border motion"));
  assert.ok(used.includes("starry backdrop"));
  assert.ok(used.includes("custom wallpaper backdrop"));
  assert.ok(used.includes("Plus card layout"));
  assert.ok(used.includes("custom corner mascot"));
  assert.ok(used.includes("rotating socials"));

  const freeEff = effectiveOutlineSettings(raw, { plusActive: false, previewAll: false });
  assert.ok(FREE_FRAME_STYLES.includes(freeEff.frameStyle));
  assert.equal(freeEff.motion, "breathe");
  assert.equal(freeEff.matMode, "gradient");
  assert.equal(freeEff.matImage, "");
  assert.equal(freeEff.cardStyle, "cards");
  assert.equal(freeEff.rows.length, FREE_ROW_LIMIT);
  assert.equal(freeEff.highlightRow, -1);
  assert.deepEqual(freeEff.socials, []);
  assert.equal(freeEff.customBadge, "");

  const plusEff = effectiveOutlineSettings(raw, { plusActive: true });
  assert.equal(plusEff.frameStyle, "cyber");
  assert.equal(plusEff.motion, "orbit");
  assert.equal(plusEff.matMode, "stars");
  assert.equal(plusEff.matImage, "WallPaper1234567");
  assert.equal(plusEff.cardStyle, "quest");
  assert.equal(plusEff.rows.length, PLUS_ROW_LIMIT);
  assert.equal(plusEff.highlightRow, 8);
  assert.deepEqual(plusEff.socials, ["TikTok @frills", "Twitch /frills"]);
  assert.equal(plusEff.customBadge, "AbCdEfGh12345678");
  assert.equal(PLUS_FRAME_STYLES.length, 4);
});

test("switchable Side Slot supports transparent widget cutout, Gift Menu card, Commands card, and Wide Cam", () => {
  const asWidget = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen9x16", layout9: "tt-game-cam", sideMode: "widget", widgetSlotLabel: "GIFT JAR" });
  assert.equal(asWidget.cutouts.length, 3, "game + cam + transparent widget slot cutout");
  assert.equal(asWidget.cutouts[2].isWidgetSlot, true);
  assert.equal(asWidget.cutouts[2].label, "GIFT JAR");
  assert.equal(asWidget.cardRect, null);

  const asGifts = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen9x16", layout9: "tt-game-cam", sideMode: "gifts" });
  assert.equal(asGifts.cutouts.length, 2, "game + cam cutouts");
  assert.ok(asGifts.cardRect, "renders docked Gift Menu card in side slot");

  const asNone = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen9x16", layout9: "tt-game-cam", sideMode: "none" });
  assert.equal(asNone.cutouts.length, 2);
  assert.equal(asNone.cardRect, null);
  assert.equal(asNone.cutouts[1].w, asNone.cutouts[0].w, "hiding side slot expands cam to full width");
});

test("all 7 TikTok LIVE 9:16 layouts stay horizontally symmetric, respect spacing sliders, and swap cleanly", () => {
  const layouts = ["tt-game-cam", "tt-cam-top", "tt-game-stack", "tt-vtuber", "tt-chat-focus", "tt-split-cam", "tt-perimeter"];
  for (const layout9 of layouts) {
    const geom = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen9x16", layout9, sideMode: "widget", showName: true, showBanner: true, showPromo: true });
    assert.equal(geom.width, 1080);
    assert.equal(geom.height, 1920);
    if (geom.bannerRect) {
      assert.equal(geom.bannerRect.x, geom.width - (geom.bannerRect.x + geom.bannerRect.w), `${layout9} banner centered`);
    }
    if (geom.nameplateRect) {
      assert.equal(geom.nameplateRect.x, geom.width - (geom.nameplateRect.x + geom.nameplateRect.w), `${layout9} nameplate centered`);
    }
    if (geom.promoRect) {
      assert.equal(geom.promoRect.x, geom.width - (geom.promoRect.x + geom.promoRect.w), `${layout9} promo centered`);
    }
    for (const c of geom.cutouts) {
      assert.ok(c.y >= TIKTOK_SAFE_ZONES.topBar.h, `${layout9} cutout ${c.id} clears top bar`);
      assert.ok(c.y + c.h <= TIKTOK_SAFE_ZONES.bottomChat.y, `${layout9} cutout ${c.id} clears bottom chat`);
    }
  }

  const a = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen9x16", layout9: "tt-game-cam", sideMode: "gifts", splitPct: 36, swapSides: false });
  const b = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen9x16", layout9: "tt-game-cam", sideMode: "gifts", splitPct: 64, swapSides: true });
  assert.ok(b.cutouts[0].h > a.cutouts[0].h + 150, "splitPct resizes upper gameplay cutout");
  assert.ok(b.cutouts[1].x > a.cutouts[1].x + 300, "swapSides flips camera and side slot horizontally");
});

test("all 3 outline modes compute valid non-overflowing geometry and URLs, and legacy card links fall back safely", () => {
  for (const mode of ["screen9x16", "screen16x9", "box"]) {
    const geom = computeOutlineGeometry({ ...OUTLINE.defaults, mode });
    assert.ok(geom.width > 0 && geom.height > 0);
    for (const c of geom.cutouts) {
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= geom.width && c.y + c.h <= geom.height);
    }
    const url = outlineUrl("https://frills.valwidgets.live", { ...OUTLINE.defaults, mode });
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/overlay/outline/");
    assert.ok(parsed.searchParams.toString().length > 0);
  }
  const legacy = effectiveOutlineSettings({ ...OUTLINE.defaults, mode: "card" });
  assert.equal(legacy.mode, "screen9x16");
  assert.equal(computeOutlineGeometry({ ...OUTLINE.defaults, mode: "card" }).width, 1080);
  assert.equal(plusFeaturesUsed({ ...OUTLINE.defaults, mode: "box", sideMode: "gifts", cardStyle: "quest" }).includes("Plus card layout"), false);
  assert.deepEqual(parseSocials("  TikTok @a | | Twitch /b "), ["TikTok @a", "Twitch /b"]);
});

test("Frills Plus custom box resize & placement round-trips, clamps safely, syncs decorAnchor, and falls back on Free links", () => {
  const encoded = encodeCustomBoxes({
    game: { x: 100, y: 280, w: 800, h: 420 },
    cam: { x: 60, y: 740, w: 400, h: 360 },
    bogus: { x: 1, y: 2, w: 3, h: 4 },
  });
  assert.equal(encoded, "game:100,280,800,420|cam:60,740,400,360");
  assert.deepEqual(parseCustomBoxes(encoded), {
    game: { x: 100, y: 280, w: 800, h: 420 },
    cam: { x: 60, y: 740, w: 400, h: 360 },
  });

  // Circle clamping preserves square bounds inside the canvas
  const circ = clampBoxRect("cam", { x: -50, y: 20, w: 600, h: 320 }, 900, 900, { shape: "circle" });
  assert.equal(circ.w, circ.h);
  assert.ok(circ.x >= 8 && circ.x + circ.w <= 892);

  const raw = { ...OUTLINE.defaults, mode: "screen9x16", layout9: "tt-game-cam", customBoxes: encoded };
  assert.ok(plusFeaturesUsed(raw).includes("custom box resize & placement"));

  // Free direct link strips customBoxes; Plus link preserves it and updates decorAnchor
  const freeEff = effectiveOutlineSettings(raw, { plusActive: false, previewAll: false });
  assert.equal(freeEff.customBoxes, "");
  const freeGeom = computeOutlineGeometry(freeEff);
  assert.notEqual(freeGeom.cutouts[0].w, 800);

  const plusEff = effectiveOutlineSettings(raw, { plusActive: true });
  assert.equal(plusEff.customBoxes, encoded);
  const plusGeom = computeOutlineGeometry(plusEff);
  assert.equal(plusGeom.cutouts[0].x, 100);
  assert.equal(plusGeom.cutouts[0].w, 800);
  assert.equal(plusGeom.cutouts[0].h, 420);
  assert.equal(plusGeom.decorAnchor.w, 800, "mascot decorAnchor follows resized primary cutout");
  assert.ok(listEditableBoxes(plusGeom).length >= 5);
});

test("16:9 perimeter and box modes reserve top headroom for peeker mascots and clear bottom-corner art beside nameplates", () => {
  const plain = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen16x9", layout16: "perimeter", artPack: "none", showName: true, namePos: "bottom", showBanner: true, showPromo: true });
  const xmas = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen16x9", layout16: "perimeter", artPack: "anime-xmas", decorPos: "corners", decorScale: 100, showName: true, namePos: "bottom", showBanner: true, showPromo: true });
  const flipped = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen16x9", layout16: "perimeter", artPack: "anime-xmas", decorPos: "flipped", decorScale: 100, showName: true, namePos: "bottom", showBanner: true, showPromo: true });

  assert.equal(plain.cutouts[0].y, 26, "no extra top headroom when artPack is none");
  assert.ok(xmas.cutouts[0].y >= 90, `peeker reserves top headroom above perimeter border (got y=${xmas.cutouts[0].y})`);
  assert.equal(xmas.cutouts[0].y + xmas.cutouts[0].h, 1080 - 26, "bottom edge stays flush at 26px margin");
  assert.ok(xmas.nameplateRect.x > plain.nameplateRect.x + 80, `bottom-left nameplate shifts right to clear corner art (plain=${plain.nameplateRect.x}, xmas=${xmas.nameplateRect.x})`);
  assert.equal(flipped.nameplateRect.x, 64, "flipped decor keeps bottom-left nameplate at default x=64");
  assert.ok(flipped.promoRect.x < plain.promoRect.x - 80, "flipped decor nudges bottom-right promo strip left to clear bottom-right corner art");

  const boxPlain = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "box", boxAspect: "16x9", artPack: "none" });
  const boxXmas = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "box", boxAspect: "16x9", artPack: "anime-xmas", decorScale: 100 });
  assert.ok(boxXmas.cutouts[0].y > boxPlain.cutouts[0].y + 40, "box mode also reserves top headroom when peeker is active");
});

test("16:9 perimeter: a name tag at the top and the banner share a row without overlapping, with or without a peeker mascot", () => {
  const overlap = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const artPack of ["none", "anime-xmas", "frog2"]) {
    for (const decorPos of ["corners", "flipped", "top"]) {
      for (const frameStyle of ["sticker", "window"]) {
        const g = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen16x9", layout16: "perimeter", artPack, decorPos, frameStyle, showName: true, namePos: "top", showBanner: true, showPromo: true });
        const label = `${artPack}/${decorPos}/${frameStyle}`;
        assert.ok(!overlap(g.nameplateRect, g.bannerRect), `name tag and banner overlap (${label}): ${JSON.stringify([g.nameplateRect, g.bannerRect])}`);
        assert.ok(g.bannerRect.w >= 500, `the banner stays wide enough to read (${label}, w=${g.bannerRect.w})`);
        assert.ok(g.bannerRect.x + g.bannerRect.w <= g.width - 26, `the banner stays inside the frame (${label})`);
      }
    }
  }
  const alone = computeOutlineGeometry({ ...OUTLINE.defaults, mode: "screen16x9", layout16: "perimeter", artPack: "none", showName: true, namePos: "bottom", showBanner: true });
  assert.equal(alone.bannerRect.x, 580, "with the name tag at the bottom the banner stays centered");
});
