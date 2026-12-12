// 3-Mode Image-to-Prototype Studio (public/bp_proto_studio.js)
// Mode 1: Instant Client-Side CV Analyzer (0 tokens, 0 keys)
// Mode 2: Copy Vision Prompt / Paste JSON from any free web AI chat
// Mode 3: Direct AI via Optional Free Gemini API Key or Local Ollama (Vulkan/CPU)

import {
  ARCH_SPEC_ENUMS,
  DEFAULT_ARCH_SPEC,
  normalizeArchSpec,
  extractJsonFromText,
  buildVisionPrompt,
  compileArchSpecToActors,
} from "./bp_arch_compiler.js?v=20261212_1109";

const AI_CFG_KEY = "bp_proto_ai_cfg_v1";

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
      .toUpperCase()
  );
}

function rgbToHsl(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function colorDistSq(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

export function analyzeReferenceImageCV(img, baseName = "Concept Prototype") {
  const size = 160;
  const cv = document.createElement("canvas");
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext("2d");
  ctx.drawImage(img, 0, 0, size, size);
  const px = ctx.getImageData(0, 0, size, size).data;

  const getRgb = (x, y) => {
    const i = (y * size + x) * 4;
    return [px[i], px[i + 1], px[i + 2], px[i + 3]];
  };

  // 1. Estimate border background color from outer ring
  const borderSamples = [];
  for (let i = 0; i < size; i += 2) {
    borderSamples.push(getRgb(i, 2), getRgb(i, 6), getRgb(2, i), getRgb(size - 3, i));
  }
  const bg = borderSamples.reduce((acc, c) => [acc[0] + c[0], acc[1] + c[1], acc[2] + c[2]], [0, 0, 0])
    .map((s) => s / borderSamples.length);

  // 2. Foreground segmentation + bounding box in center band
  const fgPts = [];
  const bottomPts = [];
  const glowPts = [];
  let minX = size, maxX = 0, minY = size, maxY = 0;

  for (let y = Math.round(size * 0.14); y < Math.round(size * 0.88); y += 2) {
    for (let x = Math.round(size * 0.08); x < Math.round(size * 0.92); x += 2) {
      const c = getRgb(x, y);
      if (c[3] < 40) continue;
      const dBg = colorDistSq(c, bg);
      const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
      const isFoliage = h >= 72 && h <= 165 && s > 0.2 && l < 0.65;
      if (dBg > 900 || (x > size * 0.25 && x < size * 0.75 && y > size * 0.3 && y < size * 0.72)) {
        if (!isFoliage) {
          fgPts.push(c);
          if (y > size * 0.65) bottomPts.push(c);
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          if ((l > 0.62 && s > 0.45) || l > 0.88) {
            glowPts.push({ x, y, c, h, s, l });
          }
        }
      }
    }
  }

  const samples = fgPts.length >= 60 ? fgPts : [];
  if (!samples.length) {
    for (let y = 32; y < 128; y += 3) {
      for (let x = 28; x < 132; x += 3) samples.push(getRgb(x, y));
    }
  }

  // 3. Deterministic k-means (k=6) across foreground architectural pixels
  const k = 6;
  const step = Math.max(1, Math.floor(samples.length / k));
  let centroids = Array.from({ length: k }, (_, i) => [...samples[Math.min(samples.length - 1, i * step)]]);
  const counts = new Array(k).fill(0);

  for (let iter = 0; iter < 6; iter++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0]);
    counts.fill(0);
    for (const p of samples) {
      let bi = 0, bd = Infinity;
      for (let ci = 0; ci < k; ci++) {
        const d = colorDistSq(p, centroids[ci]);
        if (d < bd) { bd = d; bi = ci; }
      }
      sums[bi][0] += p[0]; sums[bi][1] += p[1]; sums[bi][2] += p[2];
      counts[bi]++;
    }
    for (let ci = 0; ci < k; ci++) {
      if (counts[ci] > 0) {
        centroids[ci] = [sums[ci][0] / counts[ci], sums[ci][1] / counts[ci], sums[ci][2] / counts[ci]];
      }
    }
  }

  const clusters = centroids.map((rgb, i) => {
    const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    return { rgb, count: counts[i], h, s, l, hex: rgbToHex(rgb[0], rgb[1], rgb[2]) };
  }).filter((c) => c.count > 0);

  // Pick body primary (most abundant architectural wall tone), secondary (dark structural tone), accent (most chromatic)
  const neutralLike = clusters.filter((c) => c.s < 0.35 && c.l > 0.2 && c.l < 0.92).sort((a, b) => b.count - a.count);
  const darkLike = clusters.filter((c) => c.l < 0.38).sort((a, b) => b.count - a.count);
  const brightSat = clusters.filter((c) => c.s >= 0.35 && !(c.h >= 75 && c.h <= 165 && c.l < 0.55)).sort((a, b) => b.s * Math.sqrt(b.count) - a.s * Math.sqrt(a.count));

  const primaryHex = (neutralLike[0] || clusters.sort((a, b) => b.count - a.count)[0])?.hex || "#E7ECEF";
  const secondaryHex = darkLike[0]?.hex || "#2B3440";
  const accentHex = brightSat[0]?.hex || "#FA9549";

  // Bottom slab color
  let deckHex = "#363E4A";
  if (bottomPts.length >= 8) {
    const avg = bottomPts.reduce((acc, c) => [acc[0] + c[0], acc[1] + c[1], acc[2] + c[2]], [0, 0, 0]).map((v) => v / bottomPts.length);
    deckHex = rgbToHex(avg[0], avg[1], avg[2]);
  }

  // Glow strip detection (cyan/amber saturated highlights in lower third or warm console highlights in middle third)
  const lowerGlow = glowPts.filter((g) => g.y >= size * 0.56 && g.s > 0.45);
  const midWarmGlow = glowPts.filter((g) => g.y >= size * 0.34 && g.y <= size * 0.68 && g.h <= 65 && g.s > 0.35);
  let glowHex = "#38F2FF";
  if (lowerGlow.length > 8) {
    const avg = lowerGlow.reduce((a, g) => [a[0] + g.c[0], a[1] + g.c[1], a[2] + g.c[2]], [0, 0, 0]).map((v) => v / lowerGlow.length);
    glowHex = rgbToHex(avg[0], avg[1], avg[2]);
  } else if (midWarmGlow.length > 8) {
    glowHex = "#FFB347";
  }

  // 4. Sobel slope analysis in upper roof zone & facade column variance for windows/doors
  const grayAt = (x, y) => {
    const c = getRgb(clamp(x, 0, size - 1), clamp(y, 0, size - 1));
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  };
  let horizEdge = 0, diagEdge = 0, vertEdge = 0;
  for (let y = Math.max(4, minY); y < Math.min(size - 4, Math.round(minY + (maxY - minY) * 0.38)); y += 2) {
    for (let x = Math.max(4, minX); x < Math.min(size - 4, maxX); x += 2) {
      const gx = -grayAt(x - 1, y) + grayAt(x + 1, y);
      const gy = -grayAt(x, y - 1) + grayAt(x, y + 1);
      const mag = Math.hypot(gx, gy);
      if (mag < 25) continue;
      const ang = Math.abs(Math.atan2(gy, gx) * (180 / Math.PI));
      if (ang < 20 || ang > 160) vertEdge++;
      else if (ang > 70 && ang < 110) horizEdge++;
      else diagEdge++;
    }
  }

  const roof =
    diagEdge > horizEdge * 0.85
      ? (horizEdge > diagEdge * 0.55 ? "quarter_pipe_crown" : "sloped_2m_metal")
      : horizEdge > vertEdge * 0.7
        ? "stepped_overhang"
        : "flat_concrete";

  const fgW = Math.max(24, maxX - minX);
  const fgH = Math.max(24, maxY - minY);
  const aspect = fgW / fgH;
  const baysX = aspect >= 1.85 ? 4 : aspect >= 1.15 ? 3 : 2;
  const baysY = aspect >= 1.4 ? 2 : 2;
  const floors = aspect < 0.9 ? 2 : 1;

  // Scan horizontal middle slice for dark glass vs door openings across baysX columns
  const frontBays = [];
  for (let b = 0; b < baysX; b++) {
    const bx0 = Math.round(minX + (b / baysX) * fgW);
    const bx1 = Math.round(minX + ((b + 1) / baysX) * fgW);
    let darkOrWarmCount = 0;
    let totalCount = 0;
    let tallDarkCount = 0;
    for (let y = Math.round(minY + fgH * 0.32); y < Math.round(minY + fgH * 0.76); y += 2) {
      for (let x = bx0; x < bx1; x += 2) {
        const c = getRgb(x, y);
        const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
        totalCount++;
        if (l < 0.25 || (h <= 55 && s > 0.45 && l > 0.42)) {
          darkOrWarmCount++;
          if (y > minY + fgH * 0.58) tallDarkCount++;
        }
      }
    }
    const winRatio = darkOrWarmCount / Math.max(1, totalCount);
    if (tallDarkCount > totalCount * 0.08 && !frontBays.includes("door")) {
      frontBays.push("door");
    } else if (winRatio > 0.22) {
      frontBays.push("full_window");
    } else {
      frontBays.push("solid");
    }
  }
  if (!frontBays.includes("door")) {
    frontBays[Math.min(frontBays.length - 1, Math.floor(frontBays.length / 2))] = "door";
  }

  return normalizeArchSpec({
    name: baseName.replace(/\.[^.]+$/, "").slice(0, 48) || "CV Prototype",
    footprint: { baysX, baysY, floors, frontPatioHalf: true },
    styles: {
      deck: "coated",
      wall: "concrete",
      roof,
      corner: diagEdge > 25 ? "painted_beam_chamfer" : "small_metal_pillar",
      window: "full_frame",
      door: "side_steel",
      trimBeam: "painted",
      cladding: brightSat.length > 0 ? "accent_bands" : "none",
    },
    palette: {
      primary: primaryHex,
      secondary: secondaryHex,
      accent: accentHex,
      deck: deckHex,
      glow: glowHex,
      glowEmissive: lowerGlow.length > 8 ? 2.5 : 1.5,
    },
    facades: {
      front: frontBays,
      back: Array(baysX).fill("solid"),
      left: ["full_window", "solid"],
      right: Array(baysY).fill("full_window"),
    },
    details: {
      baseGlowStrip: lowerGlow.length > 8,
      entryCanopy: true,
      entryStairs: "catwalk_stairs",
      railings: "modern",
      conduits: true,
      lighting: "all",
      roofGreebles: true,
      interiorConsole: midWarmGlow.length > 8,
      roofSignLabel: "",
    },
  });
}

function scaleImageToBase64(img, maxDim = 768) {
  const nw = img.naturalWidth || img.width || 512;
  const nh = img.naturalHeight || img.height || 512;
  const sc = Math.min(1, maxDim / Math.max(nw, nh));
  const w = Math.max(64, Math.round(nw * sc));
  const h = Math.max(64, Math.round(nh * sc));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  cv.getContext("2d").drawImage(img, 0, 0, w, h);
  const url = cv.toDataURL("image/jpeg", 0.85);
  return { dataUrl: url, base64: url.split(",")[1], mimeType: "image/jpeg" };
}

async function callGeminiVision({ apiKey, model, prompt, imagesBase64 }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const parts = [{ text: prompt }];
  for (const b64 of imagesBase64) {
    parts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
  }
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { temperature: 0.25, responseMimeType: "application/json" },
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 180)}`);
  }
  const data = await resp.json();
  const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  return extractJsonFromText(txt);
}

async function callOllamaVision({ endpoint, model, prompt, imagesBase64 }) {
  const url = `${endpoint.replace(/\/+$/, "")}/api/generate`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt,
      images: imagesBase64,
      stream: false,
      format: "json",
      options: { temperature: 0.2 },
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Ollama HTTP ${resp.status}: ${errText.slice(0, 180)}`);
  }
  const data = await resp.json();
  return extractJsonFromText(data?.response || "");
}

export function mountProtoStudioModal({
  modalEl,
  bodyEl,
  catalog,
  getViewportSnapshot,
  onStampPrototype,
  onPinReferenceFile,
  onNotify,
}) {
  const notify = (m) => onNotify?.(m);

  let savedAi = { provider: "gemini", geminiKey: "", geminiModel: "gemini-2.5-flash-lite", ollamaUrl: "http://localhost:11434", ollamaModel: "qwen2.5vl:7b" };
  try {
    const raw = localStorage.getItem(AI_CFG_KEY);
    if (raw) savedAi = { ...savedAi, ...JSON.parse(raw) };
  } catch { }

  const state = {
    mode: "cv", // cv | chat | ai
    img: null,
    imgFile: null,
    imgName: "",
    imgDataUrl: "",
    spec: normalizeArchSpec(DEFAULT_ARCH_SPEC),
    replaceCanvas: true,
    pinToRef: true,
    aiCfg: savedAi,
    aiBusy: false,
    lastStatus: "Load a concept image or tweak any style below — compiles with 0 tokens across the full buildable catalog.",
  };

  function persistAiCfg() {
    try {
      localStorage.setItem(AI_CFG_KEY, JSON.stringify(state.aiCfg));
    } catch { }
  }

  function loadImageFile(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      state.img = img;
      state.imgFile = file;
      state.imgName = file.name || "Reference.jpg";
      state.imgDataUrl = scaleImageToBase64(img, 512).dataUrl;
      URL.revokeObjectURL(url);
      // Immediately run 0-token CV analyzer so user sees instant palette + layout!
      state.spec = analyzeReferenceImageCV(img, state.imgName);
      state.lastStatus = `Instant CV analyzed ${state.imgName}: ${state.spec.footprint.baysX}x${state.spec.footprint.baysY} bays, ${state.spec.styles.roof}, ${state.spec.styles.corner}.`;
      renderUI();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      notify("Could not decode image file");
    };
    img.src = url;
  }

  function refreshCompileSummary() {
    const sumEl = bodyEl.querySelector("#pr-summary");
    if (!sumEl) return;
    const res = compileArchSpecToActors(state.spec, catalog);
    sumEl.innerHTML = `
      <div><strong>${res.summary.actorCount}</strong> buildables across <strong>${res.summary.uniqueTypes}</strong> catalog classes · Designer <strong>${res.dims.join("×")}</strong></div>
      <div style="font-size:10.5px; color:var(--muted); margin-top:2px;">Includes: ${esc(res.summary.usedClassList.slice(0, 6).map((c) => c.replace(/^Build_|_C$/g, "")).join(", "))}${res.summary.usedClassList.length > 6 ? `, +${res.summary.usedClassList.length - 6} more` : ""}</div>
    `;
  }

  function selOpt(list, cur) {
    return list.map((v) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(v.replaceAll("_", " "))}</option>`).join("");
  }

  function renderUI() {
    const s = state.spec;
    const pal = s.palette;
    const compiled = compileArchSpecToActors(s, catalog);

    bodyEl.innerHTML = `
      <div class="bp-proto-grid">
        <div class="bp-pa-preview-box">
          <div style="display:flex; gap:6px; width:100%;">
            <button type="button" id="pr-pick-btn" class="bp-tool-btn" style="flex:1;">📂 Load Concept Image</button>
            <input id="pr-file-input" type="file" accept="image/*" class="hidden" />
          </div>
          <div id="pr-dropzone" style="width:100%; border:1px dashed #3b4b68; border-radius:6px; padding:7px; text-align:center; font-size:11px; color:var(--muted);">
            Drop image here or press <strong>Ctrl+V</strong> to paste
          </div>
          ${state.imgDataUrl ? `
            <img src="${state.imgDataUrl}" alt="Reference" style="max-width:100%; max-height:210px; border-radius:6px; border:1px solid #2b3548;" />
          ` : `
            <div style="width:100%; height:140px; display:flex; align-items:center; justify-content:center; border:1px solid #1e2739; border-radius:6px; color:var(--muted); font-size:12px;">
              No image loaded yet
            </div>
          `}
          <div class="bp-proto-palette-row">
            ${["primary", "secondary", "accent", "deck", "glow"].map((k) => `
              <label class="bp-proto-swatch" title="${k}">
                <input type="color" id="pr-pal-${k}" value="${pal[k]}" />
                <span>${k.slice(0, 4)}</span>
              </label>
            `).join("")}
          </div>
          <div id="pr-summary" class="bp-proto-summary"></div>
          <div class="bp-warn-pill bp-warn-ok" style="width:100%; text-align:center;">${esc(state.lastStatus)}</div>
        </div>

        <div style="display:flex; flex-direction:column; gap:10px; min-width:0;">
          <div class="bp-proto-tabs">
            <button type="button" class="bp-proto-tab ${state.mode === "cv" ? "active" : ""}" data-pmode="cv">⚡ Instant CV (0 Tokens)</button>
            <button type="button" class="bp-proto-tab ${state.mode === "chat" ? "active" : ""}" data-pmode="chat">📋 Free Chat JSON (0 Keys)</button>
            <button type="button" class="bp-proto-tab ${state.mode === "ai" ? "active" : ""}" data-pmode="ai">🤖 Direct AI (Key / Ollama)</button>
          </div>

          ${state.mode === "chat" ? `
            <div class="bp-sec-card">
              <div class="bp-sec-title">Zero-Cost Web Chat Bridge</div>
              <div style="font-size:11.5px; color:var(--muted);">
                1. Click <strong>Copy Prompt</strong> and paste it + your image into any free AI chat tab.<br/>
                2. Paste the returned JSON below and click <strong>Apply JSON Spec</strong>.
              </div>
              <div style="display:flex; gap:6px;">
                <button type="button" id="pr-copy-prompt" class="bp-tool-btn bp-accent-btn">📋 Copy Vision Prompt</button>
                <button type="button" id="pr-parse-json" class="bp-tool-btn bp-export-btn">✓ Apply JSON Spec</button>
              </div>
              <textarea id="pr-json-input" class="bp-proto-json-area" rows="8" placeholder="Paste JSON from free web AI chat here...">${esc(JSON.stringify(s, null, 2))}</textarea>
            </div>
          ` : ""}

          ${state.mode === "ai" ? `
            <div class="bp-sec-card">
              <div class="bp-sec-title">Free Vision API / Local GPU Endpoint</div>
              <div class="bp-grid-2">
                <div class="bp-num-field">
                  <label>Provider</label>
                  <select id="pr-ai-prov">
                    <option value="gemini" ${state.aiCfg.provider === "gemini" ? "selected" : ""}>Gemini Free Tier (API Key)</option>
                    <option value="ollama" ${state.aiCfg.provider === "ollama" ? "selected" : ""}>Local Ollama (GPU Vulkan, $0)</option>
                  </select>
                </div>
                ${state.aiCfg.provider === "gemini" ? `
                  <div class="bp-num-field">
                    <label>Model</label>
                    <select id="pr-ai-gmodel">
                      <option value="gemini-2.5-flash-lite" ${state.aiCfg.geminiModel === "gemini-2.5-flash-lite" ? "selected" : ""}>gemini-2.5-flash-lite (Fast/Free)</option>
                      <option value="gemini-2.5-flash" ${state.aiCfg.geminiModel === "gemini-2.5-flash" ? "selected" : ""}>gemini-2.5-flash (Higher Quality)</option>
                    </select>
                  </div>
                ` : `
                  <div class="bp-num-field">
                    <label>Ollama Vision Model</label>
                    <input id="pr-ai-omodel" type="text" value="${esc(state.aiCfg.ollamaModel)}" placeholder="qwen2.5vl:7b" />
                  </div>
                `}
              </div>
              ${state.aiCfg.provider === "gemini" ? `
                <div style="display:flex; gap:6px; align-items:flex-end;">
                  <div class="bp-num-field" style="flex:1;">
                    <label>Free Gemini API Key (stored only in browser)</label>
                    <input id="pr-ai-gkey" type="password" value="${esc(state.aiCfg.geminiKey)}" placeholder="AIza..." />
                  </div>
                  <button type="button" id="pr-ai-clearkey" class="bp-mini-btn">Clear</button>
                </div>
              ` : `
                <div class="bp-num-field">
                  <label>Ollama URL (start with OLLAMA_ORIGINS=* for browser access)</label>
                  <input id="pr-ai-ourl" type="text" value="${esc(state.aiCfg.ollamaUrl)}" />
                </div>
              `}
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" id="pr-ai-run" class="bp-tool-btn bp-accent-btn" ${!state.img || state.aiBusy ? "disabled" : ""}>
                  ${state.aiBusy ? "⏳ Analyzing..." : "✨ Analyze Image with AI"}
                </button>
                <button type="button" id="pr-ai-refine" class="bp-tool-btn" ${!state.img || state.aiBusy ? "disabled" : ""}>
                  🔄 Pass 2: Compare &amp; Refine 3D Render
                </button>
              </div>
            </div>
          ` : ""}

          <div class="bp-sec-card">
            <div class="bp-sec-title">
              <span>Architecture &amp; Full-Catalog Styles</span>
              ${state.img ? `<button type="button" id="pr-reanalyze-cv" class="bp-mini-btn">⚡ Re-Run CV</button>` : ""}
            </div>
            <div class="bp-grid-3">
              <div class="bp-num-field"><label>Name</label><input id="pr-name" type="text" value="${esc(s.name)}" /></div>
              <div class="bp-num-field"><label>Front Bays (${s.footprint.baysX * 8}m)</label><input id="pr-bx" type="number" min="1" max="6" value="${s.footprint.baysX}" /></div>
              <div class="bp-num-field"><label>Depth Bays (${s.footprint.baysY * 8}m)</label><input id="pr-by" type="number" min="1" max="6" value="${s.footprint.baysY}" /></div>
            </div>
            <div class="bp-grid-3">
              <div class="bp-num-field"><label>Floors</label><input id="pr-fl" type="number" min="1" max="5" value="${s.footprint.floors}" /></div>
              <div class="bp-num-field"><label>Deck Slab</label><select id="pr-st-deck">${selOpt(ARCH_SPEC_ENUMS.deckStyle, s.styles.deck)}</select></div>
              <div class="bp-num-field"><label>Wall Material</label><select id="pr-st-wall">${selOpt(ARCH_SPEC_ENUMS.wallStyle, s.styles.wall)}</select></div>
              <div class="bp-num-field"><label>Roof / Crown</label><select id="pr-st-roof">${selOpt(ARCH_SPEC_ENUMS.roofStyle, s.styles.roof)}</select></div>
              <div class="bp-num-field"><label>Corners</label><select id="pr-st-corner">${selOpt(ARCH_SPEC_ENUMS.cornerStyle, s.styles.corner)}</select></div>
              <div class="bp-num-field"><label>Windows</label><select id="pr-st-win">${selOpt(ARCH_SPEC_ENUMS.windowStyle, s.styles.window)}</select></div>
              <div class="bp-num-field"><label>Door / Gate</label><select id="pr-st-door">${selOpt(ARCH_SPEC_ENUMS.doorStyle, s.styles.door)}</select></div>
              <div class="bp-num-field"><label>Trim Beams</label><select id="pr-st-beam">${selOpt(ARCH_SPEC_ENUMS.trimBeam, s.styles.trimBeam)}</select></div>
              <div class="bp-num-field"><label>Cladding</label><select id="pr-st-clad">${selOpt(ARCH_SPEC_ENUMS.claddingStyle, s.styles.cladding)}</select></div>
              <div class="bp-num-field"><label>Entry Stairs</label><select id="pr-det-stairs">${selOpt(ARCH_SPEC_ENUMS.entryStairs, s.details.entryStairs)}</select></div>
              <div class="bp-num-field"><label>Railings</label><select id="pr-det-rails">${selOpt(ARCH_SPEC_ENUMS.railings, s.details.railings)}</select></div>
              <div class="bp-num-field"><label>Lighting</label><select id="pr-det-lights">${selOpt(ARCH_SPEC_ENUMS.lighting, s.details.lighting)}</select></div>
            </div>
            <div class="bp-num-field">
              <label>Front Facade Bays (comma-sep: solid, full_window, hex_window, door, gate, tilted, conveyor_2)</label>
              <input id="pr-fac-front" type="text" value="${esc(s.facades.front.join(", "))}" />
            </div>
            <div class="bp-ref-checks">
              <label><input id="pr-chk-patio" type="checkbox" ${s.footprint.frontPatioHalf ? "checked" : ""} /> Front Patio</label>
              <label><input id="pr-chk-glow" type="checkbox" ${s.details.baseGlowStrip ? "checked" : ""} /> Base Glow Strip</label>
              <label><input id="pr-chk-canopy" type="checkbox" ${s.details.entryCanopy ? "checked" : ""} /> Door Canopy</label>
              <label><input id="pr-chk-cond" type="checkbox" ${s.details.conduits ? "checked" : ""} /> Pipe Conduits &amp; Power</label>
              <label><input id="pr-chk-greeb" type="checkbox" ${s.details.roofGreebles ? "checked" : ""} /> Roof Greebles</label>
              <label><input id="pr-chk-console" type="checkbox" ${s.details.interiorConsole ? "checked" : ""} /> Warm Interior Glow</label>
            </div>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div class="bp-ref-checks">
              <label><input id="pr-opt-replace" type="checkbox" ${state.replaceCanvas ? "checked" : ""} /> Replace current canvas</label>
              <label><input id="pr-opt-pin" type="checkbox" ${state.pinToRef ? "checked" : ""} /> Pin image in Ref Images</label>
            </div>
            <button type="button" id="pr-build-btn" class="bp-tool-btn bp-export-btn">
              ✨ Build Prototype on Canvas (${compiled.summary.actorCount} pcs)
            </button>
          </div>
        </div>
      </div>
    `;

    refreshCompileSummary();

    const fileInput = bodyEl.querySelector("#pr-file-input");
    bodyEl.querySelector("#pr-pick-btn")?.addEventListener("click", () => fileInput.click());
    fileInput?.addEventListener("change", (e) => {
      if (e.target.files?.[0]) loadImageFile(e.target.files[0]);
      fileInput.value = "";
    });
    const dz = bodyEl.querySelector("#pr-dropzone");
    dz?.addEventListener("dragover", (e) => { e.preventDefault(); dz.style.borderColor = "#38bdf8"; });
    dz?.addEventListener("dragleave", () => { dz.style.borderColor = "#3b4b68"; });
    dz?.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.style.borderColor = "#3b4b68";
      if (e.dataTransfer.files?.[0]) loadImageFile(e.dataTransfer.files[0]);
    });

    bodyEl.querySelectorAll(".bp-proto-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mode = btn.dataset.pmode;
        renderUI();
      });
    });

    for (const k of ["primary", "secondary", "accent", "deck", "glow"]) {
      bodyEl.querySelector(`#pr-pal-${k}`)?.addEventListener("input", (e) => {
        state.spec.palette[k] = e.target.value.toUpperCase();
        refreshCompileSummary();
      });
    }

    bodyEl.querySelector("#pr-reanalyze-cv")?.addEventListener("click", () => {
      if (!state.img) return;
      state.spec = analyzeReferenceImageCV(state.img, state.imgName);
      state.lastStatus = "Re-analyzed image with 0-token CV.";
      renderUI();
    });

    // Wire style/spec controls cleanly
    const syncFromControls = () => {
      const next = {
        ...state.spec,
        name: bodyEl.querySelector("#pr-name").value,
        footprint: {
          baysX: parseInt(bodyEl.querySelector("#pr-bx").value, 10) || 3,
          baysY: parseInt(bodyEl.querySelector("#pr-by").value, 10) || 2,
          floors: parseInt(bodyEl.querySelector("#pr-fl").value, 10) || 1,
          frontPatioHalf: bodyEl.querySelector("#pr-chk-patio").checked,
        },
        styles: {
          deck: bodyEl.querySelector("#pr-st-deck").value,
          wall: bodyEl.querySelector("#pr-st-wall").value,
          roof: bodyEl.querySelector("#pr-st-roof").value,
          corner: bodyEl.querySelector("#pr-st-corner").value,
          window: bodyEl.querySelector("#pr-st-win").value,
          door: bodyEl.querySelector("#pr-st-door").value,
          trimBeam: bodyEl.querySelector("#pr-st-beam").value,
          cladding: bodyEl.querySelector("#pr-st-clad").value,
        },
        facades: {
          ...state.spec.facades,
          front: bodyEl.querySelector("#pr-fac-front").value.split(",").map((x) => x.trim()).filter(Boolean),
        },
        details: {
          ...state.spec.details,
          baseGlowStrip: bodyEl.querySelector("#pr-chk-glow").checked,
          entryCanopy: bodyEl.querySelector("#pr-chk-canopy").checked,
          entryStairs: bodyEl.querySelector("#pr-det-stairs").value,
          railings: bodyEl.querySelector("#pr-det-rails").value,
          conduits: bodyEl.querySelector("#pr-chk-cond").checked,
          lighting: bodyEl.querySelector("#pr-det-lights").value,
          roofGreebles: bodyEl.querySelector("#pr-chk-greeb").checked,
          interiorConsole: bodyEl.querySelector("#pr-chk-console").checked,
        },
      };
      state.spec = normalizeArchSpec(next);
      refreshCompileSummary();
      const buildBtn = bodyEl.querySelector("#pr-build-btn");
      if (buildBtn) {
        const cnt = compileArchSpecToActors(state.spec, catalog).summary.actorCount;
        buildBtn.textContent = `✨ Build Prototype on Canvas (${cnt} pcs)`;
      }
    };

    for (const id of [
      "#pr-name", "#pr-bx", "#pr-by", "#pr-fl",
      "#pr-st-deck", "#pr-st-wall", "#pr-st-roof", "#pr-st-corner",
      "#pr-st-win", "#pr-st-door", "#pr-st-beam", "#pr-st-clad",
      "#pr-det-stairs", "#pr-det-rails", "#pr-det-lights", "#pr-fac-front",
      "#pr-chk-patio", "#pr-chk-glow", "#pr-chk-canopy", "#pr-chk-cond", "#pr-chk-greeb", "#pr-chk-console",
    ]) {
      bodyEl.querySelector(id)?.addEventListener("change", syncFromControls);
    }

    bodyEl.querySelector("#pr-opt-replace")?.addEventListener("change", (e) => { state.replaceCanvas = e.target.checked; });
    bodyEl.querySelector("#pr-opt-pin")?.addEventListener("change", (e) => { state.pinToRef = e.target.checked; });

    // Free chat bridge handlers
    bodyEl.querySelector("#pr-copy-prompt")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(buildVisionPrompt({}));
        state.lastStatus = "Copied Vision Prompt! Attach image + prompt in any free AI chat, then paste JSON back.";
        notify("Copied Vision Prompt to clipboard");
        renderUI();
      } catch (err) {
        notify(`Clipboard copy failed: ${err.message}`);
      }
    });
    bodyEl.querySelector("#pr-parse-json")?.addEventListener("click", () => {
      try {
        const parsed = extractJsonFromText(bodyEl.querySelector("#pr-json-input").value);
        state.spec = normalizeArchSpec(parsed);
        state.lastStatus = `Parsed JSON spec: ${state.spec.name} (${state.spec.styles.roof}).`;
        renderUI();
      } catch (err) {
        notify(`Invalid JSON: ${err.message}`);
      }
    });

    // Direct AI handlers
    bodyEl.querySelector("#pr-ai-prov")?.addEventListener("change", (e) => {
      state.aiCfg.provider = e.target.value; persistAiCfg(); renderUI();
    });
    bodyEl.querySelector("#pr-ai-gmodel")?.addEventListener("change", (e) => {
      state.aiCfg.geminiModel = e.target.value; persistAiCfg();
    });
    bodyEl.querySelector("#pr-ai-gkey")?.addEventListener("input", (e) => {
      state.aiCfg.geminiKey = e.target.value.trim(); persistAiCfg();
    });
    bodyEl.querySelector("#pr-ai-clearkey")?.addEventListener("click", () => {
      state.aiCfg.geminiKey = ""; persistAiCfg(); renderUI();
    });
    bodyEl.querySelector("#pr-ai-ourl")?.addEventListener("input", (e) => {
      state.aiCfg.ollamaUrl = e.target.value.trim(); persistAiCfg();
    });
    bodyEl.querySelector("#pr-ai-omodel")?.addEventListener("input", (e) => {
      state.aiCfg.ollamaModel = e.target.value.trim(); persistAiCfg();
    });

    const runVisionCall = async (isRefine) => {
      if (!state.img) return;
      state.aiBusy = true;
      state.lastStatus = isRefine ? "Comparing 3D render vs reference image..." : "Calling Vision AI...";
      renderUI();
      try {
        const imgs = [scaleImageToBase64(state.img, 768).base64];
        if (isRefine && getViewportSnapshot) {
          const snapUrl = getViewportSnapshot();
          if (snapUrl && snapUrl.includes(",")) imgs.push(snapUrl.split(",")[1]);
        }
        const prompt = buildVisionPrompt({ currentSpec: state.spec, isRefine });
        const rawJson = state.aiCfg.provider === "ollama"
          ? await callOllamaVision({ endpoint: state.aiCfg.ollamaUrl, model: state.aiCfg.ollamaModel, prompt, imagesBase64: imgs })
          : await callGeminiVision({ apiKey: state.aiCfg.geminiKey, model: state.aiCfg.geminiModel, prompt, imagesBase64: imgs });

        state.spec = normalizeArchSpec(rawJson);
        state.lastStatus = `AI generated spec "${state.spec.name}" cleanly.`;
        notify(state.lastStatus);
      } catch (err) {
        state.lastStatus = `AI call failed: ${err.message}`;
        notify(state.lastStatus);
      } finally {
        state.aiBusy = false;
        renderUI();
      }
    };

    bodyEl.querySelector("#pr-ai-run")?.addEventListener("click", () => runVisionCall(false));
    bodyEl.querySelector("#pr-ai-refine")?.addEventListener("click", () => runVisionCall(true));

    bodyEl.querySelector("#pr-build-btn")?.addEventListener("click", () => {
      syncFromControls();
      const result = compileArchSpecToActors(state.spec, catalog);
      if (state.pinToRef && state.imgFile && onPinReferenceFile) {
        onPinReferenceFile(state.imgFile);
      }
      onStampPrototype?.({
        actors: result.actors,
        dims: result.dims,
        name: state.spec.name,
        replace: state.replaceCanvas,
        summary: result.summary,
      });
      modalEl.classList.add("hidden");
    });
  }

  window.addEventListener("paste", (e) => {
    if (modalEl.classList.contains("hidden")) return;
    const items = e.clipboardData?.items || [];
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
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
