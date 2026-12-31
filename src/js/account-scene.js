// Interactive visual drag-and-resize 1-Link Master Scene builder for /account/ (Frills Plus).
// Pure geometry helpers are exported for Node unit tests; all DOM positioning uses quantized 2%-step
// data-x / data-y / data-w / data-h / data-z attributes (src/css/scene-grid.css) with zero inline styles.

export const SCENE_SLOTS = Object.freeze([
  ["frame", "Full-Screen Frame (background)"],
  ["tl", "Top-Left"],
  ["tc", "Top-Center"],
  ["tr", "Top-Right"],
  ["ml", "Middle-Left"],
  ["mc", "Center"],
  ["mr", "Middle-Right"],
  ["bl", "Bottom-Left"],
  ["bc", "Bottom-Center"],
  ["br", "Bottom-Right"],
]);

const SLOT_ID_SET = new Set(SCENE_SLOTS.map(([id]) => id));

export const DEFAULT_SLOT_BY_KIND = Object.freeze({
  outline: "frame",
  chat: "bl",
  matcha: "bl",
  alerts: "tc",
  jar: "br",
  goal: "tr",
  timer: "tl",
  tts: "bc",
  gifters: "mr",
  likers: "mr",
  gifts: "ml",
  counter: "tl",
  labels: "bc",
  songs: "br",
  giveaway: "mc",
  poll: "ml",
  throne: "tr",
  battle: "tc",
  hearts: "br",
});

/** Snaps a percentage value to the nearest 2% step within [min, max]. */
export function snapEven(n, min = 0, max = 100) {
  const num = Number(n);
  if (!Number.isFinite(num)) return min;
  const clamped = Math.max(min, Math.min(max, num));
  return Math.max(min, Math.min(max, Math.round(clamped / 2) * 2));
}

/** Default 2%-snapped canvas box for a named Master Scene zone. */
export function slotRectFor(slot, aspect = "16x9") {
  if (slot === "frame") return { x: 0, y: 0, w: 100, h: 100, z: 0 };
  if (aspect === "9x16") {
    const map = {
      tl: { x: 2, y: 2, w: 46, h: 30, z: 2 },
      tc: { x: 6, y: 2, w: 88, h: 24, z: 2 },
      tr: { x: 52, y: 2, w: 46, h: 30, z: 2 },
      ml: { x: 2, y: 34, w: 46, h: 30, z: 2 },
      mc: { x: 8, y: 32, w: 84, h: 34, z: 2 },
      mr: { x: 52, y: 34, w: 46, h: 30, z: 2 },
      bl: { x: 2, y: 68, w: 46, h: 30, z: 2 },
      bc: { x: 6, y: 74, w: 88, h: 24, z: 2 },
      br: { x: 52, y: 68, w: 46, h: 30, z: 2 },
    };
    return { ...(map[slot] ?? map.mc) };
  }
  const map = {
    tl: { x: 2, y: 2, w: 32, h: 42, z: 2 },
    tc: { x: 26, y: 2, w: 48, h: 28, z: 2 },
    tr: { x: 66, y: 2, w: 32, h: 42, z: 2 },
    ml: { x: 2, y: 28, w: 32, h: 42, z: 2 },
    mc: { x: 24, y: 26, w: 52, h: 48, z: 2 },
    mr: { x: 66, y: 28, w: 32, h: 42, z: 2 },
    bl: { x: 2, y: 56, w: 32, h: 42, z: 2 },
    bc: { x: 22, y: 68, w: 56, h: 30, z: 2 },
    br: { x: 66, y: 56, w: 32, h: 42, z: 2 },
  };
  return { ...(map[slot] ?? map.mc) };
}

/** Clamps and snaps `{ x, y, w, h, z }` to valid 2% grid bounds inside a 100x100 canvas. */
export function clampBox({ x = 0, y = 0, w = 32, h = 32, z = 2 } = {}, { minSize = 12 } = {}) {
  const cw = snapEven(w, minSize, 100);
  const ch = snapEven(h, minSize, 100);
  const cx = snapEven(x, 0, 100 - cw);
  const cy = snapEven(y, 0, 100 - ch);
  const cz = Math.max(0, Math.min(12, Math.round(Number(z) || 0)));
  return { x: cx, y: cy, w: cw, h: ch, z: cz };
}

/** Parses saved `aspect=...&items=...` into `{ aspect, byId: Map<id, { slot, x, y, w, h, z, custom }> }`. */
export function parseSceneItems(rawQuery) {
  const sp = new URLSearchParams(String(rawQuery ?? ""));
  const aspect = sp.get("aspect") === "9x16" ? "9x16" : "16x9";
  const byId = new Map();
  for (const part of String(sp.get("items") ?? "").split(",")) {
    const segs = part.trim().split(":");
    const id = segs[0] || "";
    if (!id) continue;
    if (segs.length >= 5 && /^\d+$/.test(segs[1]) && /^\d+$/.test(segs[2]) && /^\d+$/.test(segs[3]) && /^\d+$/.test(segs[4])) {
      const box = clampBox({
        x: Number(segs[1]),
        y: Number(segs[2]),
        w: Number(segs[3]),
        h: Number(segs[4]),
        z: segs.length >= 6 && /^\d+$/.test(segs[5]) ? Number(segs[5]) : 2,
      }, { minSize: 8 });
      byId.set(id, { slot: "custom", ...box, custom: true });
    } else if (segs[1] && SLOT_ID_SET.has(segs[1])) {
      byId.set(id, { slot: segs[1], ...slotRectFor(segs[1], aspect), custom: false });
    }
  }
  return { aspect, byId };
}

/** Serializes enabled layers back into `aspect=...&items=...` (preserving legacy slot syntax when untouched). */
export function serializeSceneQuery(aspect, layers) {
  const safeAspect = aspect === "9x16" ? "9x16" : "16x9";
  const tokens = [];
  for (const layer of layers) {
    if (!layer?.enabled || !layer.id) continue;
    if (layer.custom || layer.slot === "custom") {
      const box = clampBox(layer, { minSize: 8 });
      tokens.push(`${layer.id}:${box.x}:${box.y}:${box.w}:${box.h}:${box.z}`);
    } else {
      const slot = SLOT_ID_SET.has(layer.slot) ? layer.slot : "mc";
      tokens.push(`${layer.id}:${slot}`);
    }
    if (tokens.length >= 12) break;
  }
  return `aspect=${safeAspect}&items=${tokens.join(",")}`;
}

/** Assigns smart non-overlapping default zones for the active aspect ratio. */
export function autoArrangeLayers(layers, aspect = "16x9") {
  const fallbackOrder = aspect === "9x16"
    ? ["tc", "bl", "br", "tl", "tr", "bc", "ml", "mr", "mc"]
    : ["bl", "tc", "br", "tl", "tr", "bc", "mr", "ml", "mc"];
  const used = new Set();
  return layers.map((layer, idx) => {
    if (!layer.enabled) return layer;
    if (layer.kind === "outline") {
      return { ...layer, slot: "frame", custom: false, ...slotRectFor("frame", aspect) };
    }
    const pref = DEFAULT_SLOT_BY_KIND[layer.kind] || "mc";
    const slot = !used.has(pref) ? pref : (fallbackOrder.find((s) => !used.has(s)) || fallbackOrder[idx % fallbackOrder.length]);
    used.add(slot);
    return { ...layer, slot, custom: false, ...slotRectFor(slot, aspect), z: 2 };
  });
}

/** Mounts the interactive visual drag-and-resize Master Scene builder inside `#acct-scene-box`. */
export function mountSceneBuilder(els) {
  const {
    box,
    nameInput,
    aspectSelect,
    stageEl,
    toolbarEl,
    layersEl,
    autoBtn,
    saveBtn,
    copyBtn,
    linkWrap,
    urlOut,
    statusEl,
    bindCopy,
    onSave,
  } = els;

  let activeSceneId = "";
  let aspect = "16x9";
  let layers = [];
  let selectedId = "";
  let bound = false;

  const setStatus = (msg, bad = false) => {
    if (!statusEl) return;
    statusEl.dataset.state = bad ? "error" : "";
    statusEl.textContent = msg;
  };

  const applyTilePos = (tile, layer) => {
    tile.dataset.x = String(layer.x);
    tile.dataset.y = String(layer.y);
    tile.dataset.w = String(layer.w);
    tile.dataset.h = String(layer.h);
    tile.dataset.z = String(layer.z);
    tile.dataset.selected = String(layer.id === selectedId);
    tile.dataset.frame = String(layer.slot === "frame" || (layer.x === 0 && layer.y === 0 && layer.w === 100 && layer.h === 100));
    const coords = tile.querySelector(".scene-tile__coords");
    if (coords) coords.textContent = `${layer.x},${layer.y} · ${layer.w}×${layer.h}%`;
    tile.setAttribute("aria-label", `${layer.name}, ${layer.w}% wide by ${layer.h}% tall at ${layer.x}%, ${layer.y}%. Use arrow keys to move, Shift plus arrows to resize.`);
  };

  const syncRowMeta = (layer) => {
    const row = layersEl?.querySelector(`.acct-scene__row[data-layer-id="${layer.id}"]`);
    if (!row) return;
    row.dataset.selected = String(layer.id === selectedId);
    const sel = row.querySelector("select");
    if (sel) sel.value = layer.custom ? "custom" : layer.slot;
    const coords = row.querySelector(".acct-scene__coords");
    if (coords) coords.textContent = layer.enabled ? `${layer.x},${layer.y} · ${layer.w}×${layer.h}%` : "Hidden";
  };

  const renderToolbar = () => {
    if (!toolbarEl) return;
    const active = layers.find((l) => l.id === selectedId && l.enabled) ?? layers.find((l) => l.enabled) ?? null;
    if (active && active.id !== selectedId) selectedId = active.id;
    toolbarEl.hidden = !active;
    if (!active) return;

    const labelEl = toolbarEl.querySelector("[data-scene-selected]");
    const metaEl = toolbarEl.querySelector("[data-scene-coords]");
    const zoneSel = toolbarEl.querySelector("[data-scene-zone]");
    const frontBtn = toolbarEl.querySelector("[data-scene-act='front']");
    const backBtn = toolbarEl.querySelector("[data-scene-act='back']");
    if (labelEl) labelEl.textContent = active.name;
    if (metaEl) metaEl.textContent = `${active.x},${active.y} · ${active.w}×${active.h}% · layer ${active.z}`;
    if (zoneSel) zoneSel.value = active.custom ? "custom" : active.slot;
    if (frontBtn) frontBtn.disabled = active.z >= 12;
    if (backBtn) backBtn.disabled = active.z <= 0;
  };

  const selectLayer = (id) => {
    selectedId = id;
    for (const tile of stageEl?.querySelectorAll(".scene-tile") ?? []) {
      tile.dataset.selected = String(tile.dataset.layerId === selectedId);
    }
    for (const row of layersEl?.querySelectorAll(".acct-scene__row") ?? []) {
      row.dataset.selected = String(row.dataset.layerId === selectedId);
    }
    renderToolbar();
  };

  const updateLayer = (layer, patch) => {
    Object.assign(layer, patch);
    const tile = stageEl?.querySelector(`.scene-tile[data-layer-id="${layer.id}"]`);
    if (tile) applyTilePos(tile, layer);
    syncRowMeta(layer);
    renderToolbar();
  };

  const attachDrag = (tile, layer, mode) => {
    return (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      selectLayer(layer.id);
      const rect = stageEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const orig = { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
      const target = event.currentTarget;
      try { target.setPointerCapture(event.pointerId); } catch { /* synthetic event */ }
      tile.dataset.dragging = "true";

      const onMove = (ev) => {
        const dxPct = ((ev.clientX - startX) / rect.width) * 100;
        const dyPct = ((ev.clientY - startY) / rect.height) * 100;
        if (mode === "move") {
          const next = clampBox({ ...orig, x: orig.x + dxPct, y: orig.y + dyPct, z: layer.z });
          updateLayer(layer, { ...next, slot: "custom", custom: true });
        } else {
          const maxW = 100 - orig.x;
          const maxH = 100 - orig.y;
          const nw = snapEven(orig.w + dxPct, 12, maxW);
          const nh = snapEven(orig.h + dyPct, 12, maxH);
          updateLayer(layer, { w: nw, h: nh, slot: "custom", custom: true });
        }
      };
      const onUp = () => {
        delete tile.dataset.dragging;
        target.removeEventListener("pointermove", onMove);
        target.removeEventListener("pointerup", onUp);
        target.removeEventListener("pointercancel", onUp);
      };
      target.addEventListener("pointermove", onMove);
      target.addEventListener("pointerup", onUp);
      target.addEventListener("pointercancel", onUp);
    };
  };

  const renderStage = () => {
    if (!stageEl) return;
    stageEl.dataset.aspect = aspect;
    stageEl.replaceChildren();

    const activeLayers = layers.filter((l) => l.enabled);
    if (!activeLayers.length) {
      const empty = document.createElement("p");
      empty.className = "scene-stage__empty";
      empty.textContent = "Tick at least one overlay below to place it on the canvas.";
      stageEl.append(empty);
      renderToolbar();
      return;
    }

    if (!activeLayers.some((l) => l.id === selectedId)) selectedId = activeLayers[0].id;

    for (const layer of activeLayers) {
      const tile = document.createElement("div");
      tile.className = "scene-tile scene-pos";
      tile.dataset.layerId = layer.id;
      tile.tabIndex = 0;
      tile.setAttribute("role", "button");

      const head = document.createElement("div");
      head.className = "scene-tile__head";
      const tag = document.createElement("span");
      tag.className = "scene-tile__kind";
      tag.textContent = layer.label || layer.kind;
      const name = document.createElement("span");
      name.className = "scene-tile__name";
      name.textContent = layer.name;
      head.append(tag, name);

      const coords = document.createElement("span");
      coords.className = "scene-tile__coords";

      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "scene-tile__handle";
      handle.setAttribute("aria-label", `Resize ${layer.name}`);
      handle.title = "Drag to resize";

      tile.append(head, coords, handle);
      applyTilePos(tile, layer);

      tile.addEventListener("pointerdown", attachDrag(tile, layer, "move"));
      handle.addEventListener("pointerdown", attachDrag(tile, layer, "resize"));
      tile.addEventListener("focus", () => selectLayer(layer.id));
      tile.addEventListener("keydown", (ev) => {
        const step = 2;
        let dx = 0;
        let dy = 0;
        if (ev.key === "ArrowLeft") dx = -step;
        else if (ev.key === "ArrowRight") dx = step;
        else if (ev.key === "ArrowUp") dy = -step;
        else if (ev.key === "ArrowDown") dy = step;
        else return;
        ev.preventDefault();
        if (ev.shiftKey) {
          const nw = snapEven(layer.w + dx, 12, 100 - layer.x);
          const nh = snapEven(layer.h + dy, 12, 100 - layer.y);
          updateLayer(layer, { w: nw, h: nh, slot: "custom", custom: true });
        } else {
          const next = clampBox({ ...layer, x: layer.x + dx, y: layer.y + dy });
          updateLayer(layer, { ...next, slot: "custom", custom: true });
        }
      });

      stageEl.append(tile);
    }
    renderToolbar();
  };

  const renderRows = () => {
    if (!layersEl) return;
    layersEl.replaceChildren();
    for (const layer of layers) {
      const row = document.createElement("div");
      row.className = "acct-scene__row";
      row.dataset.layerId = layer.id;
      row.dataset.selected = String(layer.id === selectedId);

      const label = document.createElement("label");
      label.className = "acct-scene__pick";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = layer.enabled;
      cb.addEventListener("change", () => {
        layer.enabled = cb.checked;
        if (layer.enabled) selectedId = layer.id;
        syncRowMeta(layer);
        renderStage();
      });
      label.append(cb, document.createTextNode(`${layer.name} (${layer.label || layer.kind})`));

      const meta = document.createElement("div");
      meta.className = "acct-scene__controls";

      const coords = document.createElement("span");
      coords.className = "acct-scene__coords";
      coords.textContent = layer.enabled ? `${layer.x},${layer.y} · ${layer.w}×${layer.h}%` : "Hidden";

      const sel = document.createElement("select");
      sel.setAttribute("aria-label", `Screen zone for ${layer.name}`);
      for (const [val, textLabel] of SCENE_SLOTS) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = textLabel;
        sel.append(opt);
      }
      const customOpt = document.createElement("option");
      customOpt.value = "custom";
      customOpt.textContent = "Custom (dragged)";
      sel.append(customOpt);
      sel.value = layer.custom ? "custom" : layer.slot;
      sel.addEventListener("change", () => {
        if (sel.value === "custom") return;
        const rect = slotRectFor(sel.value, aspect);
        layer.enabled = true;
        cb.checked = true;
        selectedId = layer.id;
        updateLayer(layer, { slot: sel.value, custom: false, ...rect });
        renderStage();
      });

      row.addEventListener("click", (ev) => {
        if (ev.target === cb || ev.target === sel) return;
        if (layer.enabled) selectLayer(layer.id);
      });

      meta.append(coords, sel);
      row.append(label, meta);
      layersEl.append(row);
    }
  };

  const bindOnce = () => {
    if (bound) return;
    bound = true;

    if (copyBtn && bindCopy) bindCopy(copyBtn, () => urlOut?.textContent || "", "Copy scene link");

    aspectSelect?.addEventListener("change", () => {
      aspect = aspectSelect.value === "9x16" ? "9x16" : "16x9";
      layers = layers.map((l) => {
        if (!l.custom && SLOT_ID_SET.has(l.slot)) return { ...l, ...slotRectFor(l.slot, aspect) };
        return { ...l, ...clampBox(l, { minSize: 12 }) };
      });
      renderStage();
      renderRows();
    });

    autoBtn?.addEventListener("click", () => {
      layers = autoArrangeLayers(layers, aspect);
      renderStage();
      renderRows();
      setStatus("Auto-arranged layers cleanly. Press Save 1-Link Master Scene to update OBS.");
    });

    toolbarEl?.querySelector("[data-scene-zone]")?.addEventListener("change", (ev) => {
      const val = ev.target.value;
      const active = layers.find((l) => l.id === selectedId);
      if (!active || val === "custom") return;
      updateLayer(active, { slot: val, custom: false, ...slotRectFor(val, aspect) });
    });

    toolbarEl?.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-scene-act]");
      if (!btn) return;
      const active = layers.find((l) => l.id === selectedId);
      if (!active) return;
      const act = btn.dataset.sceneAct;
      if (act === "front") updateLayer(active, { z: Math.min(12, active.z + 1), slot: "custom", custom: true });
      else if (act === "back") updateLayer(active, { z: Math.max(0, active.z - 1), slot: "custom", custom: true });
      else if (act === "full") updateLayer(active, { slot: "frame", custom: false, x: 0, y: 0, w: 100, h: 100, z: 0 });
    });

    saveBtn?.addEventListener("click", async () => {
      const enabled = layers.filter((l) => l.enabled);
      if (!enabled.length) {
        setStatus("Select at least one overlay to include in your Master Scene.", true);
        return;
      }
      const name = (nameInput?.value || "").trim() || "Main Stream Scene";
      const query = serializeSceneQuery(aspect, layers);
      saveBtn.disabled = true;
      try {
        const result = await onSave({ activeSceneId, name, query });
        if (result?.ok && result.overlay) {
          activeSceneId = result.overlay.id;
          if (linkWrap && urlOut) {
            linkWrap.hidden = false;
            urlOut.textContent = result.overlay.liveUrl;
          }
          setStatus(`Saved Master Scene (v${result.overlay.version}) — OBS updates live within a few seconds.`);
        } else {
          setStatus("Could not save Master Scene right now.", true);
        }
      } catch {
        setStatus("Could not reach Frills.", true);
      } finally {
        saveBtn.disabled = false;
      }
    });
  };

  return {
    render(plusOn, items) {
      if (!box || !layersEl) return;
      const childItems = items.filter((o) => o.kind !== "scene");
      box.hidden = !(plusOn && childItems.length > 0);
      if (box.hidden) return;

      const existingScene = items.find((o) => o.kind === "scene") ?? null;
      activeSceneId = existingScene?.id ?? "";
      if (nameInput && existingScene?.name) nameInput.value = existingScene.name;

      const parsed = existingScene?.query ? parseSceneItems(existingScene.query) : { aspect: aspectSelect?.value === "9x16" ? "9x16" : "16x9", byId: new Map() };
      aspect = parsed.aspect;
      if (aspectSelect) aspectSelect.value = aspect;

      if (linkWrap && urlOut) {
        linkWrap.hidden = !existingScene;
        if (existingScene) urlOut.textContent = existingScene.liveUrl;
      }

      layers = childItems.map((child) => {
        const saved = parsed.byId.get(child.id);
        const defaultSlot = DEFAULT_SLOT_BY_KIND[child.kind] || "mc";
        const base = saved ?? { slot: defaultSlot, ...slotRectFor(defaultSlot, aspect), custom: false };
        return {
          id: child.id,
          kind: child.kind,
          label: child.label || child.kind,
          name: child.name,
          enabled: existingScene ? Boolean(saved) : true,
          ...base,
        };
      });

      bindOnce();
      renderRows();
      renderStage();
    },
  };
}
