// Image & Prompt-to-Blueprint AI Studio (public/bp_proto_studio.js)
// Mode 1: Direct AI via Gemini API Key (any user-chosen model) or Local Ollama
// Mode 2: Copy Full-Catalog Vision Prompt / Paste JSON from any AI chat

import {
  extractJsonFromText,
  isFreeformBlueprintPlan,
  normalizeArchSpec,
  normalizeFreeformPlan,
  buildFreeformArchitectPrompt,
  compileArchSpecToActors,
} from "./bp_arch_compiler.js?v=20261215_1010";
import { bytesToBase64, base64ToUint8Array } from "./bp_gdrive.js?v=20261215_1010";

export const AI_CFG_KEY = "bp_proto_ai_cfg_v1";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

function normalizeGeminiModel(model) {
  const clean = String(model || "").trim();
  return clean || DEFAULT_GEMINI_MODEL;
}

const DEFAULT_GEMINI_MODELS = [
  { id: "gemini-4-hydrogen", label: "gemini-4-hydrogen (Gemini 4 — Set Thinking Low for Speed)" },
  { id: "gemini-4-neon", label: "gemini-4-neon (Gemini 4 — High Spatial Accuracy)" },
  { id: "gemini-3.8-flash", label: "gemini-3.8-flash (Fast Balanced Vision)" },
  { id: "gemini-2.5-flash", label: "gemini-2.5-flash (Balanced Vision)" },
  { id: "gemini-2.5-pro", label: "gemini-2.5-pro (Pro Spatial Accuracy)" },
  { id: "gemini-flash-latest", label: "gemini-flash-latest (Auto Latest Flash)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Lightweight)" },
];

const VALID_THINKING_LEVELS = ["LOW", "MEDIUM", "HIGH", "DEFAULT"];

function normalizeThinkingLevel(lvl) {
  const up = String(lvl || "LOW").trim().toUpperCase();
  return VALID_THINKING_LEVELS.includes(up) ? up : "LOW";
}

export function buildGeminiGenerationConfig(model, thinkingLevel = "LOW") {
  const chosen = normalizeGeminiModel(model);
  const level = normalizeThinkingLevel(thinkingLevel);
  const cfg = {
    maxOutputTokens: 16384,
    responseMimeType: "application/json",
  };

  if (/^gemini-4/i.test(chosen)) {
    // Gemini 4 models ignore/reject custom sampling params like temperature
    if (level !== "DEFAULT") {
      cfg.thinkingConfig = { thinkingLevel: level };
    }
  } else if (/^gemini-3/i.test(chosen)) {
    cfg.temperature = 0.25;
    if (level !== "DEFAULT") {
      cfg.thinkingConfig = { thinkingLevel: level };
    }
  } else if (/^gemini-2\.5/i.test(chosen)) {
    cfg.temperature = 0.25;
    if (level !== "DEFAULT") {
      const budgetMap = { LOW: 1024, MEDIUM: 4096, HIGH: 12288 };
      cfg.thinkingConfig = { thinkingBudget: budgetMap[level] ?? 1024 };
    }
  } else {
    cfg.temperature = 0.25;
  }

  return cfg;
}

function toBase64UrlUtf8(str) {
  const bytes = new TextEncoder().encode(String(str));
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64UrlUtf8(b64url) {
  const pad = b64url.length % 4 === 0 ? "" : "=".repeat(4 - (b64url.length % 4));
  const b64 = String(b64url).replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bytes = base64ToUint8Array(b64);
  return new TextDecoder().decode(bytes);
}

export function encodeGeminiSetupHash({ apiKey, model = "" } = {}) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) return "";
  const cleanModel = String(model || "").trim();
  const payload = JSON.stringify({ k: cleanKey, m: cleanModel });
  return `#aisync=${toBase64UrlUtf8(payload)}`;
}

export function parseGeminiSetupHash(hashStr) {
  const raw = String(hashStr || "");
  const idx = raw.indexOf("aisync=");
  if (idx < 0) return null;
  let token = raw.slice(idx + 7);
  const ampIdx = token.indexOf("&");
  if (ampIdx >= 0) token = token.slice(0, ampIdx);
  token = token.trim();
  if (!token) return null;
  try {
    const json = JSON.parse(fromBase64UrlUtf8(token));
    const apiKey = typeof json?.k === "string" ? json.k.trim() : "";
    if (!apiKey) return null;
    const model = typeof json?.m === "string" ? json.m.trim() : "";
    return { apiKey, model };
  } catch {
    return null;
  }
}

export function saveGeminiSetupConfig({ apiKey, model = "" } = {}) {
  const cleanKey = String(apiKey || "").trim();
  const cleanModel = String(model || "").trim();
  let cur = {
    provider: "gemini",
    geminiKey: "",
    geminiModel: DEFAULT_GEMINI_MODEL,
    geminiThinking: "LOW",
    geminiModels: [],
    geminiVerified: false,
    ollamaUrl: "http://localhost:11434",
    ollamaModel: "qwen2.5vl:7b",
  };
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(AI_CFG_KEY);
      if (raw) cur = { ...cur, ...JSON.parse(raw) };
    }
  } catch { }
  cur.geminiModel = normalizeGeminiModel(cur.geminiModel);
  const next = {
    ...cur,
    provider: "gemini",
    geminiKey: cleanKey,
    ...(cleanModel ? { geminiModel: normalizeGeminiModel(cleanModel) } : {}),
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(AI_CFG_KEY, JSON.stringify(next));
    }
  } catch { }
  return next;
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function scaleImageToBase64(img, maxDim = 1024, quality = 0.9) {
  const nw = img.naturalWidth || img.width || 512;
  const nh = img.naturalHeight || img.height || 512;
  const sc = Math.min(1, maxDim / Math.max(nw, nh));
  const w = Math.max(64, Math.round(nw * sc));
  const h = Math.max(64, Math.round(nh * sc));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  cv.getContext("2d").drawImage(img, 0, 0, w, h);
  const url = cv.toDataURL("image/jpeg", quality);
  return { dataUrl: url, base64: url.split(",")[1], mimeType: "image/jpeg" };
}

function formatGeminiHttpError(status, rawText, model = "") {
  let msg = "";
  try {
    const parsed = JSON.parse(rawText);
    msg = parsed?.error?.message || "";
  } catch { }
  if (!msg) msg = String(rawText || "").replace(/\s+/g, " ").trim().slice(0, 180);
  if (status === 400 || status === 403) {
    return `Gemini HTTP ${status}: ${msg || "Invalid or restricted API key."} Check your Google AI Studio key.`;
  }
  if (status === 404) {
    return `Gemini HTTP 404 for model "${model}": ${msg || "Model not found."} Pick another model or click "Test & Load Models".`;
  }
  if (status === 429) {
    return `Gemini HTTP 429 (${model || "model"}): Rate limit reached. Wait a moment or pick a different model.`;
  }
  return `Gemini HTTP ${status}: ${msg || "Request failed"}`;
}

function modelRankTuple(id) {
  const lower = id.toLowerCase();
  // Rank full Flash & Gemini 4 (hydrogen/neon/argon) in tier 0, Pro/Carbon in tier 1, Flash-Lite in tier 2
  const isFullFlash = lower.includes("flash") && !lower.includes("flash-lite");
  const isGem4Fast = lower.includes("hydrogen") || lower.includes("neon") || lower.includes("argon");
  const isProOrCarbon = lower.includes("pro") || lower.includes("carbon");
  const familyTier = (isFullFlash || isGem4Fast)
    ? 0
    : isProOrCarbon
      ? 1
      : lower.includes("flash-lite")
        ? 2
        : 3;
  const isExp = lower.includes("exp") || lower.includes("preview") ? 1 : 0;
  const verMatch = /gemini-(\d+(?:\.\d+)?)/i.exec(lower);
  const ver = verMatch ? parseFloat(verMatch[1]) : 0;
  return [familyTier, isExp, -ver, lower];
}

async function fetchGeminiModels(apiKey) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) throw new Error("Paste your Gemini API key first.");
  const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100", {
    method: "GET",
    headers: { "x-goog-api-key": cleanKey },
  });
  if (!resp.ok) {
    const errText = await resp.text();
    const err = new Error(formatGeminiHttpError(resp.status, errText));
    err.httpStatus = resp.status;
    throw err;
  }
  const data = await resp.json();
  const list = [];
  for (const m of data?.models || []) {
    const name = String(m?.name || "");
    if (!name.startsWith("models/gemini-")) continue;
    const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
    if (!methods.includes("generateContent")) continue;
    const id = name.replace(/^models\//, "");
    if (/embed|tts|imagen|veo|aqa|audio|live|computer-use|robotics|gemma/i.test(id)) continue;
    const display = String(m?.displayName || "").trim();
    list.push({
      id,
      label: display && display.toLowerCase() !== id.toLowerCase() ? `${id} — ${display}` : id,
    });
  }
  list.sort((a, b) => {
    const ta = modelRankTuple(a.id);
    const tb = modelRankTuple(b.id);
    for (let i = 0; i < ta.length; i++) {
      if (ta[i] < tb[i]) return -1;
      if (ta[i] > tb[i]) return 1;
    }
    return 0;
  });
  return list;
}

async function callGeminiVision({ apiKey, model, prompt, imagesBase64 = [], thinkingLevel = "LOW", signal = null }) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) throw new Error("Paste your Gemini API key first.");
  const chosenModel = normalizeGeminiModel(model);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent`;
  const parts = [{ text: prompt }];
  for (const b64 of imagesBase64 || []) {
    if (b64) parts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
  }

  const sendRequest = (generationConfig) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": cleanKey,
      },
      signal,
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig,
      }),
    });

  let resp = await sendRequest(buildGeminiGenerationConfig(chosenModel, thinkingLevel));
  if (!resp.ok && resp.status === 400) {
    const errText = await resp.text();
    if (/thinkingConfig|thinkingLevel|thinkingBudget|temperature/i.test(errText)) {
      resp = await sendRequest({
        maxOutputTokens: 16384,
        responseMimeType: "application/json",
      });
    } else {
      const err = new Error(formatGeminiHttpError(resp.status, errText, chosenModel));
      err.httpStatus = resp.status;
      throw err;
    }
  }
  if (!resp.ok) {
    const errText = await resp.text();
    const err = new Error(formatGeminiHttpError(resp.status, errText, chosenModel));
    err.httpStatus = resp.status;
    throw err;
  }
  const data = await resp.json();
  const cand = data?.candidates?.[0];
  const partsOut = cand?.content?.parts || [];
  const nonThought = partsOut
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n")
    .trim();
  const fallbackTxt = partsOut
    .filter((p) => typeof p.text === "string")
    .map((p) => p.text)
    .join("\n")
    .trim();
  const txt = nonThought || fallbackTxt;
  if (!txt) {
    const reason = data?.promptFeedback?.blockReason || cand?.finishReason || "Empty response";
    throw new Error(`Gemini (${chosenModel}) returned no JSON (${reason})`);
  }
  return extractJsonFromText(txt);
}

async function callOllamaVision({ endpoint, model, prompt, imagesBase64, signal = null }) {
  const url = `${endpoint.replace(/\/+$/, "")}/api/generate`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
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
  getMultiAngleSnapshots,
  onStampPrototype,
  onPinReferenceFile,
  onNotify,
}) {
  const notify = (m) => onNotify?.(m);

  const defaultAiCfg = {
    provider: "gemini",
    geminiKey: "",
    geminiModel: DEFAULT_GEMINI_MODEL,
    geminiThinking: "LOW",
    geminiModels: [],
    geminiVerified: false,
    ollamaUrl: "http://localhost:11434",
    ollamaModel: "qwen2.5vl:7b",
  };

  function readAiCfg() {
    let cfg = { ...defaultAiCfg };
    try {
      const raw = localStorage.getItem(AI_CFG_KEY);
      if (raw) cfg = { ...cfg, ...JSON.parse(raw) };
    } catch { }
    if (!Array.isArray(cfg.geminiModels)) cfg.geminiModels = [];
    cfg.geminiModel = normalizeGeminiModel(cfg.geminiModel);
    cfg.geminiThinking = normalizeThinkingLevel(cfg.geminiThinking);
    return cfg;
  }

  const state = {
    mode: "ai", // ai | chat
    aiPlan: null, // Freeform or normalized plan ready to stamp
    aiLastRawJson: "",
    autoApplyAi: true,
    img: null,
    imgFile: null,
    imgName: "",
    imgDataUrl: "",
    replaceCanvas: true,
    pinToRef: true,
    aiCfg: readAiCfg(),
    useCustomGeminiModel: false,
    aiBusy: false,
    aiActionKind: null, // "run" | "refine" | null
    abortController: null,
    elapsedTimer: null,
    elapsedSec: 0,
    aiTestBusy: false,
    showGeminiKey: false,
    userPrompt: "",
    aiStatusMsg: "",
    aiStatusKind: "",
    lastStatusIsError: false,
    lastStatus: "Load a concept image or write a prompt — AI uses the full 535+ piece catalog with no fixed colors or size.",
  };

  function persistAiCfg() {
    try {
      localStorage.setItem(AI_CFG_KEY, JSON.stringify(state.aiCfg));
    } catch { }
  }

  function reloadAiCfg() {
    state.aiCfg = readAiCfg();
  }

  function loadImageFile(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      state.img = img;
      state.imgFile = file;
      state.imgName = file.name || "Reference.jpg";
      state.imgDataUrl = scaleImageToBase64(img, 512, 0.85).dataUrl;
      URL.revokeObjectURL(url);
      state.lastStatusIsError = false;
      state.lastStatus = `Loaded "${state.imgName}". Choose your Gemini model and click Analyze Image.`;
      renderUI();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      notify("Could not decode image file");
    };
    img.src = url;
  }

  function compileCurrentPlan() {
    if (!state.aiPlan) return null;
    return compileArchSpecToActors(state.aiPlan, catalog);
  }

  function stampPlanOnCanvas(plan, closeModal = true) {
    if (!plan) throw new Error("Generate or paste an AI Blueprint JSON plan first.");
    const result = compileArchSpecToActors(plan, catalog);
    if (!result.actors.length) {
      throw new Error(result.warnings?.[0] || "Compiled 0 pieces — check catalog class names.");
    }
    if (state.pinToRef && state.imgFile && onPinReferenceFile) {
      onPinReferenceFile(state.imgFile);
    }
    onStampPrototype?.({
      actors: result.actors,
      dims: result.dims,
      name: plan.name || "AI Blueprint",
      replace: state.replaceCanvas,
      summary: result.summary,
    });
    if (closeModal) modalEl.classList.add("hidden");
    return result;
  }

  function buildGeminiModelOptions() {
    const base = state.aiCfg.geminiModels?.length ? state.aiCfg.geminiModels : DEFAULT_GEMINI_MODELS;
    const opts = [...base];
    const cur = String(state.aiCfg.geminiModel || "").trim();
    if (cur && !opts.some((m) => m.id === cur)) {
      opts.unshift({ id: cur, label: `${cur} (Custom)` });
    }
    return opts;
  }

  function getAiStatusBanner() {
    if (state.aiStatusMsg) {
      return { text: state.aiStatusMsg, cls: state.aiStatusKind === "err" ? "err" : state.aiStatusKind === "ok" ? "ok" : "" };
    }
    if (state.aiCfg.provider === "gemini") {
      if (state.aiCfg.geminiKey) {
        return {
          text: state.aiCfg.geminiVerified
            ? `✓ Gemini ready — active model: ${state.aiCfg.geminiModel}`
            : `✓ Gemini API key saved — active model: ${state.aiCfg.geminiModel} (click Test & Load Models to list all account models).`,
          cls: "ok",
        };
      }
      return {
        text: "Not connected. Paste a free Google AI Studio API key below (see 60-Second Guide).",
        cls: "",
      };
    }
    return {
      text: `Using local Ollama endpoint: ${state.aiCfg.ollamaUrl} (${state.aiCfg.ollamaModel}).`,
      cls: "",
    };
  }

  function renderUI() {
    const compiled = compileCurrentPlan();
    const usedColors = compiled?.summary?.usedColors || [];
    const geminiReady = state.aiCfg.provider === "gemini" && Boolean(state.aiCfg.geminiKey);
    const aiBanner = getAiStatusBanner();
    const canRunAi = !state.aiBusy && (Boolean(state.img) || state.userPrompt.trim().length > 0);
    const canRefineAi = canRunAi;
    const provLabel = state.aiCfg.provider === "ollama" ? "Ollama" : "Gemini";
    const geminiModelOpts = buildGeminiModelOptions();
    const warnings = compiled?.warnings || [];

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
            <img src="${state.imgDataUrl}" alt="Reference" style="max-width:100%; max-height:220px; border-radius:6px; border:1px solid #2b3548;" />
          ` : `
            <div style="width:100%; height:140px; display:flex; align-items:center; justify-content:center; border:1px solid #1e2739; border-radius:6px; color:var(--muted); font-size:12px;">
              No image loaded (optional for Text → Blueprint)
            </div>
          `}
          <div style="width:100%; display:flex; flex-direction:column; gap:4px;">
            <div style="font-size:10.5px; color:var(--muted);">Colors Used by AI Blueprint:</div>
            <div style="display:flex; flex-wrap:wrap; gap:5px; min-height:22px; align-items:center;">
              ${usedColors.length
                ? usedColors.map((hex) => `
                    <span title="${esc(hex)}" style="display:inline-flex; align-items:center; gap:4px; background:#0e1420; border:1px solid #2b3548; border-radius:4px; padding:2px 5px; font-size:10px; color:#cbd5e1;">
                      <span style="width:11px; height:11px; border-radius:3px; background:${esc(hex)}; border:1px solid rgba(255,255,255,0.2);"></span>
                      ${esc(hex)}
                    </span>
                  `).join("")
                : `<span style="font-size:11px; color:var(--muted); font-style:italic;">None yet — AI picks colors directly from your image</span>`}
            </div>
          </div>
          <div id="pr-summary" class="bp-proto-summary">
            ${compiled ? `
              <div><strong>${compiled.summary.actorCount}</strong> buildables across <strong>${compiled.summary.uniqueTypes}</strong> catalog classes · Designer <strong>${compiled.dims.join("×")}</strong></div>
              <div style="font-size:10.5px; color:var(--muted); margin-top:2px;">
                ${compiled.summary.mode === "freeform"
                  ? `${compiled.summary.wingCount || 0} wings · ${compiled.summary.beamCount || 0} beams · ${compiled.summary.signBandCount || 0} bands · ${compiled.summary.partCount || 0} parts`
                  : "Box Spec"} · ${esc(compiled.summary.usedClassList.slice(0, 5).map((c) => c.replace(/^Build_|_C$/g, "")).join(", "))}${compiled.summary.usedClassList.length > 5 ? `, +${compiled.summary.usedClassList.length - 5} more` : ""}
              </div>
              ${warnings.length ? `<div style="font-size:10.5px; color:#fbbf24; margin-top:4px;">⚠️ ${warnings.length} skipped: ${esc(warnings.slice(0, 3).join("; "))}${warnings.length > 3 ? "…" : ""}</div>` : ""}
            ` : `
              <div style="font-size:11px; color:var(--muted);">No AI blueprint generated yet.</div>
            `}
          </div>
          <div id="pr-last-status" class="bp-warn-pill ${state.lastStatusIsError ? "bp-warn-high" : "bp-warn-ok"}" style="width:100%; text-align:center;">${esc(state.lastStatus)}</div>
        </div>

        <div style="display:flex; flex-direction:column; gap:10px; min-width:0;">
          <div class="bp-proto-tabs">
            <button type="button" class="bp-proto-tab ${state.mode === "ai" ? "active" : ""}" data-pmode="ai">${geminiReady ? "🤖 Direct AI ✓" : "🤖 Direct AI (Gemini / Ollama)"}</button>
            <button type="button" class="bp-proto-tab ${state.mode === "chat" ? "active" : ""}" data-pmode="chat">📋 Copy Prompt / Paste JSON</button>
          </div>

          ${state.mode === "ai" ? `
            <div class="bp-sec-card">
              <div class="bp-sec-title">Gemini API / Local Vision Endpoint</div>
              <div id="pr-ai-status-banner" class="bp-gd-status ${aiBanner.cls}">${esc(aiBanner.text)}</div>
              <div class="bp-grid-2">
                <div class="bp-num-field">
                  <label>Provider</label>
                  <select id="pr-ai-prov">
                    <option value="gemini" ${state.aiCfg.provider === "gemini" ? "selected" : ""}>Gemini API (Key)</option>
                    <option value="ollama" ${state.aiCfg.provider === "ollama" ? "selected" : ""}>Local Ollama (GPU Vulkan, $0)</option>
                  </select>
                </div>
                ${state.aiCfg.provider === "gemini" ? `
                  <div class="bp-num-field">
                    <label>Model ${state.aiCfg.geminiModels?.length ? `(${state.aiCfg.geminiModels.length} available)` : ""}</label>
                    <select id="pr-ai-gmodel">
                      ${geminiModelOpts.map((m) => `<option value="${esc(m.id)}" ${!state.useCustomGeminiModel && state.aiCfg.geminiModel === m.id ? "selected" : ""}>${esc(m.label)}</option>`).join("")}
                      <option value="__custom__" ${state.useCustomGeminiModel ? "selected" : ""}>✏️ Custom model ID...</option>
                    </select>
                  </div>
                ` : `
                  <div class="bp-num-field">
                    <label>Ollama Vision Model</label>
                    <input id="pr-ai-omodel" type="text" value="${esc(state.aiCfg.ollamaModel)}" placeholder="qwen2.5vl:7b" />
                  </div>
                `}
              </div>
              ${state.aiCfg.provider === "gemini" && state.useCustomGeminiModel ? `
                <div class="bp-num-field">
                  <label for="pr-ai-gmodel-custom">Custom Gemini Model ID (exact API model name)</label>
                  <input id="pr-ai-gmodel-custom" type="text" value="${esc(state.aiCfg.geminiModel)}" placeholder="e.g. gemini-2.5-pro or gemini-3-flash-preview" autocomplete="off" spellcheck="false" />
                </div>
              ` : ""}
              ${state.aiCfg.provider === "gemini" ? `
                <div class="bp-num-field">
                  <label for="pr-ai-thinking">Thinking Effort (controls speed on Hydrogen / Neon / Flash 3.x)</label>
                  <select id="pr-ai-thinking">
                    <option value="LOW" ${state.aiCfg.geminiThinking === "LOW" ? "selected" : ""}>Low — Fastest (Recommended for Hydrogen)</option>
                    <option value="MEDIUM" ${state.aiCfg.geminiThinking === "MEDIUM" ? "selected" : ""}>Medium — Balanced</option>
                    <option value="HIGH" ${state.aiCfg.geminiThinking === "HIGH" ? "selected" : ""}>High — Deep / Slow (1–3 min)</option>
                    <option value="DEFAULT" ${state.aiCfg.geminiThinking === "DEFAULT" ? "selected" : ""}>API Default</option>
                  </select>
                </div>
                <div style="display:flex; gap:6px; align-items:flex-end; flex-wrap:wrap;">
                  <div class="bp-num-field" style="flex:1; min-width:180px;">
                    <label>Gemini API Key (stored only in browser)</label>
                    <input id="pr-ai-gkey" type="${state.showGeminiKey ? "text" : "password"}" value="${esc(state.aiCfg.geminiKey)}" placeholder="AIza..." autocomplete="off" spellcheck="false" />
                  </div>
                  <button type="button" id="pr-ai-togglekey" class="bp-mini-btn" title="${state.showGeminiKey ? "Hide API key" : "Show API key"}">${state.showGeminiKey ? "🙈" : "👁️"}</button>
                  <button type="button" id="pr-ai-test" class="bp-mini-btn bp-accent-btn" ${state.aiTestBusy ? "disabled" : ""}>
                    ${state.aiTestBusy ? "⏳ Testing..." : "🔌 Test & Load Models"}
                  </button>
                  <button type="button" id="pr-ai-clearkey" class="bp-mini-btn">Clear</button>
                </div>
                <div id="pr-ai-key-actions" class="${state.aiCfg.geminiKey ? "" : "hidden"}" style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                  <button type="button" id="pr-ai-sharelink" class="bp-mini-btn" title="Copy a private 1-tap setup URL to save this key on another device">📱 Copy Device Link</button>
                  <span style="font-size:11px; color:var(--muted);">Bookmark this link to auto-configure another browser (keep private).</span>
                </div>
              ` : `
                <div class="bp-num-field">
                  <label>Ollama URL (start with OLLAMA_ORIGINS=* for browser access)</label>
                  <input id="pr-ai-ourl" type="text" value="${esc(state.aiCfg.ollamaUrl)}" />
                </div>
              `}
              <div class="bp-num-field">
                <label for="pr-ai-notes">Instructions / Details (optional with an image, or use alone for Text → Blueprint)</label>
                <textarea id="pr-ai-notes" class="bp-proto-json-area" rows="3" placeholder="Optional notes (e.g. 'focus on the pitched roof and brick tower' or 'make it ~24m wide'), or describe a structure without an image...">${esc(state.userPrompt)}</textarea>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <button type="button" id="pr-ai-run" class="bp-tool-btn bp-accent-btn" ${!canRunAi ? "disabled" : ""}>
                  ${state.aiBusy && state.aiActionKind === "run"
                    ? `⏳ Generating (${state.elapsedSec}s)...`
                    : state.img
                      ? `✨ Analyze Image with ${provLabel}`
                      : `✨ Generate from Prompt (${provLabel})`}
                </button>
                <button type="button" id="pr-ai-refine" class="bp-tool-btn" ${!canRefineAi ? "disabled" : ""} title="Sends your reference image + 3/4, Front & Side renders of the current 3D blueprint back to AI for correction">
                  ${state.aiBusy && state.aiActionKind === "refine"
                    ? `⏳ Refining (${state.elapsedSec}s)...`
                    : "🔄 Pass 2: Multi-Angle Compare &amp; Refine"}
                </button>
                ${state.aiBusy ? `<button type="button" id="pr-ai-cancel" class="bp-tool-btn bp-danger-btn">✕ Cancel</button>` : ""}
                <label style="display:flex; align-items:center; gap:5px; font-size:11.5px; color:#cbd5e1; cursor:pointer;">
                  <input id="pr-opt-autoapply" type="checkbox" ${state.autoApplyAi ? "checked" : ""} />
                  Auto-apply to 3D canvas
                </label>
              </div>
              ${state.aiPlan && compiled ? `
                <div class="bp-proto-summary" style="display:flex; flex-direction:column; gap:5px;">
                  <div><strong>✨ ${esc(state.aiPlan.name)}</strong> — ${compiled.summary.actorCount} pcs across ${compiled.summary.uniqueTypes} classes</div>
                  ${state.aiPlan.designSummary ? `<div style="font-size:11.5px; color:#cbd5e1;">${esc(state.aiPlan.designSummary)}</div>` : ""}
                  <details class="bp-gd-details" style="margin-top:2px;">
                    <summary>🔍 Inspect AI Blueprint JSON</summary>
                    <textarea class="bp-proto-json-area" rows="8" readonly spellcheck="false" style="margin-top:6px;">${esc(state.aiLastRawJson || JSON.stringify(state.aiPlan, null, 2))}</textarea>
                  </details>
                </div>
              ` : ""}
              ${state.aiCfg.provider === "gemini" ? `
                <details class="bp-gd-details" ${!state.aiCfg.geminiKey ? "open" : ""}>
                  <summary>🔑 60-Second Free Gemini API Key Guide</summary>
                  <div style="display:flex; flex-direction:column; gap:6px; margin-top:8px; font-size:11.5px; color:#cbd5e1; line-height:1.45;">
                    <ol style="margin:0; padding-left:18px; display:flex; flex-direction:column; gap:3px;">
                      <li>Open <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:#38bdf8;">Google AI Studio API Keys</a>.</li>
                      <li>Sign in with Google and click <strong>Create API key</strong>.</li>
                      <li>Paste the <code>AIza...</code> key above and click <strong>🔌 Test &amp; Load Models</strong> to populate every model available on your key.</li>
                      <li>Pick whichever model you prefer (e.g. <code>gemini-2.5-flash</code>, <code>gemini-2.5-pro</code>, or enter any custom model ID).</li>
                    </ol>
                    <div style="color:#94a3b8; font-size:11px;">Your key is stored only in this browser's <code>localStorage</code> and sent directly to <code>generativelanguage.googleapis.com</code> over HTTPS.</div>
                  </div>
                </details>
              ` : ""}
            </div>
          ` : `
            <div class="bp-sec-card">
              <div class="bp-sec-title">Zero-Cost Web Chat Bridge</div>
              <div style="font-size:11.5px; color:var(--muted);">
                1. Click <strong>Copy Full-Catalog Prompt</strong> and paste it + your image into any AI chat.<br/>
                2. Paste the returned JSON below and click <strong>✓ Apply JSON Plan</strong>.
              </div>
              <div class="bp-num-field">
                <label for="pr-chat-notes">Optional Prompt Notes</label>
                <input id="pr-chat-notes" type="text" value="${esc(state.userPrompt)}" placeholder="Optional instructions to include in copied prompt..." />
              </div>
              <div style="display:flex; gap:6px;">
                <button type="button" id="pr-copy-prompt" class="bp-tool-btn bp-accent-btn">📋 Copy Full-Catalog Prompt</button>
                <button type="button" id="pr-parse-json" class="bp-tool-btn bp-export-btn">✓ Apply JSON Plan</button>
              </div>
              <textarea id="pr-json-input" class="bp-proto-json-area" rows="12" placeholder="Paste JSON from AI chat here...">${esc(state.aiLastRawJson || (state.aiPlan ? JSON.stringify(state.aiPlan, null, 2) : ""))}</textarea>
            </div>
          `}

          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div class="bp-ref-checks">
              <label><input id="pr-opt-replace" type="checkbox" ${state.replaceCanvas ? "checked" : ""} /> Replace current canvas</label>
              <label><input id="pr-opt-pin" type="checkbox" ${state.pinToRef ? "checked" : ""} /> Pin image in Ref Images</label>
            </div>
            <button type="button" id="pr-build-btn" class="bp-tool-btn bp-export-btn" ${!state.aiPlan ? "disabled" : ""}>
              ${compiled ? `✨ Apply AI Blueprint to 3D Canvas (${compiled.summary.actorCount} pcs)` : "✨ Apply AI Blueprint to 3D Canvas"}
            </button>
          </div>
        </div>
      </div>
    `;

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

    bodyEl.querySelector("#pr-opt-replace")?.addEventListener("change", (e) => { state.replaceCanvas = e.target.checked; });
    bodyEl.querySelector("#pr-opt-pin")?.addEventListener("change", (e) => { state.pinToRef = e.target.checked; });

    // Free chat bridge handlers
    bodyEl.querySelector("#pr-chat-notes")?.addEventListener("input", (e) => {
      state.userPrompt = e.target.value;
    });
    bodyEl.querySelector("#pr-copy-prompt")?.addEventListener("click", async () => {
      try {
        const promptText = buildFreeformArchitectPrompt({
          catalog,
          currentPlan: state.aiPlan,
          userPrompt: state.userPrompt,
          hasImage: Boolean(state.img),
        });
        await navigator.clipboard.writeText(promptText);
        state.lastStatusIsError = false;
        state.lastStatus = "Copied Full-Catalog Vision Prompt! Paste image + prompt in any AI chat, then paste JSON back.";
        notify("Copied Full-Catalog Vision Prompt to clipboard");
        renderUI();
      } catch (err) {
        notify(`Clipboard copy failed: ${err.message}`);
      }
    });
    bodyEl.querySelector("#pr-parse-json")?.addEventListener("click", () => {
      try {
        const parsed = extractJsonFromText(bodyEl.querySelector("#pr-json-input").value);
        const target = isFreeformBlueprintPlan(parsed)
          ? normalizeFreeformPlan(parsed)
          : normalizeArchSpec(parsed);
        const compiledRes = compileArchSpecToActors(target, catalog);
        if (!compiledRes.actors.length) {
          throw new Error(compiledRes.warnings?.[0] || "Parsed JSON compiled 0 pieces.");
        }
        state.aiPlan = target;
        state.aiLastRawJson = JSON.stringify(target, null, 2);
        state.lastStatusIsError = false;
        state.lastStatus = `Parsed AI blueprint "${target.name}" (${compiledRes.summary.actorCount} pcs across ${compiledRes.summary.uniqueTypes} classes).`;
        renderUI();
      } catch (err) {
        notify(`Invalid JSON: ${err.message}`);
      }
    });

    // Direct AI handlers
    function syncAiActionButtons() {
      const canRun = !state.aiBusy && (Boolean(state.img) || state.userPrompt.trim().length > 0);
      const runBtn = bodyEl.querySelector("#pr-ai-run");
      const refBtn = bodyEl.querySelector("#pr-ai-refine");
      if (runBtn) runBtn.disabled = !canRun;
      if (refBtn) refBtn.disabled = !canRun;
      const keyRow = bodyEl.querySelector("#pr-ai-key-actions");
      if (keyRow) keyRow.classList.toggle("hidden", !state.aiCfg.geminiKey);
      const tabAi = bodyEl.querySelector('.bp-proto-tab[data-pmode="ai"]');
      if (tabAi) {
        const ready = state.aiCfg.provider === "gemini" && Boolean(state.aiCfg.geminiKey);
        tabAi.textContent = ready ? "🤖 Direct AI ✓" : "🤖 Direct AI (Gemini / Ollama)";
      }
    }

    bodyEl.querySelector("#pr-ai-prov")?.addEventListener("change", (e) => {
      state.aiCfg.provider = e.target.value;
      state.aiStatusMsg = "";
      state.aiStatusKind = "";
      persistAiCfg();
      renderUI();
    });
    bodyEl.querySelector("#pr-ai-gmodel")?.addEventListener("change", (e) => {
      if (e.target.value === "__custom__") {
        state.useCustomGeminiModel = true;
        renderUI();
        bodyEl.querySelector("#pr-ai-gmodel-custom")?.focus();
      } else {
        state.useCustomGeminiModel = false;
        state.aiCfg.geminiModel = e.target.value;
        persistAiCfg();
        renderUI();
      }
    });
    bodyEl.querySelector("#pr-ai-gmodel-custom")?.addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (val) {
        state.aiCfg.geminiModel = val;
        persistAiCfg();
      }
    });
    bodyEl.querySelector("#pr-ai-thinking")?.addEventListener("change", (e) => {
      state.aiCfg.geminiThinking = normalizeThinkingLevel(e.target.value);
      persistAiCfg();
    });
    bodyEl.querySelector("#pr-ai-gkey")?.addEventListener("input", (e) => {
      state.aiCfg.geminiKey = e.target.value.trim();
      state.aiCfg.geminiVerified = false;
      state.aiStatusMsg = "";
      state.aiStatusKind = "";
      persistAiCfg();
      syncAiActionButtons();
    });
    bodyEl.querySelector("#pr-ai-togglekey")?.addEventListener("click", () => {
      state.showGeminiKey = !state.showGeminiKey;
      renderUI();
    });
    bodyEl.querySelector("#pr-ai-clearkey")?.addEventListener("click", () => {
      state.aiCfg.geminiKey = "";
      state.aiCfg.geminiVerified = false;
      state.aiStatusMsg = "";
      state.aiStatusKind = "";
      persistAiCfg();
      renderUI();
    });
    bodyEl.querySelector("#pr-ai-sharelink")?.addEventListener("click", async () => {
      const hash = encodeGeminiSetupHash({ apiKey: state.aiCfg.geminiKey, model: state.aiCfg.geminiModel });
      if (!hash) return;
      const fullUrl = `${location.origin}${location.pathname}${location.search}${hash}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
        notify("Copied private 1-tap Gemini setup link (contains your API key — keep it private!)");
      } catch {
        prompt("Copy this private 1-tap Gemini setup link:", fullUrl);
      }
    });
    bodyEl.querySelector("#pr-ai-test")?.addEventListener("click", async () => {
      const key = state.aiCfg.geminiKey.trim();
      if (!key) {
        state.aiStatusKind = "err";
        state.aiStatusMsg = "Paste your Gemini API key first (see the 60-Second Guide below).";
        state.lastStatusIsError = true;
        state.lastStatus = state.aiStatusMsg;
        notify(state.aiStatusMsg);
        renderUI();
        bodyEl.querySelector("#pr-ai-gkey")?.focus();
        return;
      }
      state.aiTestBusy = true;
      state.aiStatusKind = "";
      state.aiStatusMsg = "Verifying Gemini API key and loading available models...";
      renderUI();
      try {
        const models = await fetchGeminiModels(key);
        if (!models.length) throw new Error("Key succeeded, but no Gemini generateContent models were returned.");
        state.aiCfg.geminiModels = models;
        // Preserve user's selected model if present (or custom mode active); otherwise pick full flash/pro first
        if (!state.useCustomGeminiModel && !models.some((m) => m.id === state.aiCfg.geminiModel)) {
          const preferred =
            models.find((m) => m.id.includes("flash") && !m.id.includes("flash-lite")) ||
            models.find((m) => m.id.includes("pro")) ||
            models[0];
          state.aiCfg.geminiModel = preferred.id;
        }
        state.aiCfg.geminiVerified = true;
        persistAiCfg();
        state.aiStatusKind = "ok";
        state.aiStatusMsg = `✓ Connected! Loaded ${models.length} Gemini models (active: ${state.aiCfg.geminiModel}).`;
        state.lastStatusIsError = false;
        state.lastStatus = state.aiStatusMsg;
        notify(`Gemini key verified (${models.length} models loaded)`);
      } catch (err) {
        state.aiCfg.geminiVerified = false;
        persistAiCfg();
        state.aiStatusKind = "err";
        state.aiStatusMsg = err.message;
        state.lastStatusIsError = true;
        state.lastStatus = err.message;
        notify(err.message);
      } finally {
        state.aiTestBusy = false;
        renderUI();
      }
    });
    bodyEl.querySelector("#pr-ai-ourl")?.addEventListener("input", (e) => {
      state.aiCfg.ollamaUrl = e.target.value.trim(); persistAiCfg();
    });
    bodyEl.querySelector("#pr-ai-omodel")?.addEventListener("input", (e) => {
      state.aiCfg.ollamaModel = e.target.value.trim(); persistAiCfg();
    });
    bodyEl.querySelector("#pr-opt-autoapply")?.addEventListener("change", (e) => {
      state.autoApplyAi = e.target.checked;
    });
    bodyEl.querySelector("#pr-ai-notes")?.addEventListener("input", (e) => {
      state.userPrompt = e.target.value;
      syncAiActionButtons();
    });

    const runVisionCall = async (isRefine) => {
      const hasImg = Boolean(state.img);
      const hasNotes = state.userPrompt.trim().length > 0;
      if (!hasImg && !hasNotes) {
        const msg = "Load a concept image or enter a building description prompt first.";
        state.lastStatusIsError = true;
        state.lastStatus = msg;
        notify(msg);
        renderUI();
        return;
      }
      if (state.aiCfg.provider === "gemini" && !state.aiCfg.geminiKey.trim()) {
        state.aiStatusKind = "err";
        state.aiStatusMsg = "Paste your Gemini API key first (see the 60-Second Guide below).";
        state.lastStatusIsError = true;
        state.lastStatus = state.aiStatusMsg;
        notify(state.aiStatusMsg);
        renderUI();
        bodyEl.querySelector("#pr-ai-gkey")?.focus();
        return;
      }
      const chosenModel = state.aiCfg.provider === "gemini" ? normalizeGeminiModel(state.aiCfg.geminiModel) : state.aiCfg.ollamaModel;
      const thinkingLevel = normalizeThinkingLevel(state.aiCfg.geminiThinking);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort("timeout"), 180000);
      if (state.elapsedTimer) clearInterval(state.elapsedTimer);

      state.aiBusy = true;
      state.aiActionKind = isRefine ? "refine" : "run";
      state.abortController = controller;
      state.elapsedSec = 0;
      state.lastStatusIsError = false;
      const baseMsg = isRefine
        ? `Comparing multi-angle 3D renders against target (${chosenModel})...`
        : hasImg
          ? `Analyzing ${state.imgName || "image"} with ${provLabel} (${chosenModel}${state.aiCfg.provider === "gemini" ? ` · ${thinkingLevel}` : ""})...`
          : `Generating blueprint from prompt with ${provLabel} (${chosenModel}${state.aiCfg.provider === "gemini" ? ` · ${thinkingLevel}` : ""})...`;
      state.aiStatusKind = "";
      state.aiStatusMsg = baseMsg;
      state.lastStatus = baseMsg;
      renderUI();

      state.elapsedTimer = setInterval(() => {
        if (!state.aiBusy) return;
        state.elapsedSec += 1;
        const timedMsg = `${baseMsg.replace(/\.+$/, "")} (${state.elapsedSec}s)`;
        state.aiStatusMsg = timedMsg;
        state.lastStatus = timedMsg;
        const bannerEl = bodyEl.querySelector("#pr-ai-status-banner");
        const pillEl = bodyEl.querySelector("#pr-last-status");
        if (bannerEl) bannerEl.textContent = timedMsg;
        if (pillEl) pillEl.textContent = timedMsg;
        if (state.aiActionKind === "run") {
          const b = bodyEl.querySelector("#pr-ai-run");
          if (b) b.textContent = `⏳ Generating (${state.elapsedSec}s)...`;
        } else if (state.aiActionKind === "refine") {
          const b = bodyEl.querySelector("#pr-ai-refine");
          if (b) b.textContent = `⏳ Refining (${state.elapsedSec}s)...`;
        }
      }, 1000);

      try {
        const imgs = [];
        if (hasImg) imgs.push(scaleImageToBase64(state.img, 1024, 0.9).base64);
        let multiAngleCount = 0;
        if (isRefine) {
          const snaps = getMultiAngleSnapshots ? getMultiAngleSnapshots() : [];
          if (Array.isArray(snaps) && snaps.length > 0) {
            for (const s of snaps) {
              if (s?.dataUrl && s.dataUrl.includes(",")) {
                imgs.push(s.dataUrl.split(",")[1]);
                multiAngleCount++;
              }
            }
          } else if (getViewportSnapshot) {
            const snapUrl = getViewportSnapshot();
            if (snapUrl && snapUrl.includes(",")) {
              imgs.push(snapUrl.split(",")[1]);
              multiAngleCount = 1;
            }
          }
        }
        const prompt = buildFreeformArchitectPrompt({
          catalog,
          currentPlan: state.aiPlan,
          isRefine,
          userPrompt: state.userPrompt,
          hasImage: hasImg,
          multiAngle: multiAngleCount > 1,
        });

        let rawJson;
        if (state.aiCfg.provider === "ollama") {
          rawJson = await callOllamaVision({
            endpoint: state.aiCfg.ollamaUrl,
            model: state.aiCfg.ollamaModel,
            prompt,
            imagesBase64: imgs,
            signal: controller.signal,
          });
        } else {
          rawJson = await callGeminiVision({
            apiKey: state.aiCfg.geminiKey,
            model: chosenModel,
            prompt,
            imagesBase64: imgs,
            thinkingLevel,
            signal: controller.signal,
          });
          state.aiCfg.geminiVerified = true;
          persistAiCfg();
        }

        const targetPlan = isFreeformBlueprintPlan(rawJson)
          ? normalizeFreeformPlan(rawJson)
          : normalizeArchSpec(rawJson);

        const compiledRes = compileArchSpecToActors(targetPlan, catalog);
        if (!compiledRes.actors.length) {
          const warnMsg = compiledRes.warnings?.[0] || "AI returned a plan with 0 valid catalog pieces.";
          throw new Error(warnMsg);
        }

        state.aiPlan = targetPlan;
        state.aiLastRawJson = JSON.stringify(targetPlan, null, 2);
        state.lastStatusIsError = false;
        state.aiStatusKind = "ok";
        state.aiStatusMsg = `✓ ${provLabel} (${chosenModel}) built "${targetPlan.name}" (${compiledRes.summary.actorCount} pcs across ${compiledRes.summary.uniqueTypes} classes in ${state.elapsedSec}s).`;
        state.lastStatus = state.aiStatusMsg;

        if (state.autoApplyAi) {
          stampPlanOnCanvas(targetPlan, true);
          notify(state.aiStatusMsg);
        } else {
          notify(state.lastStatus);
        }
      } catch (err) {
        const abortReason = controller.signal.reason;
        if (abortReason === "user") {
          state.lastStatusIsError = false;
          state.aiStatusKind = "";
          state.aiStatusMsg = "Generation cancelled.";
          state.lastStatus = "Generation cancelled.";
          notify("Generation cancelled");
        } else if (abortReason === "timeout") {
          const msg = `Timed out after 180s on ${chosenModel} (${thinkingLevel}) — try Low thinking or a faster Flash model.`;
          state.lastStatusIsError = true;
          state.aiStatusKind = "err";
          state.aiStatusMsg = msg;
          state.lastStatus = msg;
          notify(msg);
        } else {
          state.lastStatusIsError = true;
          state.aiStatusKind = "err";
          state.aiStatusMsg = err.message;
          state.lastStatus = `AI call failed: ${err.message}`;
          notify(state.lastStatus);
        }
      } finally {
        clearTimeout(timeoutId);
        if (state.elapsedTimer) {
          clearInterval(state.elapsedTimer);
          state.elapsedTimer = null;
        }
        state.abortController = null;
        state.aiActionKind = null;
        state.aiBusy = false;
        renderUI();
      }
    };

    bodyEl.querySelector("#pr-ai-run")?.addEventListener("click", () => runVisionCall(false));
    bodyEl.querySelector("#pr-ai-refine")?.addEventListener("click", () => runVisionCall(true));
    bodyEl.querySelector("#pr-ai-cancel")?.addEventListener("click", () => {
      state.abortController?.abort("user");
    });

    bodyEl.querySelector("#pr-build-btn")?.addEventListener("click", () => {
      try {
        stampPlanOnCanvas(state.aiPlan, true);
      } catch (err) {
        state.lastStatusIsError = true;
        state.lastStatus = err.message;
        notify(err.message);
        renderUI();
      }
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
      reloadAiCfg();
      modalEl.classList.remove("hidden");
      renderUI();
    },
  };
}
