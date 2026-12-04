// Mashup Studio Frontend — Web Audio Dual-Stem Tweak Deck + Local/Tunnel Audio Engine Client

const DEFAULT_LOCAL_URL = "http://127.0.0.1:8765";
const LS_ENGINE_URL = "ms_engine_url";
const LS_ENGINE_TOKEN = "ms_engine_token";

function normalizeEngineUrl(raw) {
  const val = (raw || "").trim().replace(/\/+$/, "");
  if (!val) return "";
  if (/^https?:\/\//i.test(val)) return val;
  return `https://${val}`;
}

function bootstrapConnectionFromParams() {
  const params = new URLSearchParams(window.location.search);
  const eng = params.get("engine");
  const tok = params.get("token");
  if (eng) {
    localStorage.setItem(LS_ENGINE_URL, normalizeEngineUrl(eng));
    if (tok !== null) {
      localStorage.setItem(LS_ENGINE_TOKEN, tok.trim());
    }
    window.history.replaceState({}, "", window.location.pathname);
  }
}

function getApiConfig() {
  const savedUrl = localStorage.getItem(LS_ENGINE_URL);
  const savedTok = localStorage.getItem(LS_ENGINE_TOKEN) || "";
  if (savedUrl) {
    return { base: normalizeEngineUrl(savedUrl), token: savedTok };
  }
  const host = window.location.hostname;
  if (host === "127.0.0.1" || host === "localhost") {
    return { base: "", token: "" };
  }
  return { base: DEFAULT_LOCAL_URL, token: "" };
}

bootstrapConnectionFromParams();

const state = {
  apiBase: getApiConfig().base,
  apiToken: getApiConfig().token,
  online: false,
  provider: "Offline",
  quality: "draft",
  tracks: [],
  slotA: null,
  slotB: null,
  analysisA: null,
  analysisB: null,
  recommendation: null,
  settings: null,
  render: null,
  isFallbackMode: false,

  // Web Audio playback state
  audioCtx: null,
  vocBuffer: null,
  beatBuffer: null,
  vocSource: null,
  beatSource: null,
  vocGainNode: null,
  beatGainNode: null,
  pocketEqNode: null,
  reverbSendNode: null,
  playing: false,
  playOffsetSec: 0,
  playStartedAt: 0,
  loopBars: 0, // 0 = off, 4, or 8
  loopStartSec: 0,
  vocMute: false,
  vocSolo: false,
  beatMute: false,
  beatSolo: false,
  rafId: null,
  peaksVoc: [],
  peaksBeat: [],
};

const $ = (id) => document.getElementById(id);

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(1).padStart(4, "0");
  return `${m}:${r}`;
}

function dbToGain(db) {
  return Math.pow(10, db / 20);
}

function buildAuthHeaders(extra = {}) {
  const h = { ...extra };
  if (state.apiToken) {
    h["X-Engine-Token"] = state.apiToken;
  }
  return h;
}

function buildMediaUrl(path) {
  const full = path.startsWith("http") ? path : `${state.apiBase}${path}`;
  if (!state.apiToken) return full;
  const sep = full.includes("?") ? "&" : "?";
  return `${full}${sep}token=${encodeURIComponent(state.apiToken)}`;
}

async function apiJson(path, opts = {}) {
  const url = `${state.apiBase}${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: buildAuthHeaders(opts.headers || {}),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    throw new Error(data?.detail || data?.message || `Request failed (${res.status})`);
  }
  return data;
}

async function pollJob(jobId, onProgress) {
  while (true) {
    const job = await apiJson(`/api/jobs/${jobId}`);
    onProgress(job);
    if (job.status === "done") return job.result;
    if (job.status === "error") throw new Error(job.error || job.message || "Job failed");
    await new Promise((r) => setTimeout(r, 750));
  }
}

function showProgress(visible, msg = "", pct = 0) {
  const wrap = $("ms-progress-wrap");
  if (!visible) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  $("ms-progress-msg").textContent = msg;
  $("ms-progress-pct").textContent = `${Math.round(pct)}%`;
  $("ms-progress-fill").style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

// ---------------------------------------------------------------------------
// Engine Connection, Remote Tunnel Pairing & Library
// ---------------------------------------------------------------------------
async function checkEngineHealth(showToast) {
  const badge = $("ms-engine-badge");
  const offlineBanner = $("ms-offline-banner");
  const phoneBtn = $("ms-phone-btn");
  try {
    const data = await apiJson("/api/health");
    state.online = true;
    state.provider = data.provider || "CPU";
    const viaTunnel = state.apiBase.includes("trycloudflare.com");
    badge.className = "ms-status-pill online";
    badge.textContent = viaTunnel
      ? `🟢 Remote Tunnel (${state.provider})`
      : `🟢 Engine (${state.provider})`;
    offlineBanner.classList.add("hidden");
    phoneBtn.classList.remove("hidden");
    await refreshLibrary();
    return true;
  } catch (err) {
    state.online = false;
    badge.className = "ms-status-pill offline";
    badge.textContent = "🟠 Engine Offline";
    offlineBanner.classList.remove("hidden");
    phoneBtn.classList.add("hidden");
    if (showToast) showToast(err.message || "Audio engine not reachable");
    return false;
  }
}

function parseRemoteConnectInput(rawInput) {
  const txt = (rawInput || "").trim();
  if (!txt) return null;
  try {
    const u = new URL(txt.startsWith("http") ? txt : `https://${txt}`);
    const engineParam = u.searchParams.get("engine");
    const tokenParam = u.searchParams.get("token");
    if (engineParam) {
      return {
        base: normalizeEngineUrl(engineParam),
        token: (tokenParam || "").trim(),
      };
    }
    return {
      base: normalizeEngineUrl(u.origin),
      token: (tokenParam || "").trim(),
    };
  } catch {
    return null;
  }
}

async function openPhonePanel(showToast, forceRestart = false) {
  const panel = $("ms-phone-panel");
  panel.classList.remove("hidden");
  $("ms-qr-box").textContent = "Loading QR...";
  try {
    const info = forceRestart
      ? await apiJson("/api/tunnel/restart", { method: "POST" })
      : await apiJson("/api/tunnel");
    if (info.qr_svg) {
      $("ms-qr-box").innerHTML = info.qr_svg;
    } else {
      $("ms-qr-box").textContent = "Waiting for tunnel...";
    }
    $("ms-phone-url-input").value = info.phone_url || "";
    $("ms-tunnel-status-text").textContent = info.error
      ? `Tunnel error: ${info.error}`
      : `Tunnel status: ${info.status}${info.tunnel_url ? ` (${info.tunnel_url})` : ""}`;
  } catch (err) {
    $("ms-qr-box").textContent = "Unavailable";
    if (showToast) showToast(err.message);
  }
}

async function refreshLibrary() {
  if (!state.online) return;
  try {
    const data = await apiJson("/api/tracks");
    state.tracks = data.tracks || [];
    $("ms-lib-count").textContent = String(state.tracks.length);
    renderLibraryDrawer();
  } catch {
    // ignore transient error
  }
}

function renderLibraryDrawer() {
  const list = $("ms-library-list");
  if (!state.tracks.length) {
    list.innerHTML = `<div class="ms-muted">No cached tracks yet. Upload an audio file or paste a YouTube link below.</div>`;
    return;
  }
  list.innerHTML = "";
  for (const tr of state.tracks) {
    const item = document.createElement("div");
    item.className = "ms-lib-item";

    const info = document.createElement("div");
    info.style.minWidth = "0";
    const tEl = document.createElement("div");
    tEl.className = "ms-lib-title";
    tEl.textContent = tr.title;
    const sub = document.createElement("div");
    sub.className = "ms-muted";
    sub.style.margin = "0";
    const an = tr.analyses?.[state.quality] || tr.analyses?.draft || tr.analyses?.hq;
    const tag = an ? `${an.bpm} BPM · ${an.key_name} (${an.camelot})` : `${fmtTime(tr.duration_sec)}`;
    sub.textContent = `${tag}${tr.stems_ready?.[state.quality] ? " · Cached" : ""}`;
    info.append(tEl, sub);

    const actions = document.createElement("div");
    actions.className = "ms-lib-actions";
    const btnA = document.createElement("button");
    btnA.type = "button";
    btnA.className = "btn btn-xs";
    btnA.textContent = "→ A";
    btnA.addEventListener("click", () => assignTrackToSlot("a", tr));

    const btnB = document.createElement("button");
    btnB.type = "button";
    btnB.className = "btn btn-xs";
    btnB.textContent = "→ B";
    btnB.addEventListener("click", () => assignTrackToSlot("b", tr));

    actions.append(btnA, btnB);
    item.append(info, actions);
    list.appendChild(item);
  }
}

function assignTrackToSlot(slot, track, analysis = null) {
  if (slot === "a") {
    state.slotA = track;
    state.analysisA = analysis || track.analyses?.[state.quality] || null;
  } else {
    state.slotB = track;
    state.analysisB = analysis || track.analyses?.[state.quality] || null;
  }
  renderTrackCard(slot);
  updateAutoButton();
}

function renderTrackCard(slot) {
  const tr = slot === "a" ? state.slotA : state.slotB;
  const an = slot === "a" ? state.analysisA : state.analysisB;
  const titleEl = $(`ms-${slot}-title`);
  const badgesEl = $(`ms-${slot}-badges`);
  badgesEl.innerHTML = "";

  if (!tr) {
    titleEl.textContent = "Drop audio or paste YouTube link";
    badgesEl.innerHTML = `<span class="ms-badge muted">Waiting for track...</span>`;
    return;
  }

  titleEl.textContent = tr.title;
  const addBadge = (text, cls = "") => {
    const sp = document.createElement("span");
    sp.className = `ms-badge ${cls}`.trim();
    sp.textContent = text;
    badgesEl.appendChild(sp);
  };

  addBadge(`⏱ ${fmtTime(tr.duration_sec)}`);
  if (tr.stems_ready?.[state.quality]) {
    addBadge(`⚡ ${state.quality.toUpperCase()} Cached`, "ok");
  }
  if (an) {
    addBadge(`${an.bpm} BPM`, "ok");
    addBadge(`${an.key_name} (${an.camelot})`, "ok");
    if (an.beat_entry_sec >= 4.0) {
      addBadge(`Intro Skip: ${an.beat_entry_sec.toFixed(1)}s`, "warn");
    }
    if (an.tempo_drift_pct >= 1.2) {
      addBadge(`Live Drift ${an.tempo_drift_pct.toFixed(1)}% (Grid-Warped)`, "warn");
    }
  }
}

function updateAutoButton() {
  const ready = Boolean(state.online && state.slotA && state.slotB);
  $("ms-auto-btn").disabled = !ready;
  $("ms-swap-btn").disabled = !Boolean(state.recommendation && state.settings);
}

// ---------------------------------------------------------------------------
// Ingestion (Upload & YouTube)
// ---------------------------------------------------------------------------
async function handleUpload(slot, file, showToast) {
  if (!state.online) {
    showToast("Connect to the audio engine first, or open the Fallback Mixer.");
    return;
  }
  if (!file) return;
  try {
    showProgress(true, `Uploading & decoding ${file.name}...`, 25);
    const fd = new FormData();
    fd.append("file", file);
    const res = await apiJson("/api/tracks/upload", { method: "POST", body: fd });
    assignTrackToSlot(slot, res.track);
    await refreshLibrary();
    showProgress(false);
    showToast(`Loaded Track ${slot.toUpperCase()}: ${res.track.title}`);
  } catch (err) {
    showProgress(false);
    showToast(err.message);
  }
}

async function handleYouTubeFetch(slot, showToast) {
  if (!state.online) {
    showToast("YouTube fetching requires the audio engine to be connected.");
    return;
  }
  const input = $(`ms-${slot}-yt`);
  const url = input.value.trim();
  if (!url) {
    showToast("Paste a YouTube link first.");
    return;
  }
  try {
    showProgress(true, "Starting YouTube audio fetch...", 5);
    const { job_id } = await apiJson("/api/tracks/youtube", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const result = await pollJob(job_id, (job) => {
      showProgress(true, job.message || "Fetching YouTube...", job.percent || 15);
    });
    assignTrackToSlot(slot, result.track);
    await refreshLibrary();
    showProgress(false);
    showToast(`Fetched Track ${slot.toUpperCase()}: ${result.track.title}`);
  } catch (err) {
    showProgress(false);
    showToast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Auto-Mashup & Render
// ---------------------------------------------------------------------------
async function runAutoMashup(showToast) {
  if (!state.slotA || !state.slotB) return;
  stopPlayback();
  try {
    showProgress(true, "Starting Auto-Mashup pipeline...", 4);
    const { job_id } = await apiJson("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        track_a_id: state.slotA.track_id,
        track_b_id: state.slotB.track_id,
        quality: state.quality,
      }),
    });
    const result = await pollJob(job_id, (job) => {
      showProgress(true, job.message || "Processing...", job.percent || 10);
    });
    state.slotA = result.track_a;
    state.slotB = result.track_b;
    state.analysisA = result.analysis_a;
    state.analysisB = result.analysis_b;
    state.recommendation = result.recommendation;
    state.settings = structuredClone(result.recommendation.recommended.settings);
    state.isFallbackMode = false;

    renderTrackCard("a");
    renderTrackCard("b");
    renderCompatibility(result.recommendation.recommended);
    syncControlsFromSettings();
    await loadRenderStems(result.render);
    await refreshLibrary();
    showProgress(false);
    showToast("Auto-Mashup ready! Tap Play or audition a 4-bar loop.");
  } catch (err) {
    showProgress(false);
    showToast(err.message);
  }
}

function renderCompatibility(plan) {
  const box = $("ms-compat-box");
  box.classList.remove("hidden");
  $("ms-score-val").textContent = String(plan.compatibility_score);

  const vocTitle = plan.vocal_track_id === state.slotA?.track_id ? state.slotA.title : state.slotB?.title;
  const beatTitle = plan.beat_track_id === state.slotA?.track_id ? state.slotA.title : state.slotB?.title;
  $("ms-pairing-summary").textContent = `🎤 ${vocTitle}  over  🥁 ${beatTitle}  (${plan.settings.target_bpm} BPM · ${plan.resulting_vocal_key} / ${plan.resulting_beat_key})`;

  const notes = [...(plan.warnings || []).map((w) => `⚠ ${w}`), ...(plan.notes || [])];
  $("ms-pairing-notes").textContent = notes.join("  •  ");
  updateAutoButton();
}

async function swapRoles(showToast) {
  if (!state.recommendation || !state.settings) return;
  const rec = state.recommendation;
  const curVoc = state.settings.vocal_track_id;
  const nextPlan = curVoc === rec.recommended.vocal_track_id ? rec.alternate : rec.recommended;
  state.settings = structuredClone(nextPlan.settings);
  renderCompatibility(nextPlan);
  syncControlsFromSettings();
  await applyDspRender(showToast);
}

async function applyDspRender(showToast) {
  if (!state.settings || !state.online) return;
  stopPlayback();
  try {
    showProgress(true, "Warping beat grid & applying Rubber Band DSP...", 65);
    const render = await apiJson("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: state.settings }),
    });
    await loadRenderStems(render);
    showProgress(false);
    showToast("DSP changes applied!");
  } catch (err) {
    showProgress(false);
    showToast(err.message);
  }
}

async function exportMashup(format, showToast) {
  if (!state.settings || !state.online) {
    showToast("Export requires the audio engine to be connected.");
    return;
  }
  try {
    showProgress(true, `Mastering ${format.toUpperCase()} (-14 LUFS)...`, 80);
    const res = await fetch(`${state.apiBase}/api/export`, {
      method: "POST",
      headers: buildAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ settings: state.settings, format }),
    });
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(errTxt || `Export failed (${res.status})`);
    }
    const blob = await res.blob();
    let filename = `Mashup.${format}`;
    const disp = res.headers.get("content-disposition") || "";
    const m = disp.match(/filename="?([^"]+)"?/i);
    if (m) filename = m[1];

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showProgress(false);
    showToast(`Exported ${filename}`);
  } catch (err) {
    showProgress(false);
    showToast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Web Audio Dual-Stem Engine + Canvas Waveform
// ---------------------------------------------------------------------------
function ensureAudioCtx() {
  if (!state.audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new Ctx();
  }
  if (state.audioCtx.state === "suspended") {
    state.audioCtx.resume();
  }
  return state.audioCtx;
}

async function fetchDecodeAudio(url) {
  const ctx = ensureAudioCtx();
  const res = await fetch(buildMediaUrl(url), {
    headers: buildAuthHeaders(),
  });
  if (!res.ok) throw new Error(`Failed loading stem audio (${res.status})`);
  const buf = await res.arrayBuffer();
  return await ctx.decodeAudioData(buf);
}

function computePeaksFromBuffer(audioBuf, bins = 600) {
  const ch = audioBuf.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / bins));
  const peaks = [];
  let maxVal = 1e-6;
  for (let i = 0; i < bins; i++) {
    const s = i * step;
    const e = Math.min(ch.length, s + step);
    let p = 0;
    for (let j = s; j < e; j++) {
      const v = Math.abs(ch[j]);
      if (v > p) p = v;
    }
    peaks.push(p);
    if (p > maxVal) maxVal = p;
  }
  return peaks.map((v) => v / maxVal);
}

async function loadRenderStems(renderInfo) {
  state.render = renderInfo;
  const [vocBuf, beatBuf] = await Promise.all([
    fetchDecodeAudio(renderInfo.aligned_vocal_url),
    fetchDecodeAudio(renderInfo.aligned_beat_url),
  ]);
  state.vocBuffer = vocBuf;
  state.beatBuffer = beatBuf;
  state.peaksVoc = computePeaksFromBuffer(vocBuf, 700);
  state.peaksBeat = computePeaksFromBuffer(beatBuf, 700);
  state.playOffsetSec = 0;
  $("ms-deck-section").classList.remove("hidden");
  updateTimeReadout();
  drawWaveform();
}

function getDurationSec() {
  if (state.vocBuffer && state.beatBuffer) {
    return Math.min(state.vocBuffer.duration, state.beatBuffer.duration);
  }
  return state.render?.duration_sec || 0;
}

function updateLiveMixParams() {
  if (!state.audioCtx || !state.vocGainNode || !state.beatGainNode || !state.settings) return;
  const now = state.audioCtx.currentTime;

  const vocEffectiveMute = state.vocMute || (state.beatSolo && !state.vocSolo);
  const beatEffectiveMute = state.beatMute || (state.vocSolo && !state.beatSolo);

  const vocGain = vocEffectiveMute ? 0 : dbToGain(state.settings.vocal_gain_db);
  const duckReduce = state.settings.ducking_amount * 0.25;
  const beatGain = beatEffectiveMute ? 0 : dbToGain(state.settings.beat_gain_db) * (1 - duckReduce * 0.5);

  state.vocGainNode.gain.setTargetAtTime(vocGain, now, 0.02);
  state.beatGainNode.gain.setTargetAtTime(beatGain, now, 0.02);

  if (state.pocketEqNode) {
    state.pocketEqNode.gain.setTargetAtTime(-5.0 * state.settings.vocal_pocket_eq, now, 0.03);
  }
  if (state.reverbSendNode) {
    state.reverbSendNode.gain.setTargetAtTime(0.28 * state.settings.reverb_amount, now, 0.03);
  }
}

function stopPlayback(resetOffset = false) {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.playing && state.audioCtx) {
    state.playOffsetSec = Math.max(0, getCurrentPlayheadSec());
  }
  try {
    state.vocSource?.stop();
  } catch {}
  try {
    state.beatSource?.stop();
  } catch {}
  state.vocSource = null;
  state.beatSource = null;
  state.playing = false;
  if (resetOffset) state.playOffsetSec = 0;
  $("ms-play-btn").textContent = "▶ Play";
  updateTimeReadout();
  drawWaveform();
}

function getCurrentPlayheadSec() {
  if (!state.playing || !state.audioCtx) return state.playOffsetSec;
  const elapsed = state.audioCtx.currentTime - state.playStartedAt;
  let pos = state.playOffsetSec + elapsed;
  const dur = getDurationSec();
  if (state.loopBars > 0 && state.settings) {
    const barSec = 240.0 / (state.settings.target_bpm || 120);
    const loopLen = state.loopBars * barSec;
    if (loopLen > 0.2) {
      pos = state.loopStartSec + ((pos - state.loopStartSec) % loopLen);
    }
  }
  return Math.min(dur, Math.max(0, pos));
}

function startPlayback() {
  if (!state.vocBuffer || !state.beatBuffer || !state.settings) return;
  const ctx = ensureAudioCtx();
  stopPlayback(false);

  const dur = getDurationSec();
  if (state.playOffsetSec >= dur - 0.1) state.playOffsetSec = 0;

  const vocSrc = ctx.createBufferSource();
  vocSrc.buffer = state.vocBuffer;
  const beatSrc = ctx.createBufferSource();
  beatSrc.buffer = state.beatBuffer;

  const vocGain = ctx.createGain();
  const beatGain = ctx.createGain();

  const eq = ctx.createBiquadFilter();
  eq.type = "peaking";
  eq.frequency.value = 2200;
  eq.Q.value = 0.9;

  const delay = ctx.createDelay(0.5);
  delay.delayTime.value = 0.065;
  const revGain = ctx.createGain();

  vocSrc.connect(vocGain);
  vocGain.connect(ctx.destination);
  vocGain.connect(delay);
  delay.connect(revGain);
  revGain.connect(ctx.destination);

  beatSrc.connect(eq);
  eq.connect(beatGain);
  beatGain.connect(ctx.destination);

  state.vocSource = vocSrc;
  state.beatSource = beatSrc;
  state.vocGainNode = vocGain;
  state.beatGainNode = beatGain;
  state.pocketEqNode = eq;
  state.reverbSendNode = revGain;
  updateLiveMixParams();

  const offsetBeats = Number(state.settings.offset_beats || 0);
  const bpm = Number(state.settings.target_bpm || 120);
  const offsetSec = offsetBeats * (60.0 / bpm);

  const t0 = ctx.currentTime + 0.04;
  const pos = state.playOffsetSec;
  const vocPos = pos - offsetSec;

  if (vocPos >= 0) {
    if (vocPos < state.vocBuffer.duration) {
      vocSrc.start(t0, vocPos);
    }
  } else {
    vocSrc.start(t0 + Math.abs(vocPos), 0);
  }
  beatSrc.start(t0, pos);

  state.playStartedAt = t0;
  state.playing = true;
  $("ms-play-btn").textContent = "⏸ Pause";

  const tick = () => {
    if (!state.playing) return;
    const cur = getCurrentPlayheadSec();
    if (state.loopBars > 0) {
      const barSec = 240.0 / bpm;
      const loopEnd = state.loopStartSec + state.loopBars * barSec;
      const elapsed = ctx.currentTime - state.playStartedAt;
      if (state.playOffsetSec + elapsed >= loopEnd) {
        state.playOffsetSec = state.loopStartSec;
        startPlayback();
        return;
      }
    } else if (cur >= dur - 0.05) {
      stopPlayback(true);
      return;
    }
    updateTimeReadout();
    drawWaveform();
    state.rafId = requestAnimationFrame(tick);
  };
  state.rafId = requestAnimationFrame(tick);
}

function updateTimeReadout() {
  const cur = getCurrentPlayheadSec();
  const dur = getDurationSec();
  const bpm = Number(state.settings?.target_bpm || 120);
  const bar = Math.floor(cur / (240.0 / bpm)) + 1;
  $("ms-time-readout").textContent = `${fmtTime(cur)} / ${fmtTime(dur)} · Bar ${bar}`;
}

function drawWaveform() {
  const canvas = $("ms-wave-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = "#0b0e14";
  ctx.fillRect(0, 0, w, h);

  const dur = getDurationSec();
  const bpm = Number(state.settings?.target_bpm || 120);

  if (dur > 0 && bpm > 0) {
    const barSec = 240.0 / bpm;
    for (let t = 0, bar = 0; t < dur; t += barSec, bar++) {
      const x = (t / dur) * w;
      ctx.strokeStyle = bar % 4 === 0 ? "rgba(148, 163, 184, 0.34)" : "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = bar % 4 === 0 ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }

  if (state.loopBars > 0 && dur > 0) {
    const barSec = 240.0 / bpm;
    const x0 = (state.loopStartSec / dur) * w;
    const x1 = ((state.loopStartSec + state.loopBars * barSec) / dur) * w;
    ctx.fillStyle = "rgba(245, 158, 11, 0.12)";
    ctx.fillRect(x0, 0, Math.max(4, x1 - x0), h);
  }

  const drawRow = (peaks, midY, maxAmp, color, offsetShiftPx = 0) => {
    if (!peaks.length) return;
    ctx.fillStyle = color;
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const x = i * barW + offsetShiftPx;
      if (x < -barW || x > w) continue;
      const amp = Math.max(1.5, peaks[i] * maxAmp);
      ctx.fillRect(x, midY - amp, Math.max(1, barW - 0.5), amp * 2);
    }
  };

  const offsetSec = Number(state.settings?.offset_beats || 0) * (60.0 / bpm);
  const shiftPx = dur > 0 ? (offsetSec / dur) * w : 0;

  drawRow(state.peaksVoc, h * 0.28, h * 0.22, "rgba(245, 158, 11, 0.85)", shiftPx);
  drawRow(state.peaksBeat, h * 0.74, h * 0.22, "rgba(56, 189, 248, 0.85)", 0);

  ctx.strokeStyle = "rgba(43, 53, 72, 0.8)";
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w, h * 0.5);
  ctx.stroke();

  if (dur > 0) {
    const px = (getCurrentPlayheadSec() / dur) * w;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// Controls Sync & Event Binding
// ---------------------------------------------------------------------------
function syncControlsFromSettings() {
  const s = state.settings;
  if (!s) return;
  $("ms-offset-val").textContent = `${Number(s.offset_beats).toFixed(2)} beats`;
  $("ms-voc-gain").value = s.vocal_gain_db;
  $("ms-voc-gain-val").textContent = `${Number(s.vocal_gain_db).toFixed(1)} dB`;
  $("ms-beat-gain").value = s.beat_gain_db;
  $("ms-beat-gain-val").textContent = `${Number(s.beat_gain_db).toFixed(1)} dB`;
  $("ms-pocket-eq").value = s.vocal_pocket_eq;
  $("ms-pocket-val").textContent = `${Math.round(s.vocal_pocket_eq * 100)}%`;
  $("ms-ducking").value = s.ducking_amount;
  $("ms-duck-val").textContent = `${Math.round(s.ducking_amount * 100)}%`;
  $("ms-reverb").value = s.reverb_amount;
  $("ms-rev-val").textContent = `${Math.round(s.reverb_amount * 100)}%`;

  $("ms-bpm-slider").value = s.target_bpm;
  $("ms-bpm-val").textContent = `${Number(s.target_bpm).toFixed(1)}`;
  $("ms-voc-pitch").value = s.vocal_pitch_st;
  $("ms-voc-pitch-val").textContent = `${s.vocal_pitch_st >= 0 ? "+" : ""}${s.vocal_pitch_st} st`;
  $("ms-beat-pitch").value = s.beat_pitch_st;
  $("ms-beat-pitch-val").textContent = `${s.beat_pitch_st >= 0 ? "+" : ""}${s.beat_pitch_st} st`;
  $("ms-formant-lock").checked = Boolean(s.formant_lock);
  $("ms-skip-voc-intro").checked = Boolean(s.skip_intro_vocal);
  $("ms-skip-beat-intro").checked = Boolean(s.skip_intro_beat);
  $("ms-voc-bar").value = s.vocal_start_bar;
  $("ms-beat-bar").value = s.beat_start_bar;

  document.querySelectorAll(".ms-mult-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.mult) === Number(s.vocal_tempo_mult));
  });
}

function setupDropzone(slot, showToast) {
  const drop = $(`ms-${slot}-drop`);
  const fileIn = $(`ms-${slot}-file`);
  drop.addEventListener("click", () => fileIn.click());
  drop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileIn.click();
    }
  });
  fileIn.addEventListener("change", () => {
    if (fileIn.files?.[0]) handleUpload(slot, fileIn.files[0], showToast);
    fileIn.value = "";
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("dragover");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("dragover"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f) handleUpload(slot, f, showToast);
  });

  $(`ms-${slot}-yt-btn`).addEventListener("click", () => handleYouTubeFetch(slot, showToast));
  $(`ms-${slot}-yt`).addEventListener("keydown", (e) => {
    if (e.key === "Enter") handleYouTubeFetch(slot, showToast);
  });
  $(`ms-${slot}-pick`).addEventListener("click", () => {
    $("ms-library-drawer").classList.remove("hidden");
  });
}

async function loadFallbackAudioFile(role, file, showToast) {
  if (!file) return;
  try {
    const ctx = ensureAudioCtx();
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    if (role === "vocal") {
      state.vocBuffer = buf;
      state.peaksVoc = computePeaksFromBuffer(buf, 700);
    } else {
      state.beatBuffer = buf;
      state.peaksBeat = computePeaksFromBuffer(buf, 700);
    }
    if (!state.settings) {
      state.settings = {
        target_bpm: 120,
        vocal_tempo_mult: 1,
        vocal_pitch_st: 0,
        beat_pitch_st: 0,
        formant_lock: true,
        skip_intro_vocal: false,
        skip_intro_beat: false,
        vocal_start_bar: 0,
        beat_start_bar: 0,
        offset_beats: 0,
        vocal_gain_db: 0,
        beat_gain_db: 0,
        vocal_pocket_eq: 0.5,
        ducking_amount: 0.2,
        reverb_amount: 0.1,
        quality: "draft",
      };
      syncControlsFromSettings();
    }
    if (state.vocBuffer && state.beatBuffer) {
      state.isFallbackMode = true;
      $("ms-deck-section").classList.remove("hidden");
      updateTimeReadout();
      drawWaveform();
      showToast("Browser fallback stems loaded! Tap Play to mix.");
    } else {
      showToast(`Loaded fallback ${role}; load the other stem to play.`);
    }
  } catch (err) {
    showToast(`Could not decode ${file.name}: ${err.message}`);
  }
}

export function initMashupStudio(showToast) {
  setupDropzone("a", showToast);
  setupDropzone("b", showToast);

  if (localStorage.getItem(LS_ENGINE_URL)) {
    $("ms-remote-input").value = localStorage.getItem(LS_ENGINE_URL);
  }

  $("ms-reconnect-btn").addEventListener("click", () => checkEngineHealth(showToast));

  $("ms-remote-connect-btn").addEventListener("click", async () => {
    const parsed = parseRemoteConnectInput($("ms-remote-input").value);
    if (!parsed) {
      showToast("Paste your Phone Link or https://...trycloudflare.com URL.");
      return;
    }
    localStorage.setItem(LS_ENGINE_URL, parsed.base);
    if (parsed.token) {
      localStorage.setItem(LS_ENGINE_TOKEN, parsed.token);
    }
    state.apiBase = parsed.base;
    state.apiToken = parsed.token || localStorage.getItem(LS_ENGINE_TOKEN) || "";
    const ok = await checkEngineHealth(showToast);
    if (ok) showToast("Connected to remote PC audio engine!");
  });

  $("ms-remote-reset-btn").addEventListener("click", async () => {
    localStorage.removeItem(LS_ENGINE_URL);
    localStorage.removeItem(LS_ENGINE_TOKEN);
    const cfg = getApiConfig();
    state.apiBase = cfg.base;
    state.apiToken = cfg.token;
    $("ms-remote-input").value = "";
    await checkEngineHealth(showToast);
  });

  $("ms-phone-btn").addEventListener("click", () => openPhonePanel(showToast, false));
  $("ms-phone-close").addEventListener("click", () => $("ms-phone-panel").classList.add("hidden"));
  $("ms-phone-restart-btn").addEventListener("click", () => openPhonePanel(showToast, true));
  $("ms-phone-copy-btn").addEventListener("click", async () => {
    const url = $("ms-phone-url-input").value;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Copied 1-tap Phone Link!");
    } catch {
      $("ms-phone-url-input").select();
      showToast("Select and copy the Phone Link.");
    }
  });

  $("ms-qual-draft").addEventListener("click", () => {
    state.quality = "draft";
    $("ms-qual-draft").classList.add("active");
    $("ms-qual-hq").classList.remove("active");
    if (state.settings) state.settings.quality = "draft";
    renderLibraryDrawer();
  });

  $("ms-qual-hq").addEventListener("click", () => {
    state.quality = "hq";
    $("ms-qual-hq").classList.add("active");
    $("ms-qual-draft").classList.remove("active");
    if (state.settings) state.settings.quality = "hq";
    renderLibraryDrawer();
  });

  $("ms-library-toggle").addEventListener("click", () => {
    $("ms-library-drawer").classList.toggle("hidden");
  });
  $("ms-library-close").addEventListener("click", () => {
    $("ms-library-drawer").classList.add("hidden");
  });

  $("ms-fallback-load-btn").addEventListener("click", () => {
    $("ms-fallback-panel").classList.remove("hidden");
  });
  $("ms-fallback-close").addEventListener("click", () => {
    $("ms-fallback-panel").classList.add("hidden");
  });
  $("ms-fb-vocal-file").addEventListener("change", (e) => loadFallbackAudioFile("vocal", e.target.files?.[0], showToast));
  $("ms-fb-beat-file").addEventListener("change", (e) => loadFallbackAudioFile("beat", e.target.files?.[0], showToast));

  $("ms-auto-btn").addEventListener("click", () => runAutoMashup(showToast));
  $("ms-swap-btn").addEventListener("click", () => swapRoles(showToast));
  $("ms-apply-dsp-btn").addEventListener("click", () => applyDspRender(showToast));

  $("ms-play-btn").addEventListener("click", () => {
    if (state.playing) stopPlayback(false);
    else startPlayback();
  });
  $("ms-stop-btn").addEventListener("click", () => stopPlayback(true));

  const toggleLoop = (bars) => {
    const bpm = Number(state.settings?.target_bpm || 120);
    const barSec = 240.0 / bpm;
    if (state.loopBars === bars) {
      state.loopBars = 0;
    } else {
      state.loopBars = bars;
      const cur = getCurrentPlayheadSec();
      state.loopStartSec = Math.floor(cur / barSec) * barSec;
    }
    $("ms-loop4-btn").classList.toggle("active-toggle", state.loopBars === 4);
    $("ms-loop8-btn").classList.toggle("active-toggle", state.loopBars === 8);
    drawWaveform();
  };
  $("ms-loop4-btn").addEventListener("click", () => toggleLoop(4));
  $("ms-loop8-btn").addEventListener("click", () => toggleLoop(8));

  $("ms-wave-canvas").addEventListener("pointerdown", (e) => {
    const dur = getDurationSec();
    if (!dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const wasPlaying = state.playing;
    if (wasPlaying) stopPlayback(false);
    state.playOffsetSec = frac * dur;
    if (state.loopBars > 0) {
      const barSec = 240.0 / Number(state.settings?.target_bpm || 120);
      state.loopStartSec = Math.floor(state.playOffsetSec / barSec) * barSec;
    }
    updateTimeReadout();
    drawWaveform();
    if (wasPlaying) startPlayback();
  });

  document.querySelectorAll(".ms-nudge").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.settings) return;
      if (btn.dataset.reset) state.settings.offset_beats = 0;
      else state.settings.offset_beats = Number(state.settings.offset_beats || 0) + Number(btn.dataset.delta);
      syncControlsFromSettings();
      drawWaveform();
      if (state.playing) startPlayback();
    });
  });

  const bindRange = (id, key, labelId, fmt) => {
    $(id).addEventListener("input", (e) => {
      if (!state.settings) return;
      const val = Number(e.target.value);
      state.settings[key] = val;
      $(labelId).textContent = fmt(val);
      updateLiveMixParams();
    });
  };
  bindRange("ms-voc-gain", "vocal_gain_db", "ms-voc-gain-val", (v) => `${v.toFixed(1)} dB`);
  bindRange("ms-beat-gain", "beat_gain_db", "ms-beat-gain-val", (v) => `${v.toFixed(1)} dB`);
  bindRange("ms-pocket-eq", "vocal_pocket_eq", "ms-pocket-val", (v) => `${Math.round(v * 100)}%`);
  bindRange("ms-ducking", "ducking_amount", "ms-duck-val", (v) => `${Math.round(v * 100)}%`);
  bindRange("ms-reverb", "reverb_amount", "ms-rev-val", (v) => `${Math.round(v * 100)}%`);

  const bindMuteSolo = (id, prop) => {
    $(id).addEventListener("click", () => {
      state[prop] = !state[prop];
      $(id).classList.toggle("active-toggle", state[prop]);
      updateLiveMixParams();
    });
  };
  bindMuteSolo("ms-voc-mute", "vocMute");
  bindMuteSolo("ms-voc-solo", "vocSolo");
  bindMuteSolo("ms-beat-mute", "beatMute");
  bindMuteSolo("ms-beat-solo", "beatSolo");

  $("ms-bpm-slider").addEventListener("input", (e) => {
    if (!state.settings) return;
    state.settings.target_bpm = Number(e.target.value);
    $("ms-bpm-val").textContent = state.settings.target_bpm.toFixed(1);
  });
  $("ms-voc-pitch").addEventListener("input", (e) => {
    if (!state.settings) return;
    state.settings.vocal_pitch_st = Number(e.target.value);
    const v = state.settings.vocal_pitch_st;
    $("ms-voc-pitch-val").textContent = `${v >= 0 ? "+" : ""}${v} st`;
  });
  $("ms-beat-pitch").addEventListener("input", (e) => {
    if (!state.settings) return;
    state.settings.beat_pitch_st = Number(e.target.value);
    const v = state.settings.beat_pitch_st;
    $("ms-beat-pitch-val").textContent = `${v >= 0 ? "+" : ""}${v} st`;
  });
  document.querySelectorAll(".ms-mult-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.settings) return;
      state.settings.vocal_tempo_mult = Number(btn.dataset.mult);
      syncControlsFromSettings();
    });
  });
  $("ms-formant-lock").addEventListener("change", (e) => {
    if (state.settings) state.settings.formant_lock = e.target.checked;
  });
  $("ms-skip-voc-intro").addEventListener("change", (e) => {
    if (state.settings) state.settings.skip_intro_vocal = e.target.checked;
  });
  $("ms-skip-beat-intro").addEventListener("change", (e) => {
    if (state.settings) state.settings.skip_intro_beat = e.target.checked;
  });
  $("ms-voc-bar").addEventListener("change", (e) => {
    if (state.settings) state.settings.vocal_start_bar = Math.max(0, Number(e.target.value) || 0);
  });
  $("ms-beat-bar").addEventListener("change", (e) => {
    if (state.settings) state.settings.beat_start_bar = Math.max(0, Number(e.target.value) || 0);
  });

  $("ms-export-mp3").addEventListener("click", () => exportMashup("mp3", showToast));
  $("ms-export-wav").addEventListener("click", () => exportMashup("wav", showToast));

  $("ms-save-recipe").addEventListener("click", () => {
    if (!state.settings) return;
    const blob = new Blob([JSON.stringify(state.settings, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mashup_recipe.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });

  $("ms-load-recipe").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      state.settings = { ...(state.settings || {}), ...parsed };
      syncControlsFromSettings();
      if (state.online && state.settings.vocal_track_id && state.settings.beat_track_id) {
        await applyDspRender(showToast);
      } else {
        updateLiveMixParams();
        showToast("Recipe loaded.");
      }
    } catch (err) {
      showToast(`Invalid recipe JSON: ${err.message}`);
    } finally {
      e.target.value = "";
    }
  });

  checkEngineHealth(false);
}
