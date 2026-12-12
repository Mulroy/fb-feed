// Floating & Trace-Over Reference Image Overlay System (public/bp_ref_overlay.js)
// Supports multiple pinned/free-floating/click-through reference images with resize, crop, rotation, filters, Sobel outline, grid, & eyedropper.

const REF_STORAGE_KEY = "bp_builder_refs_v1";
const MAX_STORED_EDGE_PX = 1280;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clamp(v, mn, mx) {
  return Math.max(mn, Math.min(mx, v));
}

function rgbToHex(r, g, b) {
  return (
    "#" +
    [r, g, b]
      .map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

function computeSobelEdgeDataUrl(img) {
  const maxDim = 768;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1));
  const w = Math.max(2, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(2, Math.round((img.naturalHeight || img.height) * scale));

  const srcCv = document.createElement("canvas");
  srcCv.width = w;
  srcCv.height = h;
  const sctx = srcCv.getContext("2d");
  sctx.drawImage(img, 0, 0, w, h);
  const src = sctx.getImageData(0, 0, w, h).data;

  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    gray[i] = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
  }

  const outCv = document.createElement("canvas");
  outCv.width = w;
  outCv.height = h;
  const octx = outCv.getContext("2d");
  const outImg = octx.createImageData(w, h);
  const dst = outImg.data;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -gray[i - w - 1] + gray[i - w + 1] +
        -2 * gray[i - 1] + 2 * gray[i + 1] +
        -gray[i + w - 1] + gray[i + w + 1];
      const gy =
        -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] +
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      const mag = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 0.9);
      const p = i * 4;
      if (mag > 28) {
        dst[p] = 56;
        dst[p + 1] = 220;
        dst[p + 2] = 255;
        dst[p + 3] = Math.min(255, Math.round(mag * 1.4));
      } else {
        dst[p] = 8;
        dst[p + 1] = 12;
        dst[p + 2] = 20;
        dst[p + 3] = 24;
      }
    }
  }
  octx.putImageData(outImg, 0, 0);
  return outCv.toDataURL("image/png");
}

function fileToScaledDataUrl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const nw = img.naturalWidth || img.width || 256;
        const nh = img.naturalHeight || img.height || 256;
        const scale = Math.min(1, MAX_STORED_EDGE_PX / Math.max(nw, nh));
        const w = Math.max(1, Math.round(nw * scale));
        const h = Math.max(1, Math.round(nh * scale));
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const isPng = /png|webp|gif/i.test(file.type || file.name || "");
        const dataUrl = isPng ? cv.toDataURL("image/png") : cv.toDataURL("image/jpeg", 0.88);
        URL.revokeObjectURL(url);
        resolve({ dataUrl, natW: w, natH: h, imgEl: img });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode image"));
    };
    img.src = url;
  });
}

let refUid = 1;
function nextRefId() {
  return `ref_${Date.now().toString(36)}_${refUid++}`;
}

export function mountRefImageOverlay({
  stageEl,
  drawerEl,
  centerPaneEl,
  toggleBtnEl,
  pixelArtModalEl,
  onDrawerToggle,
  onSampleColor,
  onNotify,
}) {
  const notify = (msg) => onNotify?.(msg);
  const state = {
    layers: [],
    activeId: null,
    drawerOpen: false,
    eyedropperActive: false,
    allHidden: false,
  };

  const imageCache = new Map(); // id -> HTMLImageElement (loaded original)
  const edgeCache = new Map();  // id -> edge dataUrl

  function stageSize() {
    const r = stageEl.getBoundingClientRect();
    return { w: Math.max(320, r.width || 800), h: Math.max(240, r.height || 600) };
  }

  function getActiveLayer() {
    return state.layers.find((l) => l.id === state.activeId) || state.layers[0] || null;
  }

  function saveState() {
    try {
      const payload = {
        activeId: state.activeId,
        allHidden: state.allHidden,
        layers: state.layers.map((l) => ({
          id: l.id,
          name: l.name,
          dataUrl: l.dataUrl,
          natW: l.natW,
          natH: l.natH,
          x: l.x,
          y: l.y,
          w: l.w,
          h: l.h,
          visible: l.visible,
          locked: l.locked,
          clickThrough: l.clickThrough,
          lockAspect: l.lockAspect,
          opacity: l.opacity,
          rotation: l.rotation,
          flipH: l.flipH,
          flipV: l.flipV,
          brightness: l.brightness,
          contrast: l.contrast,
          grayscale: l.grayscale,
          edgeTrace: l.edgeTrace,
          blendMode: l.blendMode,
          grid: l.grid,
          crop: l.crop,
        })),
      };
      localStorage.setItem(REF_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors on large images
    }
  }

  function ensureLoadedImage(layer) {
    if (imageCache.has(layer.id)) return imageCache.get(layer.id);
    const img = new Image();
    img.onload = () => {
      if (layer.edgeTrace && !edgeCache.has(layer.id)) {
        edgeCache.set(layer.id, computeSobelEdgeDataUrl(img));
        renderStage();
      }
    };
    img.src = layer.dataUrl;
    imageCache.set(layer.id, img);
    return img;
  }

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(REF_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.layers)) return;
      state.layers = parsed.layers.map((l) => ({
        grid: "off",
        blendMode: "normal",
        crop: { t: 0, r: 0, b: 0, l: 0 },
        ...l,
      }));
      state.activeId = parsed.activeId || state.layers[0]?.id || null;
      state.allHidden = Boolean(parsed.allHidden);
      for (const l of state.layers) ensureLoadedImage(l);
    } catch {
      // Ignore corrupt saved state
    }
  }

  function applyDockPreset(layer, preset) {
    if (!layer) return;
    const { w: sw, h: sh } = stageSize();
    const aspect = (layer.natW || 1) / Math.max(1, layer.natH || 1);
    const cardW = sw < 540 ? clamp(Math.round(sw * 0.42), 130, 210) : clamp(Math.round(sw * 0.28), 200, 320);

    if (preset === "top-right") {
      const w = cardW;
      const h = Math.max(80, Math.round(w / aspect));
      layer.w = w;
      layer.h = h;
      layer.x = Math.max(12, sw - w - 14);
      layer.y = 54;
      layer.opacity = 0.95;
      layer.clickThrough = false;
      layer.locked = true;
    } else if (preset === "top-left") {
      const w = cardW;
      const h = Math.max(80, Math.round(w / aspect));
      layer.w = w;
      layer.h = h;
      layer.x = 14;
      layer.y = 54;
      layer.opacity = 0.95;
      layer.clickThrough = false;
      layer.locked = true;
    } else if (preset === "trace") {
      const maxW = sw * 0.76;
      const maxH = sh * 0.76;
      let w = maxW;
      let h = w / aspect;
      if (h > maxH) {
        h = maxH;
        w = h * aspect;
      }
      layer.w = Math.max(120, Math.round(w));
      layer.h = Math.max(120, Math.round(h));
      layer.x = Math.round((sw - layer.w) * 0.5);
      layer.y = Math.round((sh - layer.h) * 0.5);
      layer.opacity = 0.4;
      layer.clickThrough = true;
      layer.locked = false;
    } else if (preset === "reset") {
      const w = cardW;
      const h = Math.max(80, Math.round(w / aspect));
      layer.w = w;
      layer.h = h;
      layer.x = Math.max(12, sw - w - 14);
      layer.y = 54;
      layer.opacity = 0.92;
      layer.rotation = 0;
      layer.flipH = false;
      layer.flipV = false;
      layer.brightness = 100;
      layer.contrast = 100;
      layer.grayscale = false;
      layer.edgeTrace = false;
      layer.blendMode = "normal";
      layer.grid = "off";
      layer.crop = { t: 0, r: 0, b: 0, l: 0 };
      layer.clickThrough = false;
      layer.locked = false;
    }
    saveState();
    renderAll();
  }

  async function addImageFiles(fileList) {
    const imgs = [...(fileList || [])].filter((f) => f && f.type && f.type.startsWith("image/"));
    if (!imgs.length) return;
    const { w: sw } = stageSize();

    for (const file of imgs) {
      try {
        const { dataUrl, natW, natH, imgEl } = await fileToScaledDataUrl(file);
        const id = nextRefId();
        const aspect = natW / Math.max(1, natH);
        const w = sw < 540 ? clamp(Math.round(sw * 0.42), 130, 210) : clamp(Math.round(sw * 0.28), 220, 310);
        const h = Math.max(80, Math.round(w / aspect));
        const offsetIdx = state.layers.length % 4;
        const layer = {
          id,
          name: file.name ? file.name.replace(/\.[^.]+$/, "") : `Reference ${state.layers.length + 1}`,
          dataUrl,
          natW,
          natH,
          x: Math.max(14, sw - w - 14 - offsetIdx * 18),
          y: 54 + offsetIdx * 22,
          w,
          h,
          visible: true,
          locked: false,
          clickThrough: false,
          lockAspect: true,
          opacity: 0.94,
          rotation: 0,
          flipH: false,
          flipV: false,
          brightness: 100,
          contrast: 100,
          grayscale: false,
          edgeTrace: false,
          blendMode: "normal",
          grid: "off",
          crop: { t: 0, r: 0, b: 0, l: 0 },
        };
        imageCache.set(id, imgEl);
        state.layers.push(layer);
        state.activeId = id;
        state.allHidden = false;
        notify(`Added reference image: ${layer.name}`);
      } catch (err) {
        notify(`Could not load image: ${err.message}`);
      }
    }
    saveState();
    renderAll();
  }

  function removeLayer(id) {
    state.layers = state.layers.filter((l) => l.id !== id);
    imageCache.delete(id);
    edgeCache.delete(id);
    if (state.activeId === id) {
      state.activeId = state.layers[0]?.id || null;
    }
    if (!state.layers.length) state.eyedropperActive = false;
    saveState();
    renderAll();
  }

  function syncToggleBtn() {
    const visCount = state.allHidden ? 0 : state.layers.filter((l) => l.visible).length;
    const isActive = state.drawerOpen || visCount > 0;
    if (toggleBtnEl) {
      toggleBtnEl.classList.toggle("active", isActive);
      toggleBtnEl.textContent = visCount > 0 ? `📌 Ref (${visCount})` : "📌 Ref Images";
    }
    const mobileBtn = document.getElementById("bp-m-ref-btn");
    if (mobileBtn) {
      mobileBtn.classList.toggle("active", isActive);
    }
  }

  function sampleColorFromEvent(layer, ev, innerEl) {
    const imgEl = ensureLoadedImage(layer);
    if (!imgEl || !imgEl.complete) return;
    const rect = innerEl.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const dx = ev.clientX - cx;
    const dy = ev.clientY - cy;
    const rad = (-layer.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    let lx = dx * cos - dy * sin;
    let ly = dx * sin + dy * cos;
    if (layer.flipH) lx = -lx;
    if (layer.flipV) ly = -ly;

    const u = clamp(lx / Math.max(1, layer.w) + 0.5, 0, 1);
    const v = clamp(ly / Math.max(1, layer.h) + 0.5, 0, 1);
    const px = clamp(Math.floor(u * (imgEl.naturalWidth || imgEl.width)), 0, (imgEl.naturalWidth || imgEl.width) - 1);
    const py = clamp(Math.floor(v * (imgEl.naturalHeight || imgEl.height)), 0, (imgEl.naturalHeight || imgEl.height) - 1);

    const cv = document.createElement("canvas");
    cv.width = 1;
    cv.height = 1;
    const ctx = cv.getContext("2d");
    ctx.drawImage(imgEl, px, py, 1, 1, 0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    const hex = rgbToHex(d[0], d[1], d[2]);

    state.eyedropperActive = false;
    onSampleColor?.(hex);
    notify(`Sampled reference color ${hex}`);
    renderAll();
  }

  function buildGridMarkup(gridMode) {
    if (!gridMode || gridMode === "off") return "";
    const n = gridMode === "8x8" ? 8 : gridMode === "6x6" ? 6 : 4;
    const lines = [];
    for (let i = 1; i < n; i++) {
      const pct = (i / n) * 100;
      lines.push(`<div class="bp-ref-grid-v" style="left:${pct}%;"></div>`);
      lines.push(`<div class="bp-ref-grid-h" style="top:${pct}%;"></div>`);
    }
    return `<div class="bp-ref-grid-overlay">${lines.join("")}</div>`;
  }

  function renderStage() {
    stageEl.innerHTML = "";
    const visibleLayers = state.allHidden ? [] : state.layers.filter((l) => l.visible);

    for (const layer of visibleLayers) {
      const isActive = layer.id === state.activeId;
      const card = document.createElement("div");
      card.className = [
        "bp-ref-item",
        isActive ? "active" : "",
        layer.locked ? "locked" : "",
        layer.clickThrough ? "click-through" : "",
        state.eyedropperActive && isActive ? "eyedropper" : "",
      ].filter(Boolean).join(" ");

      card.style.left = `${Math.round(layer.x)}px`;
      card.style.top = `${Math.round(layer.y)}px`;
      card.style.width = `${Math.round(layer.w)}px`;
      card.style.height = `${Math.round(layer.h)}px`;
      card.style.opacity = String(clamp(layer.opacity ?? 0.94, 0.05, 1));
      card.style.mixBlendMode = layer.blendMode || "normal";

      let srcUrl = layer.dataUrl;
      if (layer.edgeTrace) {
        if (edgeCache.has(layer.id)) {
          srcUrl = edgeCache.get(layer.id);
        } else {
          const img = ensureLoadedImage(layer);
          if (img.complete && (img.naturalWidth || img.width) > 0) {
            const eUrl = computeSobelEdgeDataUrl(img);
            edgeCache.set(layer.id, eUrl);
            srcUrl = eUrl;
          }
        }
      }

      const crop = layer.crop || { t: 0, r: 0, b: 0, l: 0 };
      const filterStr = [
        `brightness(${layer.brightness ?? 100}%)`,
        `contrast(${layer.contrast ?? 100}%)`,
        layer.grayscale ? "grayscale(100%)" : "",
      ].filter(Boolean).join(" ");
      const sx = layer.flipH ? -1 : 1;
      const sy = layer.flipV ? -1 : 1;
      const transformStr = `rotate(${layer.rotation || 0}deg) scale(${sx}, ${sy})`;
      const clipStr = `inset(${crop.t || 0}% ${crop.r || 0}% ${crop.b || 0}% ${crop.l || 0}%)`;

      card.innerHTML = `
        <div class="bp-ref-card-inner" style="transform:${transformStr}; clip-path:${clipStr};">
          <img src="${srcUrl}" alt="${esc(layer.name)}" draggable="false" style="filter:${filterStr};" />
          ${buildGridMarkup(layer.grid)}
        </div>
        ${!layer.clickThrough ? `
          <div class="bp-ref-card-bar">
            <span class="bp-ref-card-title" title="${esc(layer.name)}">${esc(layer.name)}</span>
            <button type="button" data-act="pin" class="${layer.locked ? "on" : ""}" title="Pin / Lock position &amp; size">📌</button>
            <button type="button" data-act="ghost" class="${layer.clickThrough ? "on" : ""}" title="Click-Through (Build Over)">👻</button>
            <button type="button" data-act="trace" title="Center Trace Preset (40% + Click-Through)">📐</button>
            <button type="button" data-act="dock" title="Dock Top-Right">↗</button>
            <button type="button" data-act="drawer" title="Edit Filters, Crop &amp; Eyedropper">⚙</button>
            <button type="button" data-act="remove" title="Remove">✕</button>
          </div>
          ${!layer.locked ? `
            <div class="bp-ref-handle nw" data-dir="nw"></div>
            <div class="bp-ref-handle ne" data-dir="ne"></div>
            <div class="bp-ref-handle sw" data-dir="sw"></div>
            <div class="bp-ref-handle se" data-dir="se"></div>
          ` : ""}
        ` : ""}
      `;

      if (!layer.clickThrough) {
        const innerEl = card.querySelector(".bp-ref-card-inner");

        card.querySelectorAll(".bp-ref-card-bar button").forEach((btn) => {
          btn.addEventListener("pointerdown", (e) => e.stopPropagation());
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const act = btn.dataset.act;
            state.activeId = layer.id;
            if (act === "pin") {
              layer.locked = !layer.locked;
              saveState();
              renderAll();
            } else if (act === "ghost") {
              layer.clickThrough = !layer.clickThrough;
              saveState();
              renderAll();
            } else if (act === "trace") {
              applyDockPreset(layer, "trace");
            } else if (act === "dock") {
              applyDockPreset(layer, "top-right");
            } else if (act === "drawer") {
              state.drawerOpen = true;
              onDrawerToggle?.(true);
              renderAll();
            } else if (act === "remove") {
              removeLayer(layer.id);
            }
          });
        });

        card.addEventListener("pointerdown", (e) => {
          state.activeId = layer.id;
          if (state.eyedropperActive) {
            e.preventDefault();
            e.stopPropagation();
            sampleColorFromEvent(layer, e, innerEl);
            return;
          }
          if (e.button !== 0) return;

          const handle = e.target.closest(".bp-ref-handle");
          if (handle && !layer.locked) {
            e.preventDefault();
            e.stopPropagation();
            const dir = handle.dataset.dir;
            const startX = e.clientX;
            const startY = e.clientY;
            const orig = { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
            const aspect = (layer.natW || orig.w) / Math.max(1, layer.natH || orig.h);
            handle.setPointerCapture?.(e.pointerId);

            const onMove = (mv) => {
              const dx = mv.clientX - startX;
              const dy = mv.clientY - startY;
              let nx = orig.x, ny = orig.y, nw = orig.w, nh = orig.h;
              if (dir.includes("e")) nw = Math.max(80, orig.w + dx);
              if (dir.includes("s")) nh = Math.max(60, orig.h + dy);
              if (dir.includes("w")) {
                nw = Math.max(80, orig.w - dx);
                nx = orig.x + (orig.w - nw);
              }
              if (dir.includes("n")) {
                nh = Math.max(60, orig.h - dy);
                ny = orig.y + (orig.h - nh);
              }
              if (layer.lockAspect) {
                nh = Math.max(60, Math.round(nw / aspect));
                if (dir.includes("n")) ny = orig.y + (orig.h - nh);
              }
              layer.x = nx; layer.y = ny; layer.w = nw; layer.h = nh;
              card.style.left = `${Math.round(nx)}px`;
              card.style.top = `${Math.round(ny)}px`;
              card.style.width = `${Math.round(nw)}px`;
              card.style.height = `${Math.round(nh)}px`;
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              window.removeEventListener("pointercancel", onUp);
              saveState();
              renderAll();
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
            return;
          }

          if (!layer.locked) {
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX;
            const startY = e.clientY;
            const origX = layer.x;
            const origY = layer.y;
            const { w: sw, h: sh } = stageSize();
            card.setPointerCapture?.(e.pointerId);

            const onMove = (mv) => {
              layer.x = clamp(origX + (mv.clientX - startX), -layer.w + 48, sw - 48);
              layer.y = clamp(origY + (mv.clientY - startY), 8, sh - 40);
              card.style.left = `${Math.round(layer.x)}px`;
              card.style.top = `${Math.round(layer.y)}px`;
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              window.removeEventListener("pointercancel", onUp);
              saveState();
              renderAll();
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
          } else {
            renderAll();
          }
        });
      }

      stageEl.appendChild(card);
    }

    // Floating unlock pill when any visible layer is click-through and drawer is closed
    const ghostLayers = visibleLayers.filter((l) => l.clickThrough);
    if (ghostLayers.length > 0 && !state.drawerOpen) {
      const pill = document.createElement("div");
      pill.className = "bp-ref-unlock-pill";
      pill.innerHTML = `
        <span>👻 ${ghostLayers.length} Trace Ref${ghostLayers.length > 1 ? "s" : ""} Click-Through</span>
        <button type="button" id="bp-ref-unlock-btn" class="bp-mini-btn">🔓 Unlock</button>
        <button type="button" id="bp-ref-edit-btn" class="bp-mini-btn">⚙</button>
      `;
      pill.querySelector("#bp-ref-unlock-btn").addEventListener("click", () => {
        for (const l of ghostLayers) l.clickThrough = false;
        saveState();
        renderAll();
      });
      pill.querySelector("#bp-ref-edit-btn").addEventListener("click", () => {
        state.drawerOpen = true;
        onDrawerToggle?.(true);
        renderAll();
      });
      stageEl.appendChild(pill);
    }
  }

  function renderDrawer() {
    drawerEl.classList.toggle("hidden", !state.drawerOpen);
    if (!state.drawerOpen) return;

    const act = getActiveLayer();
    drawerEl.innerHTML = `
      <div class="bp-ref-drawer-head">
        <span>📌 Reference Images</span>
        <div style="display:flex; gap:4px;">
          <button type="button" id="ref-add-btn" class="bp-mini-btn bp-accent-btn">+ Add Image</button>
          <button type="button" id="ref-close-btn" class="bp-mini-btn">✕</button>
        </div>
        <input id="ref-file-input" type="file" accept="image/*" multiple class="hidden" />
      </div>

      <div class="bp-ref-drawer-body">
        <div class="bp-ref-drop-hint">Tap <strong>+ Add Image</strong>, drop on canvas, or <strong>Ctrl+V</strong></div>

        ${state.layers.length === 0 ? `
          <div style="font-size:12px; color:var(--muted); padding:8px 4px; text-align:center;">
            No reference images loaded yet. Click <strong>+ Add Image</strong>, paste with <strong>Ctrl+V</strong>, or drop a photo/blueprint onto the 3D canvas.
          </div>
        ` : `
          <div class="bp-ref-layer-bar">
            <span style="font-size:11px; font-weight:800; color:var(--muted);">LAYERS (${state.layers.length})</span>
            <button type="button" id="ref-hide-all-btn" class="bp-mini-btn">${state.allHidden ? "👁 Show All" : "🚫 Hide All"}</button>
          </div>
          <div class="bp-ref-layers">
            ${state.layers.map((l) => `
              <div class="bp-ref-layer-row ${l.id === act?.id ? "active" : ""}" data-id="${l.id}">
                <button type="button" class="bp-mini-btn ref-eye-btn" data-id="${l.id}" title="Show/Hide">${l.visible ? "👁" : "🚫"}</button>
                <span class="bp-ref-layer-name" title="${esc(l.name)}">${esc(l.name)}</span>
                ${l.locked ? `<span title="Pinned">📌</span>` : ""}
                ${l.clickThrough ? `<span title="Click-Through">👻</span>` : ""}
                <button type="button" class="bp-mini-btn ref-del-btn" data-id="${l.id}" title="Remove">✕</button>
              </div>
            `).join("")}
          </div>

          ${act ? `
            <div class="bp-sec-card">
              <div class="bp-sec-title">Dock &amp; Lock</div>
              <div style="display:flex; gap:4px; flex-wrap:wrap;">
                <button type="button" class="bp-mini-btn ref-dock-btn" data-dock="top-right">↗ Top-Right</button>
                <button type="button" class="bp-mini-btn ref-dock-btn" data-dock="top-left">↖ Top-Left</button>
                <button type="button" class="bp-mini-btn ref-dock-btn" data-dock="trace">⛶ Center Trace</button>
                <button type="button" class="bp-mini-btn ref-dock-btn" data-dock="reset">↺ Reset</button>
              </div>
              <div class="bp-ref-checks">
                <label><input id="ref-chk-lock" type="checkbox" ${act.locked ? "checked" : ""} /> 📌 Pin / Lock</label>
                <label><input id="ref-chk-ghost" type="checkbox" ${act.clickThrough ? "checked" : ""} /> 👻 Click-Through</label>
                <label><input id="ref-chk-aspect" type="checkbox" ${act.lockAspect ? "checked" : ""} /> 🔒 Lock Aspect</label>
              </div>
              <button type="button" id="ref-eyedrop-btn" class="bp-tool-btn ${state.eyedropperActive ? "active" : ""}" ${act.clickThrough ? "disabled title='Disable Click-Through to sample color'" : ""}>
                ${state.eyedropperActive ? "💧 Click Image to Sample Color..." : "💧 Sample Color from Image"}
              </button>
            </div>

            <div class="bp-sec-card">
              <div class="bp-sec-title">Transform &amp; Grid</div>
              <div class="bp-num-field">
                <label>Opacity: <span id="ref-op-val">${Math.round((act.opacity ?? 0.94) * 100)}%</span></label>
                <input id="ref-op" type="range" min="10" max="100" value="${Math.round((act.opacity ?? 0.94) * 100)}" />
              </div>
              <div class="bp-num-field">
                <label>Rotation: <span id="ref-rot-val">${act.rotation || 0}°</span></label>
                <input id="ref-rot" type="range" min="-180" max="180" value="${act.rotation || 0}" />
              </div>
              <div style="display:flex; gap:4px; flex-wrap:wrap;">
                <button type="button" id="ref-rot-m90" class="bp-mini-btn">-90°</button>
                <button type="button" id="ref-rot-0" class="bp-mini-btn">0°</button>
                <button type="button" id="ref-rot-p90" class="bp-mini-btn">+90°</button>
                <button type="button" id="ref-fliph" class="bp-mini-btn ${act.flipH ? "active" : ""}">↔ Flip H</button>
                <button type="button" id="ref-flipv" class="bp-mini-btn ${act.flipV ? "active" : ""}">↕ Flip V</button>
              </div>
              <div class="bp-grid-2">
                <div class="bp-num-field">
                  <label>Grid Overlay</label>
                  <select id="ref-grid">
                    <option value="off" ${act.grid === "off" ? "selected" : ""}>Off</option>
                    <option value="4x4" ${act.grid === "4x4" ? "selected" : ""}>4×4 Bays</option>
                    <option value="6x6" ${act.grid === "6x6" ? "selected" : ""}>6×6 Bays</option>
                    <option value="8x8" ${act.grid === "8x8" ? "selected" : ""}>8×8 Bays</option>
                  </select>
                </div>
                <div class="bp-num-field">
                  <label>Blend Mode</label>
                  <select id="ref-blend">
                    <option value="normal" ${act.blendMode === "normal" ? "selected" : ""}>Normal</option>
                    <option value="screen" ${act.blendMode === "screen" ? "selected" : ""}>Screen</option>
                    <option value="multiply" ${act.blendMode === "multiply" ? "selected" : ""}>Multiply</option>
                  </select>
                </div>
              </div>
            </div>

            <div class="bp-sec-card">
              <div class="bp-sec-title">Filters &amp; Crop</div>
              <div class="bp-grid-2">
                <div class="bp-num-field">
                  <label>Brightness: <span id="ref-br-val">${act.brightness ?? 100}%</span></label>
                  <input id="ref-br" type="range" min="30" max="200" value="${act.brightness ?? 100}" />
                </div>
                <div class="bp-num-field">
                  <label>Contrast: <span id="ref-ct-val">${act.contrast ?? 100}%</span></label>
                  <input id="ref-ct" type="range" min="30" max="250" value="${act.contrast ?? 100}" />
                </div>
              </div>
              <div class="bp-ref-checks">
                <label><input id="ref-chk-gray" type="checkbox" ${act.grayscale ? "checked" : ""} /> Grayscale</label>
                <label><input id="ref-chk-edge" type="checkbox" ${act.edgeTrace ? "checked" : ""} /> ✏️ Edge Trace</label>
              </div>
              <div class="bp-grid-2">
                <div class="bp-num-field"><label>Crop Top %</label><input id="ref-ctop" type="range" min="0" max="45" value="${act.crop?.t || 0}" /></div>
                <div class="bp-num-field"><label>Crop Right %</label><input id="ref-cright" type="range" min="0" max="45" value="${act.crop?.r || 0}" /></div>
                <div class="bp-num-field"><label>Crop Bottom %</label><input id="ref-cbot" type="range" min="0" max="45" value="${act.crop?.b || 0}" /></div>
                <div class="bp-num-field"><label>Crop Left %</label><input id="ref-cleft" type="range" min="0" max="45" value="${act.crop?.l || 0}" /></div>
              </div>
              <button type="button" id="ref-crop-reset" class="bp-mini-btn">Reset Crop</button>
            </div>
          ` : ""}
        `}
      </div>
    `;

    const fileInput = drawerEl.querySelector("#ref-file-input");
    drawerEl.querySelector("#ref-add-btn")?.addEventListener("click", () => fileInput.click());
    fileInput?.addEventListener("change", (e) => {
      if (e.target.files?.length) addImageFiles(e.target.files);
      fileInput.value = "";
    });
    drawerEl.querySelector("#ref-close-btn")?.addEventListener("click", () => {
      state.drawerOpen = false;
      state.eyedropperActive = false;
      onDrawerToggle?.(false);
      renderAll();
    });
    drawerEl.querySelector("#ref-hide-all-btn")?.addEventListener("click", () => {
      state.allHidden = !state.allHidden;
      saveState();
      renderAll();
    });

    drawerEl.querySelectorAll(".bp-ref-layer-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        state.activeId = row.dataset.id;
        saveState();
        renderAll();
      });
    });
    drawerEl.querySelectorAll(".ref-eye-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const l = state.layers.find((x) => x.id === btn.dataset.id);
        if (l) {
          l.visible = !l.visible;
          saveState();
          renderAll();
        }
      });
    });
    drawerEl.querySelectorAll(".ref-del-btn").forEach((btn) => {
      btn.addEventListener("click", () => removeLayer(btn.dataset.id));
    });

    if (!act) return;

    drawerEl.querySelectorAll(".ref-dock-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyDockPreset(act, btn.dataset.dock));
    });
    drawerEl.querySelector("#ref-chk-lock")?.addEventListener("change", (e) => {
      act.locked = e.target.checked; saveState(); renderAll();
    });
    drawerEl.querySelector("#ref-chk-ghost")?.addEventListener("change", (e) => {
      act.clickThrough = e.target.checked;
      if (act.clickThrough) state.eyedropperActive = false;
      saveState(); renderAll();
    });
    drawerEl.querySelector("#ref-chk-aspect")?.addEventListener("change", (e) => {
      act.lockAspect = e.target.checked; saveState();
    });
    drawerEl.querySelector("#ref-eyedrop-btn")?.addEventListener("click", () => {
      state.eyedropperActive = !state.eyedropperActive;
      renderAll();
    });

    drawerEl.querySelector("#ref-op")?.addEventListener("input", (e) => {
      act.opacity = parseInt(e.target.value, 10) / 100;
      drawerEl.querySelector("#ref-op-val").textContent = `${e.target.value}%`;
      renderStage();
    });
    drawerEl.querySelector("#ref-op")?.addEventListener("change", saveState);

    drawerEl.querySelector("#ref-rot")?.addEventListener("input", (e) => {
      act.rotation = parseInt(e.target.value, 10) || 0;
      drawerEl.querySelector("#ref-rot-val").textContent = `${act.rotation}°`;
      renderStage();
    });
    drawerEl.querySelector("#ref-rot")?.addEventListener("change", saveState);

    drawerEl.querySelector("#ref-rot-m90")?.addEventListener("click", () => {
      act.rotation = ((act.rotation || 0) - 90 + 540) % 360 - 180;
      saveState(); renderAll();
    });
    drawerEl.querySelector("#ref-rot-0")?.addEventListener("click", () => {
      act.rotation = 0; saveState(); renderAll();
    });
    drawerEl.querySelector("#ref-rot-p90")?.addEventListener("click", () => {
      act.rotation = ((act.rotation || 0) + 90 + 540) % 360 - 180;
      saveState(); renderAll();
    });
    drawerEl.querySelector("#ref-fliph")?.addEventListener("click", () => {
      act.flipH = !act.flipH; saveState(); renderAll();
    });
    drawerEl.querySelector("#ref-flipv")?.addEventListener("click", () => {
      act.flipV = !act.flipV; saveState(); renderAll();
    });

    drawerEl.querySelector("#ref-grid")?.addEventListener("change", (e) => {
      act.grid = e.target.value; saveState(); renderStage();
    });
    drawerEl.querySelector("#ref-blend")?.addEventListener("change", (e) => {
      act.blendMode = e.target.value; saveState(); renderStage();
    });

    drawerEl.querySelector("#ref-br")?.addEventListener("input", (e) => {
      act.brightness = parseInt(e.target.value, 10) || 100;
      drawerEl.querySelector("#ref-br-val").textContent = `${act.brightness}%`;
      renderStage();
    });
    drawerEl.querySelector("#ref-br")?.addEventListener("change", saveState);

    drawerEl.querySelector("#ref-ct")?.addEventListener("input", (e) => {
      act.contrast = parseInt(e.target.value, 10) || 100;
      drawerEl.querySelector("#ref-ct-val").textContent = `${act.contrast}%`;
      renderStage();
    });
    drawerEl.querySelector("#ref-ct")?.addEventListener("change", saveState);

    drawerEl.querySelector("#ref-chk-gray")?.addEventListener("change", (e) => {
      act.grayscale = e.target.checked; saveState(); renderStage();
    });
    drawerEl.querySelector("#ref-chk-edge")?.addEventListener("change", (e) => {
      act.edgeTrace = e.target.checked;
      saveState();
      renderStage();
    });

    const bindCrop = (id, key) => {
      const el = drawerEl.querySelector(id);
      el?.addEventListener("input", () => {
        act.crop = { t: 0, r: 0, b: 0, l: 0, ...(act.crop || {}), [key]: parseInt(el.value, 10) || 0 };
        renderStage();
      });
      el?.addEventListener("change", saveState);
    };
    bindCrop("#ref-ctop", "t");
    bindCrop("#ref-cright", "r");
    bindCrop("#ref-cbot", "b");
    bindCrop("#ref-cleft", "l");
    drawerEl.querySelector("#ref-crop-reset")?.addEventListener("click", () => {
      act.crop = { t: 0, r: 0, b: 0, l: 0 };
      saveState(); renderAll();
    });
  }

  function renderAll() {
    syncToggleBtn();
    renderStage();
    renderDrawer();
  }

  // Toolbar toggle
  toggleBtnEl?.addEventListener("click", () => {
    state.drawerOpen = !state.drawerOpen;
    if (!state.drawerOpen) state.eyedropperActive = false;
    onDrawerToggle?.(state.drawerOpen);
    renderAll();
  });

  // Drag & Drop image files onto center viewport or drawer
  const hasImageDrop = (dt) => {
    if (!dt) return false;
    if (dt.items) {
      for (const it of dt.items) {
        if (it.kind === "file" && it.type.startsWith("image/")) return true;
      }
    }
    if (dt.files) {
      for (const f of dt.files) {
        if (f.type.startsWith("image/")) return true;
      }
    }
    return false;
  };
  centerPaneEl?.addEventListener("dragover", (e) => {
    if (hasImageDrop(e.dataTransfer)) {
      e.preventDefault();
      centerPaneEl.classList.add("ref-drop-active");
    }
  });
  centerPaneEl?.addEventListener("dragleave", () => {
    centerPaneEl.classList.remove("ref-drop-active");
  });
  centerPaneEl?.addEventListener("drop", (e) => {
    centerPaneEl.classList.remove("ref-drop-active");
    if (hasImageDrop(e.dataTransfer)) {
      e.preventDefault();
      addImageFiles(e.dataTransfer.files);
    }
  });

  // Global Ctrl+V paste listener when modals are closed and no input is focused
  window.addEventListener("paste", (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (pixelArtModalEl && !pixelArtModalEl.classList.contains("hidden")) return;
    if (document.querySelector(".bp-modal:not(.hidden)")) return;
    const items = e.clipboardData?.items || [];
    const files = [];
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      addImageFiles(files);
    }
  });

  loadSavedState();
  renderAll();

  return {
    openDrawer() {
      state.drawerOpen = true;
      onDrawerToggle?.(true);
      renderAll();
    },
    closeDrawer() {
      if (!state.drawerOpen && !state.eyedropperActive) return;
      state.drawerOpen = false;
      state.eyedropperActive = false;
      onDrawerToggle?.(false);
      renderAll();
    },
    addImageFiles,
  };
}
