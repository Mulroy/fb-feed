// Image-to-Signs Pixel Art Generator (bp_pixel_art.js)
// Supports 1x1 Exact, 2x1 Vertical Half-Block (▀), and 2x2 Quadrant Packing with alpha cutout, dithering, & optional backing walls.

import { yawDegToQuat } from "./bp_snapping.js?v=20261212_1109";
import { decodeAssetToken } from "./bp_sbp_codec.js?v=20261212_1109";
import { transformPointByQuat } from "./bp_viewport_3d.js?v=20261212_1109";

const QUAD_GLYPHS = [
  { mask: 0b0000, ch: "" },
  { mask: 0b0001, ch: "▘" },
  { mask: 0b0010, ch: "▝" },
  { mask: 0b0011, ch: "▀" },
  { mask: 0b0100, ch: "▖" },
  { mask: 0b0101, ch: "▌" },
  { mask: 0b0110, ch: "▞" },
  { mask: 0b0111, ch: "▛" },
  { mask: 0b1000, ch: "▗" },
  { mask: 0b1001, ch: "▚" },
  { mask: 0b1010, ch: "▐" },
  { mask: 0b1011, ch: "▜" },
  { mask: 0b1100, ch: "▄" },
  { mask: 0b1101, ch: "▙" },
  { mask: 0b1110, ch: "▟" },
  { mask: 0b1111, ch: "█" },
];

function rgbHex(r, g, b) {
  return (
    "#" +
    [r, g, b]
      .map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0"))
      .join("")
  );
}

function quantizeStep(v, levels) {
  if (!levels || levels >= 256) return v;
  const step = 255 / (levels - 1);
  return Math.round(v / step) * step;
}

function sampleImageToPixels(img, pixW, pixH, quantLevels, ditherAmt, alphaCutoff) {
  const c = document.createElement("canvas");
  c.width = pixW;
  c.height = pixH;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, pixW, pixH);
  ctx.drawImage(img, 0, 0, pixW, pixH);

  const imgData = ctx.getImageData(0, 0, pixW, pixH);
  const d = new Float32Array(imgData.data.length);
  for (let i = 0; i < imgData.data.length; i++) d[i] = imgData.data[i];

  const levels = quantLevels === 16 ? 3 : quantLevels === 32 ? 4 : quantLevels === 64 ? 5 : 0;

  for (let y = 0; y < pixH; y++) {
    for (let x = 0; x < pixW; x++) {
      const idx = (y * pixW + x) * 4;
      const a = d[idx + 3];
      if (a < alphaCutoff) continue;

      const oldR = d[idx], oldG = d[idx + 1], oldB = d[idx + 2];
      const newR = levels ? quantizeStep(oldR, levels) : Math.max(0, Math.min(255, Math.round(oldR)));
      const newG = levels ? quantizeStep(oldG, levels) : Math.max(0, Math.min(255, Math.round(oldG)));
      const newB = levels ? quantizeStep(oldB, levels) : Math.max(0, Math.min(255, Math.round(oldB)));

      d[idx] = newR;
      d[idx + 1] = newG;
      d[idx + 2] = newB;

      if (ditherAmt > 0 && levels > 0) {
        const er = (oldR - newR) * ditherAmt;
        const eg = (oldG - newG) * ditherAmt;
        const eb = (oldB - newB) * ditherAmt;
        const spread = (nx, ny, w) => {
          if (nx < 0 || nx >= pixW || ny >= pixH) return;
          const ni = (ny * pixW + nx) * 4;
          if (d[ni + 3] < alphaCutoff) return;
          d[ni] += er * w;
          d[ni + 1] += eg * w;
          d[ni + 2] += eb * w;
        };
        spread(x + 1, y, 7 / 16);
        spread(x - 1, y + 1, 3 / 16);
        spread(x, y + 1, 5 / 16);
        spread(x + 1, y + 1, 1 / 16);
      }
    }
  }
  return d;
}

function pack2x2Cell(tl, tr, bl, br, alphaCut) {
  const pts = [tl, tr, bl, br];
  const opaque = pts.filter((p) => p[3] >= alphaCut);
  if (opaque.length === 0) return null;

  if (opaque.length === 1) {
    const c = rgbHex(opaque[0][0], opaque[0][1], opaque[0][2]);
    return { fg: c, bg: c, ch: "" };
  }

  // Pick 2 farthest colors in RGB space among the 4 sub-pixels
  let bestPair = [opaque[0], opaque[1]];
  let maxD = -1;
  for (let i = 0; i < opaque.length; i++) {
    for (let j = i + 1; j < opaque.length; j++) {
      const dr = opaque[i][0] - opaque[j][0];
      const dg = opaque[i][1] - opaque[j][1];
      const db = opaque[i][2] - opaque[j][2];
      const d = dr * dr + dg * dg + db * db;
      if (d > maxD) {
        maxD = d;
        bestPair = [opaque[i], opaque[j]];
      }
    }
  }
  const cA = bestPair[0];
  const cB = bestPair[1];
  const fgSum = [0, 0, 0], bgSum = [0, 0, 0];
  let fgCnt = 0, bgCnt = 0;
  let mask = 0;

  for (let i = 0; i < 4; i++) {
    const p = pts[i];
    const pUse = p[3] >= alphaCut ? p : cB;
    const dA = (pUse[0] - cA[0]) ** 2 + (pUse[1] - cA[1]) ** 2 + (pUse[2] - cA[2]) ** 2;
    const dB = (pUse[0] - cB[0]) ** 2 + (pUse[1] - cB[1]) ** 2 + (pUse[2] - cB[2]) ** 2;
    if (dA <= dB) {
      mask |= 1 << i;
      fgSum[0] += pUse[0]; fgSum[1] += pUse[1]; fgSum[2] += pUse[2];
      fgCnt++;
    } else {
      bgSum[0] += pUse[0]; bgSum[1] += pUse[1]; bgSum[2] += pUse[2];
      bgCnt++;
    }
  }

  const fgHex = fgCnt ? rgbHex(fgSum[0] / fgCnt, fgSum[1] / fgCnt, fgSum[2] / fgCnt) : rgbHex(cA[0], cA[1], cA[2]);
  const bgHex = bgCnt ? rgbHex(bgSum[0] / bgCnt, bgSum[1] / bgCnt, bgSum[2] / bgCnt) : fgHex;
  const glyph = QUAD_GLYPHS.find((g) => g.mask === mask)?.ch || "";
  return { fg: fgHex, bg: bgHex, ch: glyph };
}

export function mountPixelArtModal(modalEl, bodyEl, catalog, getDesignerDims, onStampToBlueprint) {
  const signs = (catalog?.buildables || [])
    .filter((b) => b.kind === "sign" && b.snap?.signSizeCm)
    .sort((a, b) => (a.snap.signSizeCm[0] * a.snap.signSizeCm[1]) - (b.snap.signSizeCm[0] * b.snap.signSizeCm[1]));

  const defaultSign = signs.find((s) => s.className.includes("Square_Tiny")) || signs[0];
  const layout1x1 =
    catalog?.signLayouts?.find((l) => l.id === "BPW_Sign1x1_2") ||
    catalog?.signLayouts?.[0] ||
    { classPath: "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign1x1_2.BPW_Sign1x1_2_C" };

  const state = {
    img: null,
    imgName: "",
    signId: defaultSign?.id || "",
    cols: 24,
    rows: 24,
    lockAspect: true,
    packMode: "1x1", // 1x1 | 2x1 | 2x2
    alphaCutout: true,
    alphaThreshold: 64,
    quantLevels: 0, // 0=full, 64, 32, 16
    dither: 0.35,
    emissive: 1,
    glossiness: 0,
    orientation: "north", // north | south | east | west | floor | custom
    customYaw: 0,
    customPitch: 0,
    addBackingWall: false,
    cells: [],
  };

  function getSelectedSign() {
    return signs.find((s) => s.id === state.signId) || defaultSign;
  }

  function renderUI() {
    bodyEl.innerHTML = `
      <div class="bp-pa-grid">
        <div class="bp-pa-preview-box">
          <div style="display:flex; gap:6px; width:100%;">
            <button type="button" id="pa-pick-btn" class="bp-tool-btn" style="flex:1">📂 Load Image</button>
            <input id="pa-file-input" type="file" accept="image/*" class="hidden" />
          </div>
          <div id="pa-dropzone" style="width:100%; border:1px dashed #3b4b68; border-radius:6px; padding:8px; text-align:center; font-size:11.5px; color:var(--muted);">
            Drop image here or press <strong>Ctrl+V</strong> to paste
          </div>
          <canvas id="pa-preview-canvas" class="bp-pa-canvas" width="280" height="280"></canvas>
          <div id="pa-stats" style="font-size:12px; color:#cbd5e1; text-align:center;"></div>
          <div id="pa-warn" class="bp-warn-pill bp-warn-ok">Ready</div>
        </div>

        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="bp-sec-card">
            <div class="bp-sec-title">Sign Tile &amp; Resolution</div>
            <div class="bp-grid-2">
              <div class="bp-num-field">
                <label>Sign Type</label>
                <select id="pa-sign-sel">
                  ${signs.map((s) => `<option value="${s.id}" ${s.id === state.signId ? "selected" : ""}>${s.displayName}</option>`).join("")}
                </select>
              </div>
              <div class="bp-num-field">
                <label>Pixel Packing Mode</label>
                <select id="pa-pack-sel">
                  <option value="1x1" ${state.packMode === "1x1" ? "selected" : ""}>1x1 Exact (1 Sign = 1 Pixel)</option>
                  <option value="2x1" ${state.packMode === "2x1" ? "selected" : ""}>2x1 Half-Block ▀ (2x Vertical)</option>
                  <option value="2x2" ${state.packMode === "2x2" ? "selected" : ""}>2x2 Quadrant Pack (4x Res)</option>
                </select>
              </div>
            </div>
            <div class="bp-grid-3">
              <div class="bp-num-field">
                <label>Width (Signs)</label>
                <input id="pa-cols" type="number" min="1" max="120" value="${state.cols}" />
              </div>
              <div class="bp-num-field">
                <label>Height (Signs)</label>
                <input id="pa-rows" type="number" min="1" max="120" value="${state.rows}" />
              </div>
              <div class="bp-num-field" style="justify-content:flex-end;">
                <label style="display:flex; align-items:center; gap:5px; cursor:pointer; padding-top:16px;">
                  <input id="pa-lock-aspect" type="checkbox" ${state.lockAspect ? "checked" : ""} style="width:auto;" />
                  Lock Aspect
                </label>
              </div>
            </div>
          </div>

          <div class="bp-sec-card">
            <div class="bp-sec-title">Color, Alpha &amp; Finish</div>
            <div class="bp-grid-3">
              <div class="bp-num-field">
                <label style="display:flex; align-items:center; gap:5px;">
                  <input id="pa-alpha-chk" type="checkbox" ${state.alphaCutout ? "checked" : ""} style="width:auto;" />
                  Alpha Cutout
                </label>
                <input id="pa-alpha-thr" type="range" min="5" max="250" value="${state.alphaThreshold}" />
              </div>
              <div class="bp-num-field">
                <label>Palette</label>
                <select id="pa-quant-sel">
                  <option value="0" ${state.quantLevels === 0 ? "selected" : ""}>Full RGB</option>
                  <option value="64" ${state.quantLevels === 64 ? "selected" : ""}>64-Step</option>
                  <option value="32" ${state.quantLevels === 32 ? "selected" : ""}>32-Step</option>
                  <option value="16" ${state.quantLevels === 16 ? "selected" : ""}>16-Step</option>
                </select>
              </div>
              <div class="bp-num-field">
                <label>Dithering: ${Math.round(state.dither * 100)}%</label>
                <input id="pa-dither" type="range" min="0" max="1" step="0.05" value="${state.dither}" />
              </div>
            </div>
            <div class="bp-grid-2">
              <div class="bp-num-field">
                <label>Emission</label>
                <div class="bp-seg-group" role="group" aria-label="Sign Emission">
                  ${[0, 1, 2, 3].map((v) => `<button type="button" class="bp-seg-btn ${state.emissive === v ? "active" : ""}" data-pa-em="${v}" title="Emission ${v}">${v}</button>`).join("")}
                </div>
              </div>
              <div class="bp-num-field">
                <label>Finish</label>
                <div class="bp-seg-group" role="group" aria-label="Sign Finish">
                  <button type="button" class="bp-seg-btn ${state.glossiness === 0 ? "active" : ""}" data-pa-gl="0">Matte</button>
                  <button type="button" class="bp-seg-btn ${state.glossiness === 1 ? "active" : ""}" data-pa-gl="1">Glossy</button>
                </div>
              </div>
            </div>
          </div>

          <div class="bp-sec-card">
            <div class="bp-sec-title">3D Placement &amp; Backing</div>
            <div class="bp-grid-3">
              <div class="bp-num-field">
                <label>Orientation</label>
                <select id="pa-orient-sel">
                  <option value="north" ${state.orientation === "north" ? "selected" : ""}>Vertical (+X)</option>
                  <option value="south" ${state.orientation === "south" ? "selected" : ""}>Vertical (-X)</option>
                  <option value="east" ${state.orientation === "east" ? "selected" : ""}>Vertical (+Y)</option>
                  <option value="west" ${state.orientation === "west" ? "selected" : ""}>Vertical (-Y)</option>
                  <option value="floor" ${state.orientation === "floor" ? "selected" : ""}>Flat Floor (+Z)</option>
                  <option value="custom" ${state.orientation === "custom" ? "selected" : ""}>Custom Angle</option>
                </select>
              </div>
              <div class="bp-num-field">
                <label>Yaw (deg)</label>
                <input id="pa-cyaw" type="number" value="${state.customYaw}" ${state.orientation !== "custom" ? "disabled" : ""} />
              </div>
              <div class="bp-num-field">
                <label>Pitch (deg)</label>
                <input id="pa-cpitch" type="number" value="${state.customPitch}" ${state.orientation !== "custom" ? "disabled" : ""} />
              </div>
            </div>
            <label style="display:flex; align-items:center; gap:6px; font-size:12px; cursor:pointer;">
              <input id="pa-backing-chk" type="checkbox" ${state.addBackingWall ? "checked" : ""} style="width:auto;" />
              Auto-generate aligned backing wall tiles behind mosaic
            </label>
          </div>

          <div style="display:flex; justify-content:flex-end; gap:8px;">
            <button type="button" id="pa-stamp-btn" class="bp-tool-btn bp-export-btn" ${!state.img ? "disabled" : ""}>
              ✨ Generate &amp; Place into Blueprint
            </button>
          </div>
        </div>
      </div>
    `;

    const fileInput = document.getElementById("pa-file-input");
    document.getElementById("pa-pick-btn").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => {
      if (e.target.files?.[0]) loadImageFile(e.target.files[0]);
    });

    const dz = document.getElementById("pa-dropzone");
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.style.borderColor = "#f59e0b"; });
    dz.addEventListener("dragleave", () => { dz.style.borderColor = "#3b4b68"; });
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.style.borderColor = "#3b4b68";
      if (e.dataTransfer.files?.[0]) loadImageFile(e.dataTransfer.files[0]);
    });

    document.getElementById("pa-sign-sel").addEventListener("change", (e) => { state.signId = e.target.value; updatePreview(); });
    document.getElementById("pa-pack-sel").addEventListener("change", (e) => { state.packMode = e.target.value; updatePreview(); });
    document.getElementById("pa-lock-aspect").addEventListener("change", (e) => { state.lockAspect = e.target.checked; });
    document.getElementById("pa-cols").addEventListener("input", (e) => {
      state.cols = Math.max(1, Math.min(120, parseInt(e.target.value, 10) || 1));
      if (state.lockAspect && state.img) {
        const s = getSelectedSign();
        const [sw, sh] = s.snap.signSizeCm;
        const aspect = (state.img.height / state.img.width) * (sw / sh);
        state.rows = Math.max(1, Math.min(120, Math.round(state.cols * aspect)));
        document.getElementById("pa-rows").value = state.rows;
      }
      updatePreview();
    });
    document.getElementById("pa-rows").addEventListener("input", (e) => {
      state.rows = Math.max(1, Math.min(120, parseInt(e.target.value, 10) || 1));
      if (state.lockAspect && state.img) {
        const s = getSelectedSign();
        const [sw, sh] = s.snap.signSizeCm;
        const aspect = (state.img.width / state.img.height) * (sh / sw);
        state.cols = Math.max(1, Math.min(120, Math.round(state.rows * aspect)));
        document.getElementById("pa-cols").value = state.cols;
      }
      updatePreview();
    });
    document.getElementById("pa-alpha-chk").addEventListener("change", (e) => { state.alphaCutout = e.target.checked; updatePreview(); });
    document.getElementById("pa-alpha-thr").addEventListener("input", (e) => { state.alphaThreshold = parseInt(e.target.value, 10); updatePreview(); });
    document.getElementById("pa-quant-sel").addEventListener("change", (e) => { state.quantLevels = parseInt(e.target.value, 10); updatePreview(); });
    document.getElementById("pa-dither").addEventListener("input", (e) => { state.dither = parseFloat(e.target.value); updatePreview(); });
    bodyEl.querySelectorAll("[data-pa-em]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.emissive = parseInt(btn.dataset.paEm, 10) || 0;
        bodyEl.querySelectorAll("[data-pa-em]").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
    bodyEl.querySelectorAll("[data-pa-gl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.glossiness = parseInt(btn.dataset.paGl, 10) || 0;
        bodyEl.querySelectorAll("[data-pa-gl]").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
    document.getElementById("pa-orient-sel").addEventListener("change", (e) => {
      state.orientation = e.target.value;
      document.getElementById("pa-cyaw").disabled = state.orientation !== "custom";
      document.getElementById("pa-cpitch").disabled = state.orientation !== "custom";
    });
    document.getElementById("pa-cyaw").addEventListener("input", (e) => { state.customYaw = parseFloat(e.target.value) || 0; });
    document.getElementById("pa-cpitch").addEventListener("input", (e) => { state.customPitch = parseFloat(e.target.value) || 0; });
    document.getElementById("pa-backing-chk").addEventListener("change", (e) => { state.addBackingWall = e.target.checked; });
    document.getElementById("pa-stamp-btn").addEventListener("click", stampMosaic);

    updatePreview();
  }

  function loadImageFile(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      state.img = img;
      state.imgName = file.name || "Image";
      const s = getSelectedSign();
      const [sw, sh] = s.snap.signSizeCm;
      if (state.lockAspect) {
        const aspect = (img.height / img.width) * (sw / sh);
        state.rows = Math.max(1, Math.min(96, Math.round(state.cols * aspect)));
      }
      renderUI();
    };
    img.src = url;
  }

  function updatePreview() {
    const canvas = document.getElementById("pa-preview-canvas");
    const statsEl = document.getElementById("pa-stats");
    const warnEl = document.getElementById("pa-warn");
    const stampBtn = document.getElementById("pa-stamp-btn");
    if (!canvas || !statsEl || !warnEl) return;

    const sign = getSelectedSign();
    const [sw, sh] = sign.snap.signSizeCm;
    const multX = state.packMode === "2x2" ? 2 : 1;
    const multY = state.packMode === "2x1" || state.packMode === "2x2" ? 2 : 1;
    const pixW = state.cols * multX;
    const pixH = state.rows * multY;

    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!state.img) {
      state.cells = [];
      statsEl.textContent = `Grid: ${state.cols}x${state.rows} signs (${((state.cols * sw) / 100).toFixed(1)}m x ${((state.rows * sh) / 100).toFixed(1)}m)`;
      warnEl.textContent = "Load or paste an image to preview";
      warnEl.className = "bp-warn-pill bp-warn-ok";
      if (stampBtn) stampBtn.disabled = true;
      return;
    }

    const alphaCut = state.alphaCutout ? state.alphaThreshold : 0;
    const px = sampleImageToPixels(state.img, pixW, pixH, state.quantLevels, state.dither, alphaCut);

    const cells = [];
    const getPx = (x, y) => {
      const i = (y * pixW + x) * 4;
      return [px[i], px[i + 1], px[i + 2], px[i + 3]];
    };

    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        if (state.packMode === "1x1") {
          const p = getPx(c, r);
          if (p[3] < alphaCut) continue;
          const hex = rgbHex(p[0], p[1], p[2]);
          cells.push({ col: c, row: r, fg: hex, bg: hex, ch: "" });
        } else if (state.packMode === "2x1") {
          const top = getPx(c, r * 2);
          const bot = getPx(c, r * 2 + 1);
          const hasTop = top[3] >= alphaCut;
          const hasBot = bot[3] >= alphaCut;
          if (!hasTop && !hasBot) continue;
          const fg = hasTop ? rgbHex(top[0], top[1], top[2]) : rgbHex(bot[0], bot[1], bot[2]);
          const bg = hasBot ? rgbHex(bot[0], bot[1], bot[2]) : fg;
          cells.push({ col: c, row: r, fg, bg, ch: hasTop && hasBot ? "▀" : "" });
        } else {
          const tl = getPx(c * 2, r * 2);
          const tr = getPx(c * 2 + 1, r * 2);
          const bl = getPx(c * 2, r * 2 + 1);
          const br = getPx(c * 2 + 1, r * 2 + 1);
          const packed = pack2x2Cell(tl, tr, bl, br, alphaCut);
          if (!packed) continue;
          cells.push({ col: c, row: r, ...packed });
        }
      }
    }
    state.cells = cells;

    // Render crisp preview onto canvas
    const cw = Math.max(1, Math.min(320, Math.round(280 * Math.min(1, (state.cols * sw) / (state.rows * sh)))));
    const ch = Math.max(1, Math.min(320, Math.round(280 * Math.min(1, (state.rows * sh) / (state.cols * sw)))));
    canvas.width = pixW;
    canvas.height = pixH;
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    const outImg = ctx.createImageData(pixW, pixH);
    for (let i = 0; i < pixW * pixH; i++) {
      const a = px[i * 4 + 3];
      if (a < alphaCut) continue;
      outImg.data[i * 4] = px[i * 4];
      outImg.data[i * 4 + 1] = px[i * 4 + 1];
      outImg.data[i * 4 + 2] = px[i * 4 + 2];
      outImg.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(outImg, 0, 0);

    const widthM = (state.cols * sw) / 100;
    const heightM = (state.rows * sh) / 100;
    const dims = getDesignerDims();
    const maxM = Math.max(dims[0], dims[1]) * 8;
    const maxZM = dims[2] * 8;
    const fits = widthM <= maxM && (state.orientation === "floor" ? heightM <= maxM : heightM <= maxZM);

    statsEl.textContent = `${cells.length} signs | ${pixW}x${pixH} px | ${widthM.toFixed(1)}m x ${heightM.toFixed(1)}m`;
    if (cells.length > 2000) {
      warnEl.textContent = `High actor count (${cells.length}) — may lag in-game!`;
      warnEl.className = "bp-warn-pill bp-warn-high";
    } else if (!fits) {
      warnEl.textContent = `Larger than current ${dims.join("x")} Designer (${maxM}m) — switch to Custom or shrink grid`;
      warnEl.className = "bp-warn-pill bp-warn-med";
    } else if (cells.length > 600) {
      warnEl.textContent = `Medium complexity (${cells.length} signs)`;
      warnEl.className = "bp-warn-pill bp-warn-med";
    } else {
      warnEl.textContent = `Fits Designer cleanly (${cells.length} signs)`;
      warnEl.className = "bp-warn-pill bp-warn-ok";
    }
    if (stampBtn) stampBtn.disabled = cells.length === 0;
  }

  function stampMosaic() {
    if (!state.cells.length) return;
    const sign = getSelectedSign();
    const [sw, sh, sd] = sign.snap.signSizeCm;
    const centerX = 0;
    const centerY = 0;

    let yaw = 0, roll = 0;
    if (state.orientation === "north") yaw = -90;
    else if (state.orientation === "south") yaw = 90;
    else if (state.orientation === "east") yaw = 0;
    else if (state.orientation === "west") yaw = 180;
    else if (state.orientation === "floor") { yaw = 0; roll = 90; }
    else { yaw = state.customYaw; roll = state.customPitch; }

    const quat = yawDegToQuat(yaw, 0, roll);
    const totalW = state.cols * sw;
    const totalH = state.rows * sh;
    const basePos = state.orientation === "floor"
      ? [centerX, centerY, sd * 0.5 + 2]
      : [centerX, centerY, totalH * 0.5 + 50];

    const actors = [];
    for (const cell of state.cells) {
      const lx = (cell.col + 0.5) * sw - totalW * 0.5;
      const lz = totalH * 0.5 - (cell.row + 0.5) * sh;
      const wOff = transformPointByQuat([lx, 0, lz], quat);
      actors.push({
        classPath: decodeAssetToken(sign.classPath),
        recipePath: decodeAssetToken(sign.recipePath),
        buildable: sign,
        pos: [
          Math.round((basePos[0] + wOff[0]) * 10) / 10,
          Math.round((basePos[1] + wOff[1]) * 10) / 10,
          Math.max(0, Math.round((basePos[2] + wOff[2]) * 10) / 10),
        ],
        quat: [...quat],
        scale: [1, 1, 1],
        customization: { colorSlot: 0 },
        sign: {
          layoutPath: decodeAssetToken(layout1x1.classPath),
          texts: [{ elementName: "Name", text: cell.ch }],
          fgColor: cell.fg,
          bgColor: cell.bg,
          auxColor: cell.fg,
          emissive: state.emissive,
          glossiness: state.glossiness,
        },
        dirty: true,
      });
    }

    // Optional aligned backing wall behind mosaic
    if (state.addBackingWall && state.orientation !== "floor") {
      const wallBld =
        catalog.buildables.find((b) => b.className === "Build_Wall_Concrete_8x4_C") ||
        catalog.buildables.find((b) => b.className === "Build_Wall_8x4_01_C") ||
        catalog.buildables.find((b) => b.kind === "wall");
      if (wallBld) {
        const wallCols = Math.max(1, Math.ceil(totalW / 800));
        const wallRows = Math.max(1, Math.ceil(totalH / 400));
        const wallQuat = yawDegToQuat(yaw + 90, 0, 0);
        for (let wr = 0; wr < wallRows; wr++) {
          for (let wc = 0; wc < wallCols; wc++) {
            const lx = (wc + 0.5) * 800 - wallCols * 400;
            const lz = wr * 400 - totalH * 0.5;
            const ly = -(sd * 0.5 + 25);
            const wOff = transformPointByQuat([lx, ly, lz], quat);
            actors.push({
              classPath: decodeAssetToken(wallBld.classPath),
              recipePath: decodeAssetToken(wallBld.recipePath),
              buildable: wallBld,
              pos: [
                Math.round((basePos[0] + wOff[0]) * 10) / 10,
                Math.round((basePos[1] + wOff[1]) * 10) / 10,
                Math.max(0, Math.round((basePos[2] + wOff[2]) * 10) / 10),
              ],
              quat: [...wallQuat],
              scale: [1, 1, 1],
              customization: { colorSlot: 0 },
              dirty: true,
            });
          }
        }
      }
    }

    onStampToBlueprint(actors, `${state.imgName || "Pixel Art"} (${state.cells.length} signs)`);
    modalEl.classList.add("hidden");
  }

  // Clipboard paste handler while modal is visible
  window.addEventListener("paste", (e) => {
    if (modalEl.classList.contains("hidden")) return;
    const items = e.clipboardData?.items || [];
    for (const it of items) {
      if (it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) {
          loadImageFile(f);
          break;
        }
      }
    }
  });

  return {
    open() {
      modalEl.classList.remove("hidden");
      renderUI();
    },
  };
}
