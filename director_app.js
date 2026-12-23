// Director Studio Application Controller
// Connects private vault Scene Library + Plans (reusing bp_github.js), 3D Viewport & Audio Timeline.

import { mountSiteNav } from "./site_nav.js?v=20261223_1128";
import {
  GitHubSyncClient,
  parseGitHubSetupHash,
} from "./bp_github.js?v=20261223_1128";
import { renderQrSvg } from "./qr_svg.js?v=20261223_1128";
import { DirectorViewport, decodeDcsceneBinary, evaluateShotAtTime } from "./director_viewport.js?v=20261223_1128";
import { DirectorAudioTimeline } from "./director_audio.js?v=20261223_1128";

const CATALOG_VERSION_PARAM = "20261223_1128";
const WORKSPACE_LOCAL_KEY = "ds_last_workspace_v1";
const WORKSPACE_VAULT_PATH = "director/workspace.json";
const LAYOUT_LOCAL_KEY = "ds_layout_v1";
const PERF_LOCAL_KEY = "ds_perf_v1";
const DEFAULT_LAYOUT = { inspW: 340, tlH: 218, kfListH: 155 };
const CUE_COLORS = ["#38bdf8", "#f472b6", "#34d399", "#fbbf24", "#c084fc", "#fb7185"];
const FX_TAGS = [
  { id: "bloom_swell", label: "Bloom Swell" },
  { id: "fov_punch", label: "FOV Punch" },
  { id: "slow_mo", label: "Slow-Mo 0.35x" },
  { id: "speed_ramp", label: "Speed Ramp" },
  { id: "exposure_lift", label: "Exposure Lift" },
  { id: "dusk_mood", label: "Dusk / Night" },
  { id: "fog_shift", label: "Fog Shift" },
  { id: "whip_pan", label: "Whip Pan" },
  { id: "dutch_roll", label: "Dutch Roll" },
  { id: "orbit_subject", label: "Orbit Subject" },
];

const $ = (id) => document.getElementById(id);

mountSiteNav("director", $("ds-app-root"));

const gh = new GitHubSyncClient();
let viewport = null;
let audioTl = null;

const state = {
  libraryScenes: [],
  planFiles: [],
  scene: null,
  scenePath: "",
  planPath: "",
  resumeTarget: null,
  activeZoneIdx: -1,
  planName: "Untitled_Plan",
  fps: 60,
  durationSec: 30,
  globalPrompt: "",
  audioMeta: { fileName: "", durationSec: 30, bpm: 0, songStartSec: 0, beats: [], cueGroups: [] },
  keyframes: [],
  selectedKfId: null,
  currentTimeSec: 0,
  lastMatchedHits: [],
  inspectedHit: null,
  lastPerf: null,
  perfPrefs: { quality: "auto", showLabels: true },
};

let toastTimer = null;
function toast(msg, ms = 2800) {
  const el = $("ds-toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

function slugify(s) {
  return String(s || "plan").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "plan";
}

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(2).padStart(5, "0");
  return `${m}:${r}`;
}

function getSceneInstanceCount(scene) {
  if (!scene) return 0;
  if (typeof scene.instanceCount === "number") return scene.instanceCount;
  if (scene.binaryInstances) return scene.binaryInstances.count || 0;
  return (scene.instances || []).length;
}

async function decompressSceneBytes(bytes) {
  const isGz = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  let raw = bytes;
  if (isGz && typeof DecompressionStream !== "undefined") {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  if (raw.length >= 4 && raw[0] === 0x44 && raw[1] === 0x43 && raw[2] === 0x53 && raw[3] === 0x43) {
    return decodeDcsceneBinary(raw);
  }
  return JSON.parse(new TextDecoder().decode(raw));
}

function handleSetupHash() {
  const parsed = parseGitHubSetupHash(window.location.hash);
  if (parsed) {
    gh.configure(parsed);
    history.replaceState(null, "", window.location.pathname + window.location.search);
    toast(`Vault connected: ${parsed.repo}`);
  }
}

function readLocalWorkspace() {
  try {
    const raw = localStorage.getItem(WORKSPACE_LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalWorkspace(entry) {
  try {
    if (!entry) return;
    localStorage.setItem(WORKSPACE_LOCAL_KEY, JSON.stringify(entry));
  } catch { }
}

function persistWorkspace(patch) {
  const prev = readLocalWorkspace() || {};
  const entry = {
    planPath: patch.planPath ?? prev.planPath ?? "",
    planName: patch.planName ?? prev.planName ?? "",
    scenePath: patch.scenePath ?? prev.scenePath ?? "",
    sceneName: patch.sceneName ?? prev.sceneName ?? "",
    zoneIdx: typeof patch.zoneIdx === "number" ? patch.zoneIdx : (typeof prev.zoneIdx === "number" ? prev.zoneIdx : -1),
    updatedAt: new Date().toISOString(),
  };
  writeLocalWorkspace(entry);
  state.resumeTarget = entry;
  updateResumeButton();
  if (gh.isConfigured()) {
    const bytes = new TextEncoder().encode(JSON.stringify(entry, null, 2));
    gh.putFile(WORKSPACE_VAULT_PATH, bytes, "Update director workspace pointer").catch(() => {});
  }
}

function updateResumeButton() {
  const btn = $("ds-resume-btn");
  if (!btn) return;
  const target = state.resumeTarget;
  if (!target || (!target.planPath && !target.scenePath)) {
    btn.classList.add("hidden");
    return;
  }
  const samePlan = (target.planPath || "") === (state.planPath || "");
  const sameScene = (target.scenePath || "") === (state.scenePath || "");
  if (samePlan && sameScene && (state.planPath || state.scenePath)) {
    btn.classList.add("hidden");
    return;
  }
  const rawLabel = target.planName || target.sceneName || (target.planPath ? target.planPath.split("/").pop().replace(/\.dcplan\.json$/i, "") : "Latest");
  const shortLabel = rawLabel.length > 22 ? rawLabel.slice(0, 21) + "…" : rawLabel;
  btn.textContent = `↩ Resume: ${shortLabel}`;
  btn.title = `Resume latest project${target.planName ? ` · Plan: ${target.planName}` : ""}${target.sceneName ? ` · Scene: ${target.sceneName}` : ""}`;
  btn.classList.remove("hidden");
}

function updateSyncBadge() {
  const btn = $("ds-sync-btn");
  const configured = gh.isConfigured();
  btn.textContent = configured ? `☁️ ${gh.repo.split("/")[1] || "Vault"}` : "☁️ Connect Vault";
  btn.classList.toggle("ds-btn-connect-cta", !configured);
  $("ds-gh-repo").value = gh.repo || "";
  $("ds-gh-token").value = gh.token || "";
  $("ds-gh-branch").value = gh.branch || "";
  $("ds-gh-disconnect-btn")?.classList.toggle("hidden", !configured);

  const pairBox = $("ds-gh-pair-box");
  const qrEl = $("ds-gh-qr");
  const shareBtn = $("ds-gh-share-btn");
  if (configured) {
    pairBox?.classList.remove("hidden");
    shareBtn?.classList.toggle("hidden", typeof navigator.share !== "function");
    if (qrEl) {
      const url = gh.buildPairingUrl();
      try {
        qrEl.innerHTML = url ? renderQrSvg(url, { size: 176 }) : "";
      } catch (err) {
        qrEl.textContent = `QR unavailable: ${err.message}`;
      }
    }
  } else {
    pairBox?.classList.add("hidden");
    if (qrEl) qrEl.innerHTML = "";
  }
}

function resolveResumeTarget(cloudWs, localWs) {
  const isValid = (ws) => {
    if (!ws || typeof ws !== "object") return false;
    const planOk = Boolean(ws.planPath && state.planFiles.includes(ws.planPath));
    const sceneOk = Boolean(ws.scenePath && state.libraryScenes.some((s) => s.path === ws.scenePath));
    return planOk || sceneOk;
  };
  const candidates = [cloudWs, localWs].filter(isValid);
  if (candidates.length > 0) {
    candidates.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    const best = candidates[0];
    return {
      planPath: state.planFiles.includes(best.planPath) ? best.planPath : "",
      planName: best.planName || "",
      scenePath: state.libraryScenes.some((s) => s.path === best.scenePath) ? best.scenePath : "",
      sceneName: best.sceneName || "",
      zoneIdx: typeof best.zoneIdx === "number" ? best.zoneIdx : -1,
      updatedAt: best.updatedAt || "",
    };
  }
  if (state.planFiles.length > 0) {
    const p = state.planFiles[0];
    return {
      planPath: p,
      planName: p.split("/").pop().replace(/\.dcplan\.json$/i, ""),
      scenePath: "",
      sceneName: "",
      zoneIdx: -1,
      updatedAt: "",
    };
  }
  if (state.libraryScenes.length > 0) {
    const s = state.libraryScenes[0];
    return {
      planPath: "",
      planName: "",
      scenePath: s.path,
      sceneName: s.sessionName || "",
      zoneIdx: -1,
      updatedAt: s.scannedAt || "",
    };
  }
  return null;
}

async function refreshVaultLibrary() {
  if (!gh.isConfigured()) return false;
  try {
    await gh.ping();
    await gh.fetchTree();
    state.libraryScenes = [];
    state.planFiles = [];

    // Load director/library/index.json
    const idxBytes = await gh.readBlobBytes("director/library/index.json");
    if (idxBytes) {
      const idx = JSON.parse(new TextDecoder().decode(idxBytes));
      state.libraryScenes = Array.isArray(idx?.scenes) ? idx.scenes : [];
    }
    // Scan director/plans/*.dcplan.json from cached sha keys
    for (const key of gh.shaCache.keys()) {
      if (key.startsWith("director/plans/") && key.endsWith(".dcplan.json")) {
        state.planFiles.push(key);
      }
    }
    state.planFiles.sort();

    // Load synced director/workspace.json if present
    let cloudWs = null;
    if (gh.shaCache.has(WORKSPACE_VAULT_PATH)) {
      try {
        const wsBytes = await gh.readBlobBytes(WORKSPACE_VAULT_PATH);
        if (wsBytes) cloudWs = JSON.parse(new TextDecoder().decode(wsBytes));
      } catch { }
    }
    state.resumeTarget = resolveResumeTarget(cloudWs, readLocalWorkspace());

    populateSceneDropdown();
    populatePlanDropdown();
    updateResumeButton();
    $("ds-gh-status").textContent = `Connected to ${gh.repo} (${state.libraryScenes.length} scene(s), ${state.planFiles.length} plan(s)).`;
    updateSyncBadge();
    return true;
  } catch (err) {
    $("ds-gh-status").textContent = `Sync error: ${err.message}`;
    toast(`Vault error: ${err.message}`, 4000);
    return false;
  }
}

function populateSceneDropdown() {
  const sel = $("ds-scene-select");
  sel.innerHTML = "";
  const ph = document.createElement("option");
  ph.value = "";
  ph.textContent = state.libraryScenes.length ? "Pick Scanned Scene…" : "No scenes in vault yet";
  sel.appendChild(ph);
  for (const sc of state.libraryScenes) {
    const opt = document.createElement("option");
    opt.value = sc.path;
    const kb = Math.round((sc.gzipBytes || 0) / 1024);
    opt.textContent = `${sc.sessionName} (${sc.instanceCount} pcs, ${kb} KB)`;
    sel.appendChild(opt);
  }
}

function populatePlanDropdown() {
  const sel = $("ds-plan-select");
  sel.innerHTML = `<option value="">Open Plan…</option>`;
  for (const p of state.planFiles) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p.split("/").pop().replace(/\.dcplan\.json$/i, "");
    sel.appendChild(opt);
  }
}

function applyLoadedScene(scene) {
  state.scene = scene;
  state.activeZoneIdx = -1;

  const instCount = getSceneInstanceCount(scene);
  const zSel = $("ds-zone-select");
  zSel.innerHTML = `<option value="-1">All Zones (${instCount.toLocaleString()})</option>`;
  (scene.zones || []).forEach((z, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = `${z.name} (${z.count.toLocaleString()})`;
    zSel.appendChild(opt);
  });

  const lSel = $("ds-landmark-select");
  lSel.innerHTML = `<option value="">Jump to Landmark…</option>`;
  (scene.landmarks || []).forEach((lm, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = `${lm.name} [${lm.kind}]`;
    lSel.appendChild(opt);
  });

  $("ds-scene-meta").textContent =
    `Scene: ${scene.sessionName}\nSave: ${scene.saveName}\nInstances: ${instCount.toLocaleString()}\nZones: ${(scene.zones || []).length} | Landmarks: ${(scene.landmarks || []).length}\nScanned: ${(scene.scannedAt || "").slice(0, 19)}`;
  $("ds-vp-chip").textContent = `${scene.sessionName} · ${instCount.toLocaleString()} pcs`;
  clearInspectPanel();
  viewport?.setScene(scene, -1);
  updateVpChip();
  toast(`Loaded ${scene.sessionName} (${instCount.toLocaleString()} pcs)`);
}

async function loadSceneFromVault(repoPath, { skipWorkspaceWrite = false } = {}) {
  if (!repoPath) return;
  toast("Downloading scene from vault…");
  const bytes = await gh.readBlobBytes(repoPath);
  if (!bytes) throw new Error("Scene file not found in vault");
  const scene = await decompressSceneBytes(bytes);
  state.scenePath = repoPath;
  applyLoadedScene(scene);
  if (!skipWorkspaceWrite) {
    persistWorkspace({ scenePath: repoPath, sceneName: scene.sessionName || "", zoneIdx: -1 });
  } else {
    updateResumeButton();
  }
}

function startEmptyProject() {
  state.scene = null;
  state.scenePath = "";
  state.planPath = "";
  state.activeZoneIdx = -1;
  state.planName = "Untitled_Plan";
  state.fps = 60;
  state.durationSec = 30;
  state.globalPrompt = "";
  state.keyframes = [];
  state.selectedKfId = null;
  state.currentTimeSec = 0;
  state.audioMeta.cueGroups = [];

  $("ds-plan-name").value = state.planName;
  $("ds-scene-select").value = "";
  $("ds-plan-select").value = "";
  $("ds-zone-select").innerHTML = `<option value="-1">All Zones</option>`;
  $("ds-landmark-select").innerHTML = `<option value="">Jump to Landmark…</option>`;
  $("ds-plan-fps").value = String(state.fps);
  $("ds-plan-dur").value = String(state.durationSec);
  $("ds-global-prompt").value = "";
  $("ds-scene-meta").textContent = "Empty 3D project — pick a scanned scene or start blocking keyframes.";

  clearInspectPanel();
  viewport?.clearScene();
  renderCueList();
  renderKeyframeList();
  renderKeyframeEditor();
  syncViews();
  updateVpChip();
  updateResumeButton();
  toast("Started clean empty project");
}

async function resumeLatestProject() {
  const target = state.resumeTarget;
  if (!target) return;
  const btn = $("ds-resume-btn");
  const prevText = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Loading…";
  }
  try {
    let loadedDoc = null;
    if (target.planPath) {
      const bytes = await gh.readBlobBytes(target.planPath);
      if (bytes) {
        loadedDoc = JSON.parse(new TextDecoder().decode(bytes));
        state.planPath = target.planPath;
        $("ds-plan-select").value = target.planPath;
        loadPlanDocument(loadedDoc);
      }
    }
    let scenePath = target.scenePath || "";
    if (!scenePath && loadedDoc?.scene?.id) {
      const match = state.libraryScenes.find((s) => s.id === loadedDoc.scene.id);
      if (match) scenePath = match.path;
    }
    if (scenePath) {
      await loadSceneFromVault(scenePath, { skipWorkspaceWrite: true });
      $("ds-scene-select").value = scenePath;
      const zoneIdx = typeof target.zoneIdx === "number" ? target.zoneIdx : (loadedDoc?.scene?.zoneIdx ?? -1);
      if (zoneIdx >= 0 && state.scene?.zones?.[zoneIdx]) {
        state.activeZoneIdx = zoneIdx;
        $("ds-zone-select").value = String(zoneIdx);
        viewport?.setActiveZone(zoneIdx);
      }
    }
    updateResumeButton();
  } catch (err) {
    toast(`Resume failed: ${err.message}`, 4000);
    if (btn) btn.textContent = prevText;
  } finally {
    if (btn) {
      btn.disabled = false;
      updateResumeButton();
    }
  }
}

function buildPlanDocument() {
  return {
    schemaVersion: 1,
    planName: state.planName,
    updatedAt: new Date().toISOString(),
    scene: state.scene
      ? {
          id: state.scene.id,
          saveName: state.scene.saveName,
          sessionName: state.scene.sessionName,
          zoneIdx: state.activeZoneIdx,
          zoneName: state.activeZoneIdx >= 0 ? state.scene.zones?.[state.activeZoneIdx]?.name || "" : "All",
        }
      : null,
    fps: state.fps,
    durationSec: state.durationSec,
    globalPrompt: state.globalPrompt,
    audio: state.audioMeta,
    keyframes: [...state.keyframes].sort((a, b) => a.timeSec - b.timeSec),
  };
}

function loadPlanDocument(doc) {
  state.planName = doc.planName || "Untitled_Plan";
  $("ds-plan-name").value = state.planName;
  state.fps = doc.fps || 60;
  $("ds-plan-fps").value = String(state.fps);
  state.durationSec = Number(doc.durationSec) || 30;
  $("ds-plan-dur").value = String(state.durationSec);
  state.globalPrompt = doc.globalPrompt || "";
  $("ds-global-prompt").value = state.globalPrompt;
  state.audioMeta = doc.audio || { fileName: "", durationSec: state.durationSec, bpm: 0, songStartSec: 0, beats: [], cueGroups: [] };
  if (state.audioMeta.bpm) $("ds-bpm-badge").textContent = `${state.audioMeta.bpm} BPM`;
  state.keyframes = Array.isArray(doc.keyframes) ? doc.keyframes : [];
  state.selectedKfId = state.keyframes[0]?.id || null;
  syncViews();
  renderCueList();
  renderKeyframeList();
  renderKeyframeEditor();
  toast(`Loaded plan "${state.planName}" (${state.keyframes.length} keyframes)`);
}

async function savePlanToVault() {
  const doc = buildPlanDocument();
  const rel = `director/plans/${slugify(state.planName)}.dcplan.json`;
  const bytes = new TextEncoder().encode(JSON.stringify(doc, null, 2));
  if (!gh.isConfigured()) {
    downloadJson(bytes, `${slugify(state.planName)}.dcplan.json`);
    toast("Vault not connected — downloaded .dcplan.json locally");
    return;
  }
  await gh.putFile(rel, bytes, `Save director plan: ${state.planName}`);
  state.planPath = rel;
  if (!state.planFiles.includes(rel)) {
    state.planFiles.push(rel);
    state.planFiles.sort();
    populatePlanDropdown();
  }
  $("ds-plan-select").value = rel;
  persistWorkspace({
    planPath: rel,
    planName: state.planName,
    scenePath: state.scenePath,
    sceneName: state.scene?.sessionName || "",
    zoneIdx: state.activeZoneIdx,
  });
  toast(`Saved to vault: ${rel}`);
}

function downloadJson(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getSelectedKf() {
  return state.keyframes.find((k) => k.id === state.selectedKfId) || null;
}

function addKeyframeAtCurrent() {
  const pose = viewport ? viewport.getCurrentPose() : { pos: [0, 0, 500], rot: { pitch: -10, yaw: 0, roll: 0 }, fov: 60 };
  const id = `kf_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
  const kf = {
    id,
    timeSec: Number(state.currentTimeSec.toFixed(3)),
    boundCue: null,
    poseMode: "explicit",
    pos: pose.pos,
    rot: pose.rot,
    fov: pose.fov,
    interp: "CatmullRom",
    prompt: "",
    fxTags: [],
  };
  state.keyframes.push(kf);
  state.keyframes.sort((a, b) => a.timeSec - b.timeSec);
  state.selectedKfId = id;
  renderKeyframeList();
  renderKeyframeEditor();
  syncViews();
  toast(`Added keyframe at ${fmtTime(kf.timeSec)}`);
}

function syncViews() {
  viewport?.setTimelineState(state.keyframes, state.selectedKfId, state.currentTimeSec);
  audioTl?.setState({
    keyframes: state.keyframes,
    selectedKfId: state.selectedKfId,
    cueGroups: state.audioMeta.cueGroups,
    beats: state.audioMeta.beats,
    durationSec: state.durationSec,
    songOffsetSec: state.audioMeta.songStartSec || 0,
  });
  $("ds-time-readout").textContent = `${fmtTime(state.currentTimeSec)} / ${fmtTime(state.durationSec)}`;
}

function getPadDeltaSec() {
  const v = Number($("ds-tl-pad-sec")?.value);
  return Number.isFinite(v) && v > 0 ? Math.min(300, v) : 5;
}

function prependTimelineSeconds(deltaSec) {
  const delta = Math.max(0.5, Number(deltaSec) || 5);
  state.durationSec = Number((state.durationSec + delta).toFixed(3));
  for (const kf of state.keyframes) {
    kf.timeSec = Number((Number(kf.timeSec || 0) + delta).toFixed(3));
  }
  state.audioMeta.songStartSec = Number(((state.audioMeta.songStartSec || 0) + delta).toFixed(3));
  for (const b of state.audioMeta.beats || []) {
    b.timeSec = Number((Number(b.timeSec || 0) + delta).toFixed(3));
  }
  for (const cg of state.audioMeta.cueGroups || []) {
    for (const h of cg.hits || []) {
      h.timeSec = Number((Number(h.timeSec || 0) + delta).toFixed(3));
    }
    if (Array.isArray(cg.templateRange) && cg.templateRange.length === 2) {
      cg.templateRange = [
        Number((Number(cg.templateRange[0] || 0) + delta).toFixed(3)),
        Number((Number(cg.templateRange[1] || 0) + delta).toFixed(3)),
      ];
    }
  }
  if (audioTl?.selection) {
    audioTl.selection = {
      startSec: Number((audioTl.selection.startSec + delta).toFixed(3)),
      endSec: Number((audioTl.selection.endSec + delta).toFixed(3)),
    };
    $("ds-sel-info").textContent = `${audioTl.selection.startSec.toFixed(2)}s – ${audioTl.selection.endSec.toFixed(2)}s (${(audioTl.selection.endSec - audioTl.selection.startSec).toFixed(2)}s)`;
  }
  if (audioTl?.previewHits?.length) {
    audioTl.previewHits = audioTl.previewHits.map((h) => ({
      ...h,
      timeSec: Number((h.timeSec + delta).toFixed(3)),
    }));
  }
  state.currentTimeSec = Number((state.currentTimeSec + delta).toFixed(3));
  $("ds-plan-dur").value = state.durationSec.toFixed(1);
  syncViews();
  if (audioTl) {
    audioTl.currentTimeSec = Math.max(0, Math.min(audioTl.durationSec, state.currentTimeSec));
    audioTl.draw();
  }
  renderCueList();
  renderKeyframeList();
  renderKeyframeEditor();
  toast(`Added +${delta}s to start — existing shot shifted later`);
}

function appendTimelineSeconds(deltaSec) {
  const delta = Math.max(0.5, Number(deltaSec) || 5);
  state.durationSec = Number((state.durationSec + delta).toFixed(3));
  $("ds-plan-dur").value = state.durationSec.toFixed(1);
  syncViews();
  toast(`Added +${delta}s to end (total ${fmtTime(state.durationSec)})`);
}

function loadSavedLayout() {
  try {
    const raw = localStorage.getItem(LAYOUT_LOCAL_KEY);
    if (!raw) return { ...DEFAULT_LAYOUT };
    const parsed = JSON.parse(raw);
    return {
      inspW: Math.max(240, Math.min(680, Number(parsed?.inspW) || DEFAULT_LAYOUT.inspW)),
      tlH: Math.max(96, Math.min(620, Number(parsed?.tlH) || DEFAULT_LAYOUT.tlH)),
      kfListH: Math.max(60, Math.min(520, Number(parsed?.kfListH) || DEFAULT_LAYOUT.kfListH)),
    };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

function applyLayoutVars(layout) {
  const root = document.documentElement;
  root.style.setProperty("--ds-insp-w", `${Math.round(layout.inspW)}px`);
  root.style.setProperty("--ds-tl-h", `${Math.round(layout.tlH)}px`);
  root.style.setProperty("--ds-kflist-h", `${Math.round(layout.kfListH)}px`);
}

function saveLayout(layout) {
  try {
    localStorage.setItem(LAYOUT_LOCAL_KEY, JSON.stringify(layout));
  } catch { }
}

function initSplitters() {
  const layout = loadSavedLayout();
  applyLayoutVars(layout);
  let rafPending = false;
  const scheduleResize = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      viewport?.resize();
      audioTl?.resize();
    });
  };

  const wire = (id, onDelta, onReset) => {
    const el = $(id);
    if (!el) return;
    let startX = 0, startY = 0, startVal = 0;
    let active = false;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      active = true;
      startX = e.clientX;
      startY = e.clientY;
      startVal = onDelta(0, 0, null);
      el.classList.add("dragging");
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!active) return;
      onDelta(e.clientX - startX, e.clientY - startY, startVal);
      applyLayoutVars(layout);
      scheduleResize();
    });
    const finish = (e) => {
      if (!active) return;
      active = false;
      el.classList.remove("dragging");
      try { el.releasePointerCapture?.(e.pointerId); } catch { }
      saveLayout(layout);
      scheduleResize();
    };
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
    el.addEventListener("dblclick", () => {
      onReset();
      applyLayoutVars(layout);
      saveLayout(layout);
      scheduleResize();
    });
  };

  wire(
    "ds-resize-inspector",
    (dx, _dy, base) => {
      if (base === null) return layout.inspW;
      const maxW = Math.max(280, Math.min(720, window.innerWidth - 260));
      layout.inspW = Math.max(240, Math.min(maxW, base - dx));
      return layout.inspW;
    },
    () => { layout.inspW = DEFAULT_LAYOUT.inspW; },
  );
  wire(
    "ds-resize-timeline",
    (_dx, dy, base) => {
      if (base === null) return layout.tlH;
      const dock = document.querySelector(".ds-timeline-dock");
      dock?.classList.remove("collapsed");
      const maxH = Math.max(140, Math.min(680, window.innerHeight - 200));
      layout.tlH = Math.max(96, Math.min(maxH, base - dy));
      return layout.tlH;
    },
    () => { layout.tlH = DEFAULT_LAYOUT.tlH; },
  );
  wire(
    "ds-resize-kflist",
    (_dx, dy, base) => {
      if (base === null) return layout.kfListH;
      const maxH = Math.max(140, Math.min(540, window.innerHeight - 300));
      layout.kfListH = Math.max(60, Math.min(maxH, base + dy));
      return layout.kfListH;
    },
    () => { layout.kfListH = DEFAULT_LAYOUT.kfListH; },
  );
}

function renderFxChips(kf) {
  const wrap = $("ds-fx-chips");
  wrap.innerHTML = "";
  const active = new Set(kf?.fxTags || []);
  for (const tag of FX_TAGS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ds-chip" + (active.has(tag.id) ? " active" : "");
    btn.textContent = `+ ${tag.label}`;
    btn.disabled = !kf;
    btn.onclick = () => {
      if (!kf) return;
      const set = new Set(kf.fxTags || []);
      if (set.has(tag.id)) set.delete(tag.id);
      else set.add(tag.id);
      kf.fxTags = [...set];
      renderFxChips(kf);
      renderKeyframeList();
    };
    wrap.appendChild(btn);
  }
}

function renderCueSelect(kf) {
  const sel = $("ds-kf-cue");
  sel.innerHTML = `<option value="">None (free time)</option>`;
  for (const cg of state.audioMeta.cueGroups || []) {
    (cg.hits || []).forEach((h, i) => {
      if (!h.enabled) return;
      const opt = document.createElement("option");
      opt.value = `${cg.id}:${i}`;
      opt.textContent = `${cg.name} #${i + 1} (${h.timeSec.toFixed(2)}s)`;
      sel.appendChild(opt);
    });
  }
  sel.value = kf?.boundCue || "";
}

function renderKeyframeList() {
  $("ds-kf-count").textContent = String(state.keyframes.length);
  const list = $("ds-kf-list");
  list.innerHTML = "";
  const sorted = [...state.keyframes].sort((a, b) => a.timeSec - b.timeSec);
  sorted.forEach((kf, idx) => {
    const item = document.createElement("div");
    item.className = "ds-kf-item" + (kf.id === state.selectedKfId ? " active" : "");
    const badges = [kf.poseMode === "auto" ? "AUTO" : "", ...(kf.fxTags || []).slice(0, 2)].filter(Boolean).join(" · ");
    item.innerHTML = `<div class="ds-kf-item-top"><span>K${idx + 1} · ${fmtTime(kf.timeSec)}</span><span style="color:#7dd3fc;font-size:10px">${badges}</span></div><div class="ds-kf-item-prompt">${(kf.prompt || "(no prompt yet)").replace(/</g, "&lt;")}</div>`;
    item.onclick = () => {
      state.selectedKfId = kf.id;
      state.currentTimeSec = kf.timeSec;
      audioTl?.seek(kf.timeSec);
      renderKeyframeList();
      renderKeyframeEditor();
      syncViews();
    };
    list.appendChild(item);
  });
}

function renderKeyframeEditor() {
  const kf = getSelectedKf();
  $("ds-kf-title").textContent = kf ? `Keyframe @ ${fmtTime(kf.timeSec)}` : "No Keyframe Selected";
  const dis = !kf;
  ["ds-kf-prompt", "ds-kf-time", "ds-kf-posemode", "ds-kf-cue", "ds-kf-interp", "ds-kf-fov", "ds-kf-pitch", "ds-kf-yaw", "ds-kf-roll", "ds-kf-px", "ds-kf-py", "ds-kf-pz"].forEach((id) => {
    $(id).disabled = dis;
  });
  renderFxChips(kf);
  renderCueSelect(kf);
  if (!kf) return;
  $("ds-kf-prompt").value = kf.prompt || "";
  $("ds-kf-time").value = String(kf.timeSec);
  $("ds-kf-posemode").value = kf.poseMode || "explicit";
  $("ds-kf-interp").value = kf.interp || "CatmullRom";
  $("ds-kf-fov").value = String(kf.fov ?? 60);
  $("ds-kf-pitch").value = String(kf.rot?.pitch ?? 0);
  $("ds-kf-yaw").value = String(kf.rot?.yaw ?? 0);
  $("ds-kf-roll").value = String(kf.rot?.roll ?? 0);
  $("ds-kf-px").value = String(kf.pos?.[0] ?? 0);
  $("ds-kf-py").value = String(kf.pos?.[1] ?? 0);
  $("ds-kf-pz").value = String(kf.pos?.[2] ?? 0);
}

function renderCueList() {
  const wrap = $("ds-cue-list");
  wrap.innerHTML = "";
  const groups = state.audioMeta.cueGroups || [];
  if (groups.length === 0) {
    wrap.innerHTML = `<div class="ds-hint">No sound-motif cue groups saved yet.</div>`;
    return;
  }
  groups.forEach((cg, gi) => {
    const enabledCount = (cg.hits || []).filter((h) => h.enabled).length;
    const card = document.createElement("div");
    card.className = "ds-cue-card";
    card.innerHTML = `
      <div class="ds-row-between">
        <strong><span class="ds-cue-dot" style="background:${cg.color}"></span>${cg.name} (${enabledCount}/${cg.hits.length})</strong>
        <button type="button" class="ds-mini-btn ds-danger" data-del="${gi}">✕</button>
      </div>
      <div class="ds-hint">Tol ${cg.tolerance} · Mode: ${cg.mode || "full"}</div>
    `;
    const hitsDiv = document.createElement("div");
    hitsDiv.className = "ds-cue-hits";
    (cg.hits || []).forEach((h, hi) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "ds-hit-pill" + (h.enabled ? "" : " disabled");
      pill.textContent = `${h.timeSec.toFixed(2)}s`;
      pill.title = `Score ${h.score} — click to jump, right-click to toggle`;
      pill.onclick = () => audioTl?.seek(h.timeSec);
      pill.oncontextmenu = (ev) => {
        ev.preventDefault();
        h.enabled = !h.enabled;
        renderCueList();
        renderCueSelect(getSelectedKf());
        syncViews();
      };
      hitsDiv.appendChild(pill);
    });
    card.appendChild(hitsDiv);
    card.querySelector("[data-del]").onclick = () => {
      state.audioMeta.cueGroups.splice(gi, 1);
      renderCueList();
      renderCueSelect(getSelectedKf());
      syncViews();
    };
    wrap.appendChild(card);
  });
}

function wireInspectorInputs() {
  $("ds-kf-prompt").addEventListener("input", (e) => {
    const kf = getSelectedKf();
    if (!kf) return;
    kf.prompt = e.target.value;
    renderKeyframeList();
  });
  const bindNum = (id, setter) => {
    $(id).addEventListener("change", (e) => {
      const kf = getSelectedKf();
      const v = Number(e.target.value);
      if (!kf || !Number.isFinite(v)) return;
      setter(kf, v);
      renderKeyframeList();
      syncViews();
    });
  };
  bindNum("ds-kf-time", (kf, v) => { kf.timeSec = Math.max(0, v); state.currentTimeSec = kf.timeSec; });
  bindNum("ds-kf-fov", (kf, v) => { kf.fov = Math.max(15, Math.min(125, v)); });
  bindNum("ds-kf-pitch", (kf, v) => { kf.rot.pitch = Math.max(-89, Math.min(89, v)); });
  bindNum("ds-kf-yaw", (kf, v) => { kf.rot.yaw = v; });
  bindNum("ds-kf-roll", (kf, v) => { kf.rot.roll = Math.max(-90, Math.min(90, v)); });
  bindNum("ds-kf-px", (kf, v) => { kf.pos[0] = v; });
  bindNum("ds-kf-py", (kf, v) => { kf.pos[1] = v; });
  bindNum("ds-kf-pz", (kf, v) => { kf.pos[2] = v; });

  $("ds-kf-posemode").addEventListener("change", (e) => {
    const kf = getSelectedKf();
    if (!kf) return;
    kf.poseMode = e.target.value;
    renderKeyframeList();
    syncViews();
  });
  $("ds-kf-interp").addEventListener("change", (e) => {
    const kf = getSelectedKf();
    if (!kf) return;
    kf.interp = e.target.value;
    syncViews();
  });
  $("ds-kf-cue").addEventListener("change", (e) => {
    const kf = getSelectedKf();
    if (!kf) return;
    const val = e.target.value;
    kf.boundCue = val || null;
    if (val) {
      const [cid, hIdx] = val.split(":");
      const cg = (state.audioMeta.cueGroups || []).find((g) => g.id === cid);
      const hit = cg?.hits?.[Number(hIdx)];
      if (hit) {
        kf.timeSec = hit.timeSec;
        state.currentTimeSec = hit.timeSec;
        audioTl?.seek(hit.timeSec);
      }
    }
    renderKeyframeList();
    renderKeyframeEditor();
    syncViews();
  });
  $("ds-kf-capture-btn").onclick = () => {
    const kf = getSelectedKf();
    if (!kf || !viewport) return;
    const pose = viewport.getCurrentPose();
    kf.pos = pose.pos;
    kf.rot = pose.rot;
    kf.fov = pose.fov;
    kf.poseMode = "explicit";
    renderKeyframeEditor();
    syncViews();
    toast("Captured pose from 3D viewport");
  };
  $("ds-kf-jump-btn").onclick = () => {
    const kf = getSelectedKf();
    if (kf) viewport?.jumpToPose(kf);
  };
  $("ds-kf-dup-btn").onclick = () => {
    const kf = getSelectedKf();
    if (!kf) return;
    const copy = JSON.parse(JSON.stringify(kf));
    copy.id = `kf_${Date.now().toString(36)}`;
    copy.timeSec = Number((kf.timeSec + 1.0).toFixed(3));
    state.keyframes.push(copy);
    state.selectedKfId = copy.id;
    renderKeyframeList();
    renderKeyframeEditor();
    syncViews();
  };
  $("ds-kf-del-btn").onclick = () => {
    if (!state.selectedKfId) return;
    state.keyframes = state.keyframes.filter((k) => k.id !== state.selectedKfId);
    state.selectedKfId = state.keyframes[0]?.id || null;
    renderKeyframeList();
    renderKeyframeEditor();
    syncViews();
  };
  $("ds-sort-kf-btn").onclick = () => {
    state.keyframes.sort((a, b) => a.timeSec - b.timeSec);
    renderKeyframeList();
    syncViews();
  };
}

function switchTab(tab) {
  const map = { kf: "ds-panel-kf", cues: "ds-panel-cues", plan: "ds-panel-plan" };
  for (const [k, pid] of Object.entries(map)) {
    $(pid).classList.toggle("hidden", k !== tab);
    $(`ds-tab-${k}`).classList.toggle("active", k === tab);
  }
}

function readPerfPrefs() {
  try {
    const raw = localStorage.getItem(PERF_LOCAL_KEY);
    if (!raw) return { quality: "auto", showLabels: true };
    const obj = JSON.parse(raw);
    const quality = ["fast", "auto", "full"].includes(obj?.quality) ? obj.quality : "auto";
    const showLabels = typeof obj?.showLabels === "boolean" ? obj.showLabels : true;
    return { quality, showLabels };
  } catch {
    return { quality: "auto", showLabels: true };
  }
}

function savePerfPrefs(prefs) {
  state.perfPrefs = prefs;
  try { localStorage.setItem(PERF_LOCAL_KEY, JSON.stringify(prefs)); } catch { }
}

function updateVpChip() {
  const chip = $("ds-vp-chip");
  if (!chip) return;
  const spd = viewport ? ` · Speed ${viewport.flySpeedMult.toFixed(1)}x` : "";
  const fpsStr = state.lastPerf ? ` · ${state.lastPerf.fps} FPS` : "";
  if (state.scene) {
    const total = getSceneInstanceCount(state.scene);
    const totStr = total >= 1000000 ? `${(total / 1000000).toFixed(2)}M` : total.toLocaleString();
    chip.textContent = `${state.scene.sessionName}${fpsStr} · ${totStr} pcs${spd}`;
  } else {
    chip.textContent = `Empty Project · Ready${spd}`;
  }
}

function setViewportMode(mode) {
  const norm = mode === "camera" ? "camera" : "nodes";
  viewport?.setMode(norm);
  $("ds-mode-nodes").classList.toggle("active", norm === "nodes");
  $("ds-mode-camera").classList.toggle("active", norm === "camera");
  $("ds-fs-nodes-btn")?.classList.toggle("active", norm === "nodes");
  $("ds-fs-cam-btn")?.classList.toggle("active", norm === "camera");
}

function toggleFullscreen() {
  const on = document.body.classList.toggle("ds-fullscreen");
  $("ds-fullscreen-btn").textContent = on ? "✕ Exit Fullscreen" : "⛶ Fullscreen";
  $("ds-fs-bar")?.classList.toggle("hidden", !on);
  requestAnimationFrame(() => {
    viewport?.resize();
    audioTl?.resize();
  });
}

function clearInspectPanel() {
  state.inspectedHit = null;
  $("ds-inspect-panel")?.classList.add("hidden");
  viewport?.clearInspection();
}

function showInspectPanel(hit) {
  const panel = $("ds-inspect-panel");
  if (!panel) return;
  if (!hit) {
    clearInspectPanel();
    toast("Nothing hit under cursor — Alt+Click directly on a piece", 2400);
    return;
  }
  state.inspectedHit = hit;
  $("ds-ins-name").textContent = hit.name;
  $("ds-ins-kind").textContent = hit.kind;
  const signWrap = $("ds-ins-sign-wrap");
  if (hit.signText) {
    $("ds-ins-sign-text").textContent = hit.signText;
    signWrap.classList.remove("hidden");
  } else {
    signWrap.classList.add("hidden");
  }
  $("ds-ins-cls").textContent = hit.cls || "—";
  $("ds-ins-swatch").style.background = hit.colorHex || "#38bdf8";
  $("ds-ins-hex").textContent = hit.colorHex || "#000000";
  const px = Math.round(hit.pos[0]), py = Math.round(hit.pos[1]), pz = Math.round(hit.pos[2]);
  $("ds-ins-pos").textContent = `${px}, ${py}, ${pz} cm (${(hit.pos[0] / 100).toFixed(1)}, ${(hit.pos[1] / 100).toFixed(1)}, ${(hit.pos[2] / 100).toFixed(1)} m)`;
  $("ds-ins-dist").textContent = `${(hit.distCm / 100).toFixed(1)} m`;
  $("ds-ins-rot").textContent = `Y ${hit.euler.yaw}° · P ${hit.euler.pitch}° · R ${hit.euler.roll}°`;
  const [dx, dy, dz] = hit.dimsCm;
  $("ds-ins-size").textContent = `${(dx / 100).toFixed(2)} × ${(dy / 100).toFixed(2)} × ${(dz / 100).toFixed(2)} m`;
  $("ds-ins-zone").textContent = hit.zoneName || "—";
  $("ds-ins-mesh").textContent = hit.meshStatus || "Proxy Box";
  panel.classList.remove("hidden");
}

function formatInspectSummary(hit) {
  const lines = [
    `${hit.name} [${hit.kind}]`,
    `Class: ${hit.cls}`,
  ];
  if (hit.signText) lines.push(`Sign Text: ${hit.signText}`);
  lines.push(`Pos: ${Math.round(hit.pos[0])}, ${Math.round(hit.pos[1])}, ${Math.round(hit.pos[2])} cm`);
  lines.push(`Rot: Y=${hit.euler.yaw} P=${hit.euler.pitch} R=${hit.euler.roll}`);
  lines.push(`Color: ${hit.colorHex} | Size: ${(hit.dimsCm[0] / 100).toFixed(2)}x${(hit.dimsCm[1] / 100).toFixed(2)}x${(hit.dimsCm[2] / 100).toFixed(2)} m`);
  lines.push(`Zone: ${hit.zoneName} | Geometry: ${hit.meshStatus}`);
  return lines.join("\n");
}

function syncPlayButtonLabel(playing) {
  const label = playing ? "⏸ Pause" : "▶ Play";
  $("ds-play-btn").textContent = label;
  const fsPlay = $("ds-fs-play-btn");
  if (fsPlay) fsPlay.textContent = label;
}

async function init() {
  handleSetupHash();
  if (!gh.isConfigured()) {
    const autoOk = await gh.tryAutoLoginFromCredential();
    if (autoOk) {
      toast(`Auto-connected to ${gh.repo}`);
    }
  }
  state.resumeTarget = readLocalWorkspace();
  updateSyncBadge();
  updateResumeButton();

  try {
    viewport = new DirectorViewport($("ds-gl-canvas"), $("ds-hud-canvas"), CATALOG_VERSION_PARAM, {
      onSelectKeyframe: (id) => {
        state.selectedKfId = id;
        renderKeyframeList();
        renderKeyframeEditor();
        syncViews();
      },
      onCaptureChange: (captured) => {
        $("ds-capture-badge")?.classList.toggle("hidden", !captured);
      },
      onSpeedChange: () => {
        updateVpChip();
      },
      onInspectHit: (hit) => {
        showInspectPanel(hit);
      },
      onPerfStats: (stats) => {
        state.lastPerf = stats;
        updateVpChip();
      },
    });
    state.perfPrefs = readPerfPrefs();
    viewport.setQualityPreset(state.perfPrefs.quality);
    viewport.setShowSignLabels(state.perfPrefs.showLabels);
    const qSel = $("ds-quality-select");
    if (qSel) qSel.value = state.perfPrefs.quality;
    $("ds-labels-btn")?.classList.toggle("active", state.perfPrefs.showLabels);
  } catch (err) {
    toast(err.message, 6000);
  }

  audioTl = new DirectorAudioTimeline($("ds-tl-canvas"), {
    onAudioLoaded: ({ fileName, durationSec, bpm, beats }) => {
      const offset = state.audioMeta.songStartSec || 0;
      state.audioMeta.fileName = fileName;
      state.audioMeta.durationSec = durationSec;
      state.audioMeta.bpm = bpm;
      state.audioMeta.beats = beats.map((b) => ({ ...b, timeSec: Number((b.timeSec + offset).toFixed(3)) }));
      state.durationSec = Math.max(state.durationSec, Number((offset + durationSec).toFixed(3)));
      $("ds-audio-name").textContent = fileName;
      $("ds-bpm-badge").textContent = `${bpm} BPM`;
      $("ds-plan-dur").value = state.durationSec.toFixed(1);
      syncViews();
      toast(`Loaded "${fileName}" · ${bpm} BPM · ${beats.length} beats`);
    },
    onTimeChange: (sec) => {
      state.currentTimeSec = sec;
      viewport?.setTimelineState(state.keyframes, state.selectedKfId, sec, Boolean(audioTl?.playing));
      $("ds-time-readout").textContent = `${fmtTime(sec)} / ${fmtTime(state.durationSec)}`;
    },
    onPlayStateChange: (playing) => {
      syncPlayButtonLabel(playing);
    },
    onSelectKeyframe: (id) => {
      state.selectedKfId = id;
      renderKeyframeList();
      renderKeyframeEditor();
      syncViews();
    },
    onMoveKeyframe: (id, newTime) => {
      const kf = state.keyframes.find((k) => k.id === id);
      if (!kf) return;
      kf.timeSec = Number(newTime.toFixed(3));
      state.currentTimeSec = kf.timeSec;
      renderKeyframeList();
      renderKeyframeEditor();
      syncViews();
    },
    onSelectionChange: (sel) => {
      const bar = $("ds-sel-bar");
      if (!sel) {
        bar.classList.add("hidden");
        return;
      }
      bar.classList.remove("hidden");
      $("ds-sel-info").textContent = `${sel.startSec.toFixed(2)}s – ${sel.endSec.toFixed(2)}s (${(sel.endSec - sel.startSec).toFixed(2)}s)`;
    },
  });

  audioTl.restoreCached();
  initSplitters();
  wireInspectorInputs();
  renderFxChips(null);
  renderCueList();
  renderKeyframeList();
  renderKeyframeEditor();

  // Toolbar bindings
  $("ds-scene-select").addEventListener("change", (e) => loadSceneFromVault(e.target.value).catch((err) => toast(err.message, 4000)));
  $("ds-zone-select").addEventListener("change", (e) => {
    state.activeZoneIdx = Number(e.target.value);
    viewport?.setActiveZone(state.activeZoneIdx);
  });
  $("ds-landmark-select").addEventListener("change", (e) => {
    const lm = state.scene?.landmarks?.[Number(e.target.value)];
    if (lm) viewport?.jumpToPoint(lm.pos, 6000);
  });
  $("ds-local-scene-btn").onclick = () => $("ds-local-scene-file").click();
  $("ds-local-scene-file").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const scene = await decompressSceneBytes(new Uint8Array(await f.arrayBuffer()));
      state.scenePath = "";
      applyLoadedScene(scene);
    } catch (err) {
      toast(`Failed to open scene: ${err.message}`, 4000);
    }
    e.target.value = "";
  });

  $("ds-new-plan-btn").onclick = startEmptyProject;
  $("ds-resume-btn").onclick = () => resumeLatestProject();
  $("ds-plan-name").addEventListener("input", (e) => { state.planName = e.target.value; });
  $("ds-plan-fps").addEventListener("change", (e) => { state.fps = Number(e.target.value) || 60; });
  $("ds-plan-dur").addEventListener("change", (e) => {
    state.durationSec = Math.max(2, Number(e.target.value) || 30);
    syncViews();
  });
  $("ds-global-prompt").addEventListener("input", (e) => { state.globalPrompt = e.target.value; });
  $("ds-plan-select").addEventListener("change", async (e) => {
    const path = e.target.value;
    if (!path) return;
    try {
      const bytes = await gh.readBlobBytes(path);
      if (bytes) {
        const doc = JSON.parse(new TextDecoder().decode(bytes));
        state.planPath = path;
        loadPlanDocument(doc);
        persistWorkspace({
          planPath: path,
          planName: state.planName,
          scenePath: state.scenePath,
          sceneName: state.scene?.sessionName || "",
          zoneIdx: state.activeZoneIdx,
        });
      }
    } catch (err) {
      toast(`Failed to load plan: ${err.message}`, 4000);
    }
  });
  $("ds-save-plan-btn").onclick = () => savePlanToVault().catch((err) => toast(err.message, 4000));
  $("ds-download-plan-btn").onclick = () => {
    downloadJson(new TextEncoder().encode(JSON.stringify(buildPlanDocument(), null, 2)), `${slugify(state.planName)}.dcplan.json`);
  };
  $("ds-copy-agent-btn").onclick = () => {
    const msg = `Check my latest director plan "${state.planName}" in blueprint-vault (director/plans/${slugify(state.planName)}.dcplan.json) and compile/render it with DemoCamLite and DaVinci markers.`;
    navigator.clipboard?.writeText(msg).then(() => toast("Copied agent render prompt!")).catch(() => toast(msg, 5000));
  };

  $("ds-mode-nodes").onclick = () => setViewportMode("nodes");
  $("ds-mode-camera").onclick = () => setViewportMode("camera");
  $("ds-add-kf-btn").onclick = addKeyframeAtCurrent;
  $("ds-play-btn").onclick = () => syncPlayButtonLabel(audioTl.playToggle());
  $("ds-quality-select")?.addEventListener("change", (e) => {
    const q = e.target.value;
    savePerfPrefs({ ...state.perfPrefs, quality: q });
    viewport?.setQualityPreset(q);
    toast(`Viewport quality: ${q.toUpperCase()}`);
  });
  $("ds-labels-btn")?.addEventListener("click", () => {
    const next = !state.perfPrefs.showLabels;
    savePerfPrefs({ ...state.perfPrefs, showLabels: next });
    viewport?.setShowSignLabels(next);
    $("ds-labels-btn")?.classList.toggle("active", next);
    toast(next ? "Sign labels shown" : "Sign labels hidden");
  });
  $("ds-fullscreen-btn").onclick = toggleFullscreen;
  $("ds-fs-nodes-btn").onclick = () => setViewportMode("nodes");
  $("ds-fs-cam-btn").onclick = () => setViewportMode("camera");
  $("ds-fs-kf-btn").onclick = addKeyframeAtCurrent;
  $("ds-fs-play-btn").onclick = () => syncPlayButtonLabel(audioTl.playToggle());
  $("ds-fs-exit-btn").onclick = toggleFullscreen;
  $("ds-mobile-insp-btn").onclick = () => $("ds-inspector").classList.toggle("open");

  $("ds-tab-kf").onclick = () => switchTab("kf");
  $("ds-tab-cues").onclick = () => switchTab("cues");
  $("ds-tab-plan").onclick = () => switchTab("plan");

  // Audio controls
  $("ds-audio-load-btn").onclick = () => $("ds-audio-file").click();
  $("ds-audio-file").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { await audioTl.loadFile(f); } catch (err) { toast(`Audio error: ${err.message}`, 4000); }
    e.target.value = "";
  });
  $("ds-beats-btn").onclick = () => {
    const res = audioTl.detectBeats();
    if (!res) { toast("Load a song first"); return; }
    const offset = state.audioMeta.songStartSec || 0;
    state.audioMeta.bpm = res.bpm;
    state.audioMeta.beats = res.beats.map((b) => ({ ...b, timeSec: Number((b.timeSec + offset).toFixed(3)) }));
    $("ds-bpm-badge").textContent = `${res.bpm} BPM`;
    syncViews();
    toast(`Detected ${res.bpm} BPM (${res.beats.length} beats)`);
  };
  $("ds-snap-beats").addEventListener("change", (e) => audioTl.setState({ snapBeats: e.target.checked }));
  $("ds-show-spec").addEventListener("change", (e) => audioTl.setState({ showSpec: e.target.checked }));
  $("ds-tl-zoom").addEventListener("input", (e) => audioTl.setState({ zoom: Number(e.target.value) }));
  $("ds-tl-add-start-btn").onclick = () => prependTimelineSeconds(getPadDeltaSec());
  $("ds-tl-add-end-btn").onclick = () => appendTimelineSeconds(getPadDeltaSec());
  $("ds-tl-collapse-btn").onclick = () => {
    document.querySelector(".ds-timeline-dock").classList.toggle("collapsed");
    setTimeout(() => audioTl.resize(), 40);
  };

  // Sound-motif selection actions
  $("ds-sel-play-btn").onclick = () => audioTl.auditionSelection();
  $("ds-sel-tol").addEventListener("input", (e) => {
    $("ds-sel-tol-val").textContent = Number(e.target.value).toFixed(2);
  });
  $("ds-sel-find-btn").onclick = () => {
    const hits = audioTl.findSimilar({
      tolerance: Number($("ds-sel-tol").value),
      mode: $("ds-sel-mode").value,
      allowVariation: $("ds-sel-var").checked,
    });
    state.lastMatchedHits = hits;
    toast(`Found ${hits.length} matching sound hit(s)`);
  };
  $("ds-sel-save-btn").onclick = () => {
    if (!state.lastMatchedHits.length) {
      state.lastMatchedHits = audioTl.findSimilar({
        tolerance: Number($("ds-sel-tol").value),
        mode: $("ds-sel-mode").value,
        allowVariation: $("ds-sel-var").checked,
      });
    }
    const name = $("ds-sel-cue-name").value.trim() || `sound_${state.audioMeta.cueGroups.length + 1}`;
    const color = CUE_COLORS[state.audioMeta.cueGroups.length % CUE_COLORS.length];
    state.audioMeta.cueGroups.push({
      id: `cue_${Date.now().toString(36)}`,
      name,
      color,
      mode: $("ds-sel-mode").value,
      tolerance: Number($("ds-sel-tol").value),
      templateRange: audioTl.selection ? [Number(audioTl.selection.startSec.toFixed(3)), Number(audioTl.selection.endSec.toFixed(3))] : [0, 0],
      hits: state.lastMatchedHits.map((h) => ({ ...h })),
    });
    audioTl.previewHits = [];
    $("ds-sel-cue-name").value = "";
    renderCueList();
    renderCueSelect(getSelectedKf());
    switchTab("cues");
    syncViews();
    toast(`Saved cue group "${name}" (${state.lastMatchedHits.length} hits)`);
    state.lastMatchedHits = [];
  };
  $("ds-sel-clear-btn").onclick = () => {
    audioTl.selection = null;
    audioTl.previewHits = [];
    state.lastMatchedHits = [];
    $("ds-sel-bar").classList.add("hidden");
    audioTl.draw();
  };

  // Sync modal bindings
  const openSync = () => { updateSyncBadge(); $("ds-sync-modal").classList.remove("hidden"); };
  $("ds-sync-btn").onclick = openSync;
  $("ds-sync-close").onclick = () => $("ds-sync-modal").classList.add("hidden");
  $("ds-gh-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    gh.configure({
      repo: $("ds-gh-repo").value,
      token: $("ds-gh-token").value,
      branch: $("ds-gh-branch").value,
    });
    const ok = await refreshVaultLibrary();
    if (ok) {
      await gh.saveBrowserCredential();
      updateSyncBadge();
      $("ds-sync-modal").classList.add("hidden");
      toast("Vault connected! Open ☁️ anytime for QR phone pairing.", 3600);
    }
  });
  $("ds-gh-share-btn").onclick = async () => {
    const url = gh.buildPairingUrl();
    if (!url || typeof navigator.share !== "function") return;
    try {
      await navigator.share({ title: "Director Studio Vault Pairing", url });
    } catch (err) {
      if (err?.name !== "AbortError") toast("Could not share link");
    }
  };
  $("ds-gh-copylink-btn").onclick = () => {
    const url = gh.buildPairingUrl();
    if (!url) return;
    navigator.clipboard?.writeText(url).then(() => toast("Copied 1-tap pairing link (keep it private!)")).catch(() => prompt("Copy private pairing link:", url));
  };
  $("ds-gh-disconnect-btn").onclick = () => {
    gh.disconnect();
    state.resumeTarget = null;
    updateSyncBadge();
    updateResumeButton();
    $("ds-gh-status").textContent = "Disconnected.";
  };

  // Inspect panel bindings
  $("ds-ins-close")?.addEventListener("click", clearInspectPanel);
  $("ds-ins-focus-btn")?.addEventListener("click", () => {
    const hit = state.inspectedHit;
    if (!hit || !viewport) return;
    const d = Math.max(1200, Math.hypot(hit.dimsCm[0], hit.dimsCm[1], hit.dimsCm[2]) * 2.2);
    viewport.jumpToPoint(hit.pos, d);
  });
  $("ds-ins-copy-btn")?.addEventListener("click", () => {
    const hit = state.inspectedHit;
    if (!hit) return;
    const summary = formatInspectSummary(hit);
    navigator.clipboard?.writeText(summary).then(() => toast("Copied object details!")).catch(() => toast(summary, 5000));
  });
  $("ds-ins-prompt-btn")?.addEventListener("click", () => {
    const hit = state.inspectedHit;
    if (!hit) return;
    const kf = getSelectedKf();
    if (!kf) {
      toast("Select a keyframe first to append to its prompt");
      return;
    }
    const label = hit.signText ? `${hit.name} ("${hit.signText}")` : hit.name;
    const ref = `[Target: ${label} @ ${Math.round(hit.pos[0])},${Math.round(hit.pos[1])},${Math.round(hit.pos[2])}]`;
    kf.prompt = kf.prompt ? `${kf.prompt.trim()} ${ref}` : ref;
    $("ds-kf-prompt").value = kf.prompt;
    renderKeyframeList();
    toast("Added target reference to keyframe prompt");
  });

  // Global hotkeys
  window.addEventListener("keydown", (e) => {
    if (e.code === "Escape" && !viewport?.isCaptured && state.inspectedHit) {
      clearInspectPanel();
      return;
    }
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") {
      e.preventDefault();
      savePlanToVault().catch((err) => toast(err.message, 4000));
    } else if (e.code === "Digit1") {
      setViewportMode("nodes");
    } else if (e.code === "Digit2") {
      setViewportMode("camera");
    } else if (e.code === "KeyK") {
      addKeyframeAtCurrent();
    } else if (e.code === "KeyF") {
      toggleFullscreen();
    } else if (e.code === "Space") {
      e.preventDefault();
      syncPlayButtonLabel(audioTl.playToggle());
    }
  });

  if (gh.isConfigured()) {
    refreshVaultLibrary();
  }
}

init();
