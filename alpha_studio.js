// Alpha Model Studio UI (public/alpha_studio.js)
// Clean zero-overlap 3-pane CAD editor with WebGL2 view modes and Simple/Advanced label toggle.

import { AlphaViewport3D, friendlyPortLabel, snapValue } from "./alpha_studio_3d.js?v=20261212_1109";

const STORAGE_KEY = "alpha_studio_overrides_v1";
const UI_PREFS_KEY = "alpha_studio_ui_prefs_v1";
const CATALOG_VERSION_PARAM = "20261212_1109";

const CATEGORIES = ["ALL", "Production", "Power", "Logistics", "Foundations", "Walls", "Special", "Vehicles", "Cheat/WIP"];
const TIERS = [
  { id: "ALL", label: "All" },
  { id: "T1_DROP_IN", label: "T1" },
  { id: "T2_OFFSET_OR_ANIM", label: "T2" },
  { id: "T3_FLUID_OR_STRUCTURAL", label: "Fluids" },
  { id: "T4_ALPHA_ONLY_OR_CHEAT", label: "Alpha/Cheat" },
  { id: "MODIFIED", label: "Edited" },
];

const MODES = [
  { id: "Skip", simple: "Keep Modern 1.2", adv: "Skip (Vanilla)" },
  { id: "VisualSwap", simple: "Replace Model Only", adv: "1:1 Visual Swap" },
  { id: "RetrofitSwap", simple: "Replace + Move Ports", adv: "Retrofit Swap" },
  { id: "StandaloneMachine", simple: "Add as New Building", adv: "New Machine" },
  { id: "MaterialVariant", simple: "Add as Style Variant", adv: "Customizer Variant" },
];

let catalog = null;
let meshCache = new Map();
let overridesById = {};
let selectedId = null;
let selectedPortIdx = 0;
let activeSubTab = "behavior"; // behavior | ports | transform | sync
let filterText = "";
let filterCategory = "ALL";
let filterTier = "ALL";
let viewport = null;
let linkedFileHandle = null;
let donorSearchText = "";
let activeToast = () => {};

let uiPrefs = loadUiPrefs();

function loadUiPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(UI_PREFS_KEY) || "{}");
    return {
      simpleMode: typeof p.simpleMode === "boolean" ? p.simpleMode : true,
      renderMode: p.renderMode || "creases",
      focusModel: p.focusModel || "alpha",
    };
  } catch {
    return { simpleMode: true, renderMode: "creases", focusModel: "alpha" };
  }
}

function saveUiPrefs() {
  try {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify(uiPrefs));
  } catch {
    // ignore storage errors
  }
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatReadableName(rawName) {
  if (!rawName) return "";
  let s = String(rawName).replace(/^Build_/i, "").replace(/_C$/i, "");
  s = s.replace(/_0?(\d+)$/, " ($1)");
  s = s.replace(/Mk(\d+)/gi, " Mk. $1");
  s = s.replace(/([a-z])([A-Z])/g, "$1 $2");
  s = s.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return s;
}

function friendlyMachineTitle(m) {
  if (!m) return "";
  if (!uiPrefs.simpleMode) return m.displayName || m.name;
  const dn = (m.displayName || "").trim();
  if (dn && !/^Build_/i.test(dn)) {
    return dn.replace(/\bMk(\d+)\b/g, "Mk. $1");
  }
  return formatReadableName(m.name);
}

function friendlyDonorTitle(d) {
  if (!d) return "";
  if (!uiPrefs.simpleMode) return `${d.displayName} (${d.name})`;
  const dn = (d.displayName || "").trim();
  return dn && !/^Build_/i.test(dn) ? dn.replace(/\bMk(\d+)\b/g, "Mk. $1") : formatReadableName(d.name);
}

function modeLabel(modeId) {
  const found = MODES.find((x) => x.id === modeId);
  if (!found) return modeId;
  return uiPrefs.simpleMode ? found.simple : found.adv;
}

function friendlyTierLabel(tier) {
  if (!uiPrefs.simpleMode) return tier;
  if (tier === "T1_DROP_IN") return "Drop-In Match";
  if (tier === "T2_OFFSET_OR_ANIM") return "Needs Alignment";
  if (tier === "T3_FLUID_OR_STRUCTURAL") return "Pipe Mismatch";
  return "Alpha Only";
}

function friendlyPortText(port, idx, allPorts) {
  return uiPrefs.simpleMode ? friendlyPortLabel(port, idx, allPorts) : (port.name || port.type);
}

function defaultOverrideFor(machine) {
  return {
    id: machine.id,
    name: machine.name,
    mode: "Skip",
    alphaClassPath: machine.alphaClassPath || "",
    modernClassPath: machine.modernClassPath || "",
    cloneLogicFrom: machine.modernClassPath || "",
    customDisplayName: "",
    customCategory: machine.category || "Production",
    powerOverrideMw: null,
    speedMultiplier: 1.0,
    disableFluids: false,
    retrofitModernPipePort: false,
    animationMode: machine.hasSkeletalMesh ? "AutoGeneric" : "StaticOnly",
    meshOffset: [0, 0, 0],
    meshYaw: 0,
    meshScale: 1.0,
    ports: (machine.alphaPorts || []).map((p) => ({
      name: p.name,
      type: p.type,
      dir: p.dir,
      pos: [...p.pos],
      rot: [...(p.rot || [0, 0, 0])],
      enabled: true,
      isRetrofitted: false,
    })),
  };
}

function getOverride(machine) {
  if (!overridesById[machine.id]) {
    overridesById[machine.id] = defaultOverrideFor(machine);
  }
  return overridesById[machine.id];
}

function isEdited(ov) {
  return ov && ov.mode !== "Skip";
}

function saveDraft() {
  try {
    const compact = {};
    for (const [id, ov] of Object.entries(overridesById)) {
      if (ov.mode !== "Skip" || ov.disableFluids || ov.retrofitModernPipePort || ov.meshOffset.some((v) => v !== 0)) {
        compact[id] = ov;
      }
    }
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        catalogHash: catalog?.buildHash || "",
        machines: compact,
      })
    );
  } catch {
    // ignore storage errors
  }
}

function loadDraft(expectedHash) {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw || typeof raw !== "object" || !raw.machines) return {};
    if (expectedHash && raw.catalogHash && raw.catalogHash !== expectedHash) {
      return raw.machines;
    }
    return raw.machines;
  } catch {
    return {};
  }
}

function buildOverridesPayload() {
  const machines = {};
  for (const [id, ov] of Object.entries(overridesById)) {
    if (ov.mode === "Skip") continue;
    machines[id] = ov;
  }
  return {
    schemaVersion: 1,
    catalogHash: catalog?.buildHash || "",
    exportedAt: new Date().toISOString(),
    enabledCount: Object.keys(machines).length,
    machines,
  };
}

function nearestModernPort(port, machine) {
  const mPorts = machine?.modernPorts || [];
  let best = null;
  let bestD = Infinity;
  for (const mp of mPorts) {
    if (mp.type !== port.type) continue;
    const d = Math.hypot(mp.pos[0] - port.pos[0], mp.pos[1] - port.pos[1], mp.pos[2] - port.pos[2]);
    if (d < bestD) {
      bestD = d;
      best = mp;
    }
  }
  return best ? { port: best, dist: Math.round(bestD * 10) / 10 } : null;
}

async function fetchMesh(machine) {
  if (!machine) return null;
  if (meshCache.has(machine.id)) return meshCache.get(machine.id);
  const url = `./${machine.meshFile}?v=${encodeURIComponent(catalog?.buildHash || CATALOG_VERSION_PARAM)}`;
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) return null;
  const data = await resp.json();
  meshCache.set(machine.id, data);
  return data;
}

export async function renderAlphaStudio(container, showToast) {
  activeToast = showToast || (() => {});
  container.innerHTML = `<div class="as-loading">Loading Alpha Catalog (${CATALOG_VERSION_PARAM})...</div>`;

  if (!catalog) {
    try {
      const resp = await fetch(`./alpha_catalog.json?v=${CATALOG_VERSION_PARAM}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      catalog = await resp.json();
      const draft = loadDraft(catalog.buildHash);
      for (const m of catalog.buildables || []) {
        overridesById[m.id] = draft[m.id] ? { ...defaultOverrideFor(m), ...draft[m.id] } : defaultOverrideFor(m);
      }
      if (!selectedId && catalog.buildables?.length) {
        const preferred = catalog.buildables.find((b) => b.name === "Build_GeneratorCoal") || catalog.buildables[0];
        selectedId = preferred.id;
      }
    } catch (err) {
      container.innerHTML = `<div class="as-loading">Failed to load alpha_catalog.json: ${esc(err.message)}</div>`;
      return;
    }
  }

  if (viewport) {
    viewport.destroy();
    viewport = null;
  }

  container.innerHTML = `
    <div class="as-shell">
      <aside class="as-left">
        <div class="as-left-head">
          <input id="as-search" type="search" class="as-input" placeholder="Search machines, foundations, walls..." value="${esc(filterText)}" />
          <select id="as-cat-sel" class="as-select">
            ${CATEGORIES.map((c) => `<option value="${c}" ${filterCategory === c ? "selected" : ""}>${c === "ALL" ? "All Categories" : c}</option>`).join("")}
          </select>
          <div id="as-tier-pills" class="as-pills">
            ${TIERS.map((t) => `<button type="button" class="as-pill ${filterTier === t.id ? "active" : ""}" data-tier="${t.id}">${t.label}</button>`).join("")}
          </div>
          <div id="as-count-line" class="as-count-line"></div>
        </div>
        <div id="as-machine-list" class="as-machine-list"></div>
      </aside>

      <section class="as-center">
        <div class="as-toolbar">
          <div class="as-tb-group">
            <select id="as-render-mode" class="as-select as-select-sm" title="3D Viewing Mode">
              <option value="creases" ${uiPrefs.renderMode === "creases" ? "selected" : ""}>Solid + Creases</option>
              <option value="solid" ${uiPrefs.renderMode === "solid" ? "selected" : ""}>Solid Clay</option>
              <option value="blueprint" ${uiPrefs.renderMode === "blueprint" ? "selected" : ""}>Blueprint CAD</option>
              <option value="xray" ${uiPrefs.renderMode === "xray" ? "selected" : ""}>X-Ray Compare</option>
            </select>
            <button type="button" id="as-focus-flip" class="as-tb-btn" title="Flip Solid vs Ghost Model">Focus: ${uiPrefs.focusModel === "modern" ? "1.2" : "Alpha"}</button>
            <button type="button" id="as-proj-toggle" class="as-tb-btn" title="Toggle Perspective vs Orthographic">Persp</button>
          </div>
          <div class="as-tb-group">
            <button type="button" class="as-tb-btn" data-view="iso">Iso</button>
            <button type="button" class="as-tb-btn" data-view="top">Top</button>
            <button type="button" class="as-tb-btn" data-view="front">Front</button>
            <button type="button" class="as-tb-btn" data-view="side">Side</button>
            <button type="button" class="as-tb-btn" data-view="fit">Fit</button>
          </div>
          <div class="as-tb-group">
            <label class="as-tb-lbl">Grid
              <select id="as-grid-sel" class="as-select as-select-sm">
                <option value="0">Free</option>
                <option value="1">1 cm</option>
                <option value="5">5 cm</option>
                <option value="10">10 cm</option>
                <option value="25" selected>25 cm</option>
                <option value="50">50 cm</option>
                <option value="100">100 cm (1m)</option>
                <option value="400">400 cm</option>
                <option value="800">800 cm (Found.)</option>
              </select>
            </label>
          </div>
          <div class="as-tb-group">
            <label class="as-chk"><input type="checkbox" id="as-ov-alpha" checked /> Alpha</label>
            <label class="as-chk"><input type="checkbox" id="as-ov-modern" checked /> 1.2</label>
            <label class="as-chk"><input type="checkbox" id="as-ov-mports" checked /> 1.2 Ports</label>
            <label class="as-chk"><input type="checkbox" id="as-ov-bounds" checked /> Box</label>
          </div>
          <div class="as-tb-group">
            <button type="button" id="as-tb-autoalign" class="as-tb-btn as-tb-accent">Auto-Align</button>
            <button type="button" id="as-simple-toggle" class="as-tb-btn ${uiPrefs.simpleMode ? "as-tb-simple-on" : ""}" title="Toggle Plain-English Simple Mode vs Technical Advanced Mode">
              ${uiPrefs.simpleMode ? "Simple Labels" : "Advanced"}
            </button>
          </div>
        </div>
        <div class="as-canvas-wrap">
          <canvas id="as-canvas" class="as-canvas"></canvas>
          <div id="as-hud-bar" class="as-hud-bar">LMB Orbit · RMB Pan · Wheel Zoom · Click Port & Drag X/Y/Z/Yaw Gizmo</div>
        </div>
      </section>

      <aside class="as-right">
        <div id="as-right-head" class="as-right-head"></div>
        <div class="as-subtabs">
          <button type="button" class="as-subtab ${activeSubTab === "behavior" ? "active" : ""}" data-tab="behavior">Behavior</button>
          <button type="button" class="as-subtab ${activeSubTab === "ports" ? "active" : ""}" data-tab="ports">Snap Points</button>
          <button type="button" class="as-subtab ${activeSubTab === "transform" ? "active" : ""}" data-tab="transform">Position</button>
          <button type="button" class="as-subtab ${activeSubTab === "sync" ? "active" : ""}" data-tab="sync">Export</button>
        </div>
        <div id="as-right-body" class="as-right-body"></div>
      </aside>
    </div>
  `;

  const canvas = document.getElementById("as-canvas");
  viewport = new AlphaViewport3D(canvas, {
    onSelectPort: (idx) => {
      selectedPortIdx = idx;
      if (activeSubTab !== "ports") {
        activeSubTab = "ports";
        updateSubTabsDOM();
      }
      renderRightPane();
      updateHudBar();
    },
    onPortMoved: () => {
      saveDraft();
      renderRightPanePortsOnly();
      updateHudBar();
    },
  });
  viewport.setRenderMode(uiPrefs.renderMode);
  viewport.setFocusModel(uiPrefs.focusModel);
  viewport.setSimpleMode(uiPrefs.simpleMode);

  bindStaticEvents();
  renderLeftPane();
  await selectMachine(selectedId);
}

function getSelectedMachine() {
  return (catalog?.buildables || []).find((b) => b.id === selectedId) || null;
}

function updateSubTabsDOM() {
  document.querySelectorAll(".as-subtab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === activeSubTab);
  });
}

function bindStaticEvents() {
  document.getElementById("as-search").addEventListener("input", (e) => {
    filterText = e.target.value.trim().toLowerCase();
    renderLeftPane();
  });

  document.getElementById("as-cat-sel").addEventListener("change", (e) => {
    filterCategory = e.target.value;
    renderLeftPane();
  });

  document.getElementById("as-tier-pills").addEventListener("click", (e) => {
    const btn = e.target.closest(".as-pill");
    if (!btn) return;
    filterTier = btn.dataset.tier;
    document.querySelectorAll("#as-tier-pills .as-pill").forEach((p) => {
      p.classList.toggle("active", p.dataset.tier === filterTier);
    });
    renderLeftPane();
  });

  document.getElementById("as-render-mode").addEventListener("change", (e) => {
    uiPrefs.renderMode = e.target.value;
    saveUiPrefs();
    viewport?.setRenderMode(uiPrefs.renderMode);
  });

  document.getElementById("as-focus-flip").addEventListener("click", (e) => {
    uiPrefs.focusModel = uiPrefs.focusModel === "alpha" ? "modern" : "alpha";
    saveUiPrefs();
    e.currentTarget.textContent = `Focus: ${uiPrefs.focusModel === "modern" ? "1.2" : "Alpha"}`;
    viewport?.setFocusModel(uiPrefs.focusModel);
  });

  document.getElementById("as-proj-toggle").addEventListener("click", (e) => {
    const next = viewport?.projection === "ortho" ? "persp" : "ortho";
    viewport?.setProjection(next);
    e.currentTarget.textContent = next === "ortho" ? "Ortho" : "Persp";
  });

  document.querySelectorAll(".as-tb-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewport?.setPresetView(btn.dataset.view);
      const pBtn = document.getElementById("as-proj-toggle");
      if (pBtn && viewport) pBtn.textContent = viewport.projection === "ortho" ? "Ortho" : "Persp";
    });
  });

  document.getElementById("as-grid-sel").addEventListener("change", (e) => {
    viewport?.setGridStep(Number(e.target.value));
  });

  const syncOverlays = () => {
    viewport?.setOverlays({
      showAlpha: document.getElementById("as-ov-alpha").checked,
      showModern: document.getElementById("as-ov-modern").checked,
      showModernPorts: document.getElementById("as-ov-mports").checked,
      showBounds: document.getElementById("as-ov-bounds").checked,
    });
  };
  ["as-ov-alpha", "as-ov-modern", "as-ov-mports", "as-ov-bounds"].forEach((id) => {
    document.getElementById(id).addEventListener("change", syncOverlays);
  });

  document.getElementById("as-tb-autoalign").addEventListener("click", () => {
    const m = getSelectedMachine();
    if (!m) return;
    const ov = getOverride(m);
    ov.meshOffset = [...(m.autoPivotOffset || [0, 0, 0])];
    if (ov.mode === "Skip") ov.mode = "VisualSwap";
    saveDraft();
    viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
    renderLeftPane();
    renderRightPane();
    activeToast(`Auto-aligned ${friendlyMachineTitle(m)} (${ov.meshOffset.join(", ")} cm)`);
  });

  document.getElementById("as-simple-toggle").addEventListener("click", (e) => {
    uiPrefs.simpleMode = !uiPrefs.simpleMode;
    saveUiPrefs();
    e.currentTarget.textContent = uiPrefs.simpleMode ? "Simple Labels" : "Advanced";
    e.currentTarget.classList.toggle("as-tb-simple-on", uiPrefs.simpleMode);
    viewport?.setSimpleMode(uiPrefs.simpleMode);
    renderLeftPane();
    renderRightPane();
    updateHudBar();
  });

  document.querySelectorAll(".as-subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSubTab = btn.dataset.tab;
      updateSubTabsDOM();
      renderRightPane();
    });
  });
}

function filteredMachines() {
  const list = catalog?.buildables || [];
  return list.filter((m) => {
    if (filterCategory !== "ALL" && m.category !== filterCategory) return false;
    if (filterTier === "MODIFIED") {
      if (!isEdited(overridesById[m.id])) return false;
    } else if (filterTier !== "ALL" && m.tier !== filterTier) {
      return false;
    }
    if (filterText) {
      const hay = `${m.name} ${m.displayName} ${friendlyMachineTitle(m)} ${m.category} ${m.modernName || ""}`.toLowerCase();
      if (!hay.includes(filterText)) return false;
    }
    return true;
  });
}

function renderLeftPane() {
  const listEl = document.getElementById("as-machine-list");
  const countEl = document.getElementById("as-count-line");
  if (!listEl) return;

  const items = filteredMachines();
  const editedCount = Object.values(overridesById).filter(isEdited).length;
  countEl.textContent = `${items.length} shown · ${editedCount} configured`;

  listEl.innerHTML = items
    .map((m) => {
      const ov = overridesById[m.id];
      const active = m.id === selectedId ? "active" : "";
      const modeBadge = ov && ov.mode !== "Skip" ? `<span class="as-badge as-badge-mode">${esc(modeLabel(ov.mode))}</span>` : "";
      const sameBadge = m.likelyUnchanged ? `<span class="as-badge as-badge-same">Same as 1.2</span>` : "";
      const fluidBadge = m.fluidMismatch ? `<span class="as-badge as-badge-fluid">${uiPrefs.simpleMode ? "Needs Pipe" : "Pipe Diff"}</span>` : "";
      const deltaTxt = m.modernName ? (uiPrefs.simpleMode ? (m.maxPortDeltaCm <= 25 ? "Close Fit" : `${m.maxPortDeltaCm}cm off`) : `${m.maxPortDeltaCm}cm`) : "Alpha-Only";
      return `
        <button type="button" class="as-m-row ${active}" data-id="${esc(m.id)}">
          <div class="as-m-title">${esc(friendlyMachineTitle(m))}</div>
          <div class="as-m-sub">
            <span>${esc(m.category)} · ${deltaTxt}</span>
            <span class="as-m-badges">${sameBadge}${fluidBadge}${modeBadge}</span>
          </div>
        </button>
      `;
    })
    .join("");

  listEl.querySelectorAll(".as-m-row").forEach((btn) => {
    btn.addEventListener("click", () => selectMachine(btn.dataset.id));
  });
}

async function selectMachine(id) {
  selectedId = id;
  selectedPortIdx = 0;
  const m = getSelectedMachine();
  if (!m) return;
  const ov = getOverride(m);

  renderLeftPane();
  renderRightHead(m, ov);
  renderRightPane();
  updateHudBar();

  viewport?.setScene({ machine: m, meshData: meshCache.get(m.id) || null, override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
  const meshData = await fetchMesh(m);
  if (selectedId === id) {
    viewport?.setScene({ machine: m, meshData, override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
  }
}

function renderRightHead(m) {
  const head = document.getElementById("as-right-head");
  if (!head || !m) return;
  const subLine = uiPrefs.simpleMode
    ? `${m.modernDisplayName ? `Matches Modern: ${m.modernDisplayName}` : "No exact Modern 1.2 twin"}`
    : `${m.name} → ${m.modernName || "No 1.2 match"}`;

  head.innerHTML = `
    <div class="as-rh-top">
      <div>
        <div class="as-rh-name">${esc(friendlyMachineTitle(m))}</div>
        <div class="as-rh-id">${esc(subLine)}</div>
      </div>
      <button type="button" id="as-quick-export" class="as-btn as-btn-primary">Save JSON</button>
    </div>
    <div class="as-rh-meta">
      <span class="as-tag">${esc(friendlyTierLabel(m.tier))}</span>
      <span class="as-tag">${m.hasSkeletalMesh ? "Animated" : "Static"}</span>
      ${m.likelyUnchanged ? `<span class="as-tag as-tag-same">Same as 1.2</span>` : ""}
      ${!uiPrefs.simpleMode && m.modernUsesVAT ? `<span class="as-tag as-tag-warn">1.2 Uses VAT</span>` : ""}
      ${m.fluidMismatch ? `<span class="as-tag as-tag-fluid">${uiPrefs.simpleMode ? "1.2 Uses Pipes" : "Fluid Mismatch"}</span>` : ""}
    </div>
  `;
  document.getElementById("as-quick-export").addEventListener("click", exportOverridesJson);
}

function updateHudBar() {
  const hud = document.getElementById("as-hud-bar");
  const m = getSelectedMachine();
  if (!hud || !m) return;
  const ov = getOverride(m);
  const p = ov.ports[selectedPortIdx];
  if (!p) {
    hud.textContent = "LMB Orbit · RMB Pan · Wheel Zoom · No snap points on this building";
    return;
  }
  const near = nearestModernPort(p, m);
  const deltaStr = near ? ` · 1.2 gap: ${near.dist} cm` : "";
  const pLabel = friendlyPortText(p, selectedPortIdx, ov.ports);
  hud.textContent = `${pLabel}  X:${p.pos[0]}  Y:${p.pos[1]}  Z:${p.pos[2]}  Turn:${p.rot?.[1] || 0}°${deltaStr}`;
}

function renderRightPane() {
  const body = document.getElementById("as-right-body");
  const m = getSelectedMachine();
  if (!body || !m) return;
  const ov = getOverride(m);
  renderRightHead(m);

  if (activeSubTab === "behavior") renderBehaviorTab(body, m, ov);
  else if (activeSubTab === "ports") renderPortsTab(body, m, ov);
  else if (activeSubTab === "transform") renderTransformTab(body, m, ov);
  else renderSyncTab(body);
}

function applySuggestionToOverride(m, ov, modeOverride = null) {
  const sug = m?.suggestion;
  if (!sug) return;
  ov.mode = modeOverride || sug.recommendedMode || "StandaloneMachine";
  if (sug.donorClassPath) ov.cloneLogicFrom = sug.donorClassPath;
  ov.disableFluids = !!sug.disableFluids;
  if (typeof sug.speedMultiplier === "number" && sug.speedMultiplier > 0) {
    ov.speedMultiplier = sug.speedMultiplier;
  }
  if (sug.applyAutoPivot && Array.isArray(m.autoPivotOffset)) {
    ov.meshOffset = [...m.autoPivotOffset];
  } else if (ov.mode === "Skip") {
    ov.meshOffset = [0, 0, 0];
  }
  ov.meshYaw = Number(sug.recommendedYaw) || 0;
  if ((ov.mode === "StandaloneMachine" || ov.mode === "MaterialVariant") && !ov.customDisplayName) {
    ov.customDisplayName = `Alpha ${friendlyMachineTitle(m)}${ov.disableFluids ? " (Dry)" : ""}`;
  }
}

function hasLargeOffset(ov) {
  const o = ov?.meshOffset || [0, 0, 0];
  return Math.abs(o[0] || 0) > 150 || Math.abs(o[1] || 0) > 150 || Math.abs(o[2] || 0) > 150;
}

function renderBehaviorTab(body, m, ov) {
  const donors = (catalog?.modernDonors || []).filter((d) => {
    if (!donorSearchText) return true;
    return `${d.name} ${d.displayName} ${d.category}`.toLowerCase().includes(donorSearchText);
  });
  const sug = m.suggestion || null;
  const sugDonorLabel = sug?.donorDisplayName || formatReadableName(sug?.donorName || "");
  const sugHtml = sug ? `
    <div class="as-sec">
      <div class="as-suggest-card">
        <div class="as-suggest-head">
          <span class="as-lbl">Suggested Fit</span>
          <span class="as-conf as-conf-${esc(sug.confidence || "low")}">${esc(sug.confidence || "low")}</span>
        </div>
        <div class="as-suggest-title">
          <strong>${esc(modeLabel(sug.recommendedMode))}</strong>${sugDonorLabel ? ` → <code>${esc(uiPrefs.simpleMode ? sugDonorLabel : sug.donorName)}</code>` : ""}
        </div>
        <div class="as-suggest-reason">${esc(sug.reason || "")}</div>
        <div class="as-row-btns" style="margin-top:6px;">
          <button type="button" id="as-accept-sug" class="as-btn as-btn-primary">Accept Suggestion</button>
          ${sug.altMode ? `<button type="button" id="as-accept-alt" class="as-btn">Use ${esc(modeLabel(sug.altMode))}</button>` : ""}
        </div>
      </div>
    </div>` : "";

  const advFields = uiPrefs.simpleMode ? `
    <div class="as-sec">
      <div class="as-field-grid">
        <label>In-Game Name <input type="text" id="as-custom-name" class="as-input" value="${esc(ov.customDisplayName)}" placeholder="Alpha ${esc(friendlyMachineTitle(m))}" /></label>
        <label>Build Menu Tab
          <select id="as-custom-cat" class="as-select">
            ${CATEGORIES.filter((c) => c !== "ALL").map((c) => `<option value="${c}" ${ov.customCategory === c ? "selected" : ""}>${c}</option>`).join("")}
          </select>
        </label>
      </div>
      <button type="button" id="as-show-adv-btn" class="as-btn" style="margin-top:6px;">Switch to Advanced Settings (Power, Speed, Animation)...</button>
    </div>` : `
    <div class="as-sec">
      <div class="as-field-grid">
        <label>Custom Name <input type="text" id="as-custom-name" class="as-input" value="${esc(ov.customDisplayName)}" placeholder="${esc(m.displayName)}" /></label>
        <label>Category
          <select id="as-custom-cat" class="as-select">
            ${CATEGORIES.filter((c) => c !== "ALL").map((c) => `<option value="${c}" ${ov.customCategory === c ? "selected" : ""}>${c}</option>`).join("")}
          </select>
        </label>
        <label>Power MW (opt) <input type="number" id="as-power-mw" class="as-input" step="1" value="${ov.powerOverrideMw ?? ""}" placeholder="Auto" /></label>
        <label>Speed Mult <input type="number" id="as-speed-mult" class="as-input" step="0.1" value="${ov.speedMultiplier ?? 1}" /></label>
      </div>
      <label class="as-lbl" style="margin-top:8px;">Animation Handling
        <select id="as-anim-mode" class="as-select">
          <option value="AutoGeneric" ${ov.animationMode === "AutoGeneric" ? "selected" : ""}>AutoGeneric (C++ Idle/Work AnimInstance)</option>
          <option value="StaticOnly" ${ov.animationMode === "StaticOnly" ? "selected" : ""}>StaticOnly (Instanced / No Bones)</option>
          <option value="SkeletalLoop" ${ov.animationMode === "SkeletalLoop" ? "selected" : ""}>SkeletalLoop (Force Skeletal Component)</option>
          <option value="KeepModernVAT" ${ov.animationMode === "KeepModernVAT" ? "selected" : ""}>KeepModernVAT (1.2 Mesh Only)</option>
        </select>
      </label>
    </div>`;

  body.innerHTML = `
    ${sugHtml}
    ${hasLargeOffset(ov) ? `<div class="as-warn-banner">Large model shift (${ov.meshOffset.join(", ")} cm) — verify in 3D or reset under Shift/Rotate.</div>` : ""}
    <div class="as-sec">
      <div class="as-lbl">How Should This Building Work?</div>
      <div class="as-mode-grid">
        ${MODES.map((md) => `<button type="button" class="as-mode-btn ${ov.mode === md.id ? "active" : ""}" data-mode="${md.id}">${uiPrefs.simpleMode ? md.simple : md.adv}</button>`).join("")}
      </div>
    </div>

    <div class="as-sec">
      <div class="as-lbl">Fluids &amp; Pipe Inputs</div>
      <label class="as-toggle-card">
        <input type="checkbox" id="as-disable-fluids" ${ov.disableFluids ? "checked" : ""} />
        <div>
          <strong>Turn Off Fluids Entirely</strong>
          <small>Removes pipe inputs/outputs (great for dry Alpha Coal Generator).</small>
        </div>
      </label>
      <div class="as-row-btns">
        <button type="button" id="as-dry-standalone" class="as-btn">Dry + New Building</button>
        <button type="button" id="as-add-retro-pipe" class="as-btn">+ Place Pipe Input</button>
      </div>
      ${!uiPrefs.simpleMode ? `
      <label class="as-toggle-card">
        <input type="checkbox" id="as-retro-pipe-mesh" ${ov.retrofitModernPipePort ? "checked" : ""} />
        <div>
          <strong>Attach Modern Pipe Collar Mesh</strong>
          <small>Visual pipe socket at custom pipe port position.</small>
        </div>
      </label>` : ""}
    </div>

    <div class="as-sec">
      <div class="as-lbl">${uiPrefs.simpleMode ? "Copy Behavior From Modern 1.2 Building" : "Behavior / Logic Donor (for New Machine or Swap)"}</div>
      <input type="search" id="as-donor-search" class="as-input" placeholder="Search 1.2 building..." value="${esc(donorSearchText)}" />
      <select id="as-donor-sel" class="as-select">
        <option value="">-- Use Default / None --</option>
        ${donors.slice(0, 120).map((d) => `<option value="${esc(d.classPath)}" ${ov.cloneLogicFrom === d.classPath ? "selected" : ""}>${esc(friendlyDonorTitle(d))}</option>`).join("")}
      </select>
    </div>
    ${advFields}
  `;

  const sugAcceptBtn = document.getElementById("as-accept-sug");
  if (sugAcceptBtn) {
    sugAcceptBtn.addEventListener("click", () => {
      applySuggestionToOverride(m, ov, null);
      saveDraft();
      viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
      renderLeftPane();
      renderRightPane();
      activeToast(`Applied suggestion: ${modeLabel(ov.mode)}`);
    });
  }
  const sugAltBtn = document.getElementById("as-accept-alt");
  if (sugAltBtn) {
    sugAltBtn.addEventListener("click", () => {
      applySuggestionToOverride(m, ov, m.suggestion?.altMode);
      saveDraft();
      viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
      renderLeftPane();
      renderRightPane();
      activeToast(`Applied mode: ${modeLabel(ov.mode)}`);
    });
  }

  body.querySelectorAll(".as-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      ov.mode = btn.dataset.mode;
      saveDraft();
      renderLeftPane();
      renderRightPane();
    });
  });

  document.getElementById("as-disable-fluids").addEventListener("change", (e) => {
    ov.disableFluids = e.target.checked;
    if (ov.disableFluids && ov.mode === "Skip") ov.mode = "StandaloneMachine";
    saveDraft();
    viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
    renderLeftPane();
  });

  document.getElementById("as-dry-standalone").addEventListener("click", () => {
    ov.disableFluids = true;
    ov.retrofitModernPipePort = false;
    ov.mode = "StandaloneMachine";
    if (!ov.customDisplayName) ov.customDisplayName = `Alpha ${friendlyMachineTitle(m)} (Dry)`;
    saveDraft();
    viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
    renderLeftPane();
    renderRightPane();
    activeToast("Configured as Dry New Building");
  });

  document.getElementById("as-add-retro-pipe").addEventListener("click", () => placeRetrofittedPipePort(m, ov));

  const retroChk = document.getElementById("as-retro-pipe-mesh");
  if (retroChk) {
    retroChk.addEventListener("change", (e) => {
      ov.retrofitModernPipePort = e.target.checked;
      if (ov.retrofitModernPipePort && ov.mode === "Skip") ov.mode = "RetrofitSwap";
      saveDraft();
      renderLeftPane();
    });
  }

  document.getElementById("as-donor-search").addEventListener("input", (e) => {
    donorSearchText = e.target.value.trim().toLowerCase();
    renderBehaviorTab(body, m, ov);
    const inp = document.getElementById("as-donor-search");
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });

  document.getElementById("as-donor-sel").addEventListener("change", (e) => {
    ov.cloneLogicFrom = e.target.value;
    if (ov.mode === "Skip" && ov.cloneLogicFrom) ov.mode = "StandaloneMachine";
    saveDraft();
    renderLeftPane();
  });

  document.getElementById("as-custom-name").addEventListener("input", (e) => { ov.customDisplayName = e.target.value; saveDraft(); });
  document.getElementById("as-custom-cat").addEventListener("change", (e) => { ov.customCategory = e.target.value; saveDraft(); });

  const showAdvBtn = document.getElementById("as-show-adv-btn");
  if (showAdvBtn) {
    showAdvBtn.addEventListener("click", () => {
      uiPrefs.simpleMode = false;
      saveUiPrefs();
      const sBtn = document.getElementById("as-simple-toggle");
      if (sBtn) {
        sBtn.textContent = "Advanced";
        sBtn.classList.remove("as-tb-simple-on");
      }
      viewport?.setSimpleMode(false);
      renderLeftPane();
      renderRightPane();
      updateHudBar();
    });
  } else {
    document.getElementById("as-power-mw")?.addEventListener("input", (e) => {
      ov.powerOverrideMw = e.target.value === "" ? null : Number(e.target.value);
      saveDraft();
    });
    document.getElementById("as-speed-mult")?.addEventListener("input", (e) => { ov.speedMultiplier = Number(e.target.value) || 1; saveDraft(); });
    document.getElementById("as-anim-mode")?.addEventListener("change", (e) => { ov.animationMode = e.target.value; saveDraft(); });
  }
}

function placeRetrofittedPipePort(m, ov) {
  const modernPipe = (m.modernPorts || []).find((p) => p.type === "pipe");
  const pos = modernPipe ? [...modernPipe.pos] : [0, 0, 150];
  const rot = modernPipe ? [...(modernPipe.rot || [0, 0, 0])] : [0, 0, 0];
  ov.ports.push({
    name: `RetroPipe_${ov.ports.filter((p) => p.type === "pipe").length + 1}`,
    type: "pipe",
    dir: modernPipe?.dir || "input",
    pos,
    rot,
    enabled: true,
    isRetrofitted: true,
  });
  ov.disableFluids = false;
  ov.retrofitModernPipePort = true;
  if (ov.mode === "Skip" || ov.mode === "VisualSwap") ov.mode = "RetrofitSwap";
  selectedPortIdx = ov.ports.length - 1;
  activeSubTab = "ports";
  updateSubTabsDOM();
  saveDraft();
  viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
  renderLeftPane();
  renderRightPane();
  updateHudBar();
  activeToast("Added pipe input — drag the X/Y/Z arrows in 3D!");
}

function renderPortsTab(body, m, ov) {
  const ports = ov.ports || [];
  if (selectedPortIdx >= ports.length) selectedPortIdx = Math.max(0, ports.length - 1);
  const sel = ports[selectedPortIdx];
  const near = sel ? nearestModernPort(sel, m) : null;

  body.innerHTML = `
    <div class="as-sec">
      <div class="as-row-btns">
        <button type="button" id="as-port-add" class="as-btn">+ Add Snap Point</button>
        <button type="button" id="as-port-retro" class="as-btn">+ Add Pipe Input</button>
      </div>
      <div class="as-port-list">
        ${ports.length === 0 ? `<div class="as-muted">No snap points on this building.</div>` : ""}
        ${ports
          .map(
            (p, i) => `
          <button type="button" class="as-port-row ${i === selectedPortIdx ? "active" : ""}" data-pidx="${i}">
            <span>${esc(friendlyPortText(p, i, ports))}</span>
            <span class="as-port-meta">(${p.pos[0]}, ${p.pos[1]}, ${p.pos[2]}) cm</span>
          </button>`
          )
          .join("")}
      </div>
    </div>

    ${
      sel
        ? `
    <div class="as-sec" id="as-port-editor">
      <div class="as-lbl">Selected: ${esc(friendlyPortText(sel, selectedPortIdx, ports))}</div>
      <div class="as-field-grid">
        ${!uiPrefs.simpleMode ? `<label>Internal Name <input type="text" id="as-p-name" class="as-input" value="${esc(sel.name)}" /></label>` : ""}
        <label>Type
          <select id="as-p-type" class="as-select">
            ${["conveyor", "pipe", "power", "other"].map((t) => `<option value="${t}" ${sel.type === t ? "selected" : ""}>${t}</option>`).join("")}
          </select>
        </label>
        <label>Flow
          <select id="as-p-dir" class="as-select">
            ${["input", "output", "any"].map((d) => `<option value="${d}" ${sel.dir === d ? "selected" : ""}>${d}</option>`).join("")}
          </select>
        </label>
        <label class="as-chk" style="margin-top:18px;"><input type="checkbox" id="as-p-en" ${sel.enabled !== false ? "checked" : ""} /> Active</label>
      </div>
      <div class="as-vec-grid">
        <label>X (cm) <input type="number" id="as-p-x" class="as-input" step="5" value="${sel.pos[0]}" /></label>
        <label>Y (cm) <input type="number" id="as-p-y" class="as-input" step="5" value="${sel.pos[1]}" /></label>
        <label>Z (cm) <input type="number" id="as-p-z" class="as-input" step="5" value="${sel.pos[2]}" /></label>
        <label>Turn° <input type="number" id="as-p-yaw" class="as-input" step="15" value="${sel.rot?.[1] || 0}" /></label>
      </div>
      <div class="as-row-btns" style="margin-top:8px;">
        <button type="button" id="as-p-snap12" class="as-btn" ${near ? "" : "disabled"}>Snap to 1.2${near ? ` (${near.dist}cm)` : ""}</button>
        <button type="button" id="as-p-del" class="as-btn as-btn-danger">Delete</button>
      </div>
    </div>`
        : ""
    }
  `;

  document.getElementById("as-port-add").addEventListener("click", () => {
    ov.ports.push({
      name: `CustomPort_${ov.ports.length + 1}`,
      type: "conveyor",
      dir: "input",
      pos: [0, 0, 100],
      rot: [0, 0, 0],
      enabled: true,
      isRetrofitted: true,
    });
    if (ov.mode === "Skip") ov.mode = "RetrofitSwap";
    selectedPortIdx = ov.ports.length - 1;
    saveDraft();
    viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
    renderRightPane();
    updateHudBar();
  });

  document.getElementById("as-port-retro").addEventListener("click", () => placeRetrofittedPipePort(m, ov));

  body.querySelectorAll(".as-port-row").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedPortIdx = Number(btn.dataset.pidx);
      viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
      renderRightPane();
      updateHudBar();
    });
  });

  if (sel) {
    const syncPort = () => {
      if (ov.mode === "Skip") ov.mode = "RetrofitSwap";
      saveDraft();
      viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
      updateHudBar();
      renderLeftPane();
    };
    document.getElementById("as-p-name")?.addEventListener("input", (e) => { sel.name = e.target.value; syncPort(); });
    document.getElementById("as-p-type").addEventListener("change", (e) => { sel.type = e.target.value; syncPort(); });
    document.getElementById("as-p-dir").addEventListener("change", (e) => { sel.dir = e.target.value; syncPort(); });
    document.getElementById("as-p-en").addEventListener("change", (e) => { sel.enabled = e.target.checked; syncPort(); });
    document.getElementById("as-p-x").addEventListener("input", (e) => { sel.pos[0] = Number(e.target.value) || 0; syncPort(); });
    document.getElementById("as-p-y").addEventListener("input", (e) => { sel.pos[1] = Number(e.target.value) || 0; syncPort(); });
    document.getElementById("as-p-z").addEventListener("input", (e) => { sel.pos[2] = Number(e.target.value) || 0; syncPort(); });
    document.getElementById("as-p-yaw").addEventListener("input", (e) => { sel.rot = [0, Number(e.target.value) || 0, 0]; syncPort(); });

    const snapBtn = document.getElementById("as-p-snap12");
    if (snapBtn && near) {
      snapBtn.addEventListener("click", () => {
        sel.pos = [...near.port.pos];
        sel.rot = [...(near.port.rot || [0, 0, 0])];
        syncPort();
        renderRightPane();
        activeToast(`Snapped to Modern 1.2 port`);
      });
    }
    document.getElementById("as-p-del").addEventListener("click", () => {
      ov.ports.splice(selectedPortIdx, 1);
      selectedPortIdx = Math.max(0, selectedPortIdx - 1);
      syncPort();
      renderRightPane();
    });
  }
}

function renderRightPanePortsOnly() {
  if (activeSubTab !== "ports") return;
  const m = getSelectedMachine();
  if (!m) return;
  const ov = getOverride(m);
  const sel = ov.ports[selectedPortIdx];
  if (!sel) return;
  const xEl = document.getElementById("as-p-x");
  const yEl = document.getElementById("as-p-y");
  const zEl = document.getElementById("as-p-z");
  const yawEl = document.getElementById("as-p-yaw");
  if (xEl) xEl.value = sel.pos[0];
  if (yEl) yEl.value = sel.pos[1];
  if (zEl) zEl.value = sel.pos[2];
  if (yawEl) yawEl.value = sel.rot?.[1] || 0;
}

function renderTransformTab(body, m, ov) {
  const warnHtml = hasLargeOffset(ov)
    ? `<div class="as-warn-banner">Large offset (&gt;150 cm): [${ov.meshOffset.join(", ")}] — click Center XY on 1.2 or Ground Z=0 if misaligned.</div>`
    : "";
  body.innerHTML = `
    <div class="as-sec">
      <div class="as-lbl">Shift / Rotate Alpha Model (Live 3D Preview)</div>
      ${warnHtml}
      <div class="as-vec-grid">
        <label>Offset X <input type="number" id="as-m-ox" class="as-input" step="10" value="${ov.meshOffset[0]}" /></label>
        <label>Offset Y <input type="number" id="as-m-oy" class="as-input" step="10" value="${ov.meshOffset[1]}" /></label>
        <label>Offset Z <input type="number" id="as-m-oz" class="as-input" step="10" value="${ov.meshOffset[2]}" /></label>
        <label>Turn° <input type="number" id="as-m-yaw" class="as-input" step="15" value="${ov.meshYaw}" /></label>
      </div>
      <div class="as-row-btns" style="margin-top:8px;">
        <button type="button" id="as-m-rot-l" class="as-btn">-90°</button>
        <button type="button" id="as-m-rot-180" class="as-btn">Flip 180°</button>
        <button type="button" id="as-m-rot-r" class="as-btn">+90°</button>
        <button type="button" id="as-m-ground" class="as-btn">Ground Z=0</button>
        <button type="button" id="as-m-center-xy" class="as-btn">Center XY on 1.2</button>
      </div>
      <label class="as-lbl" style="margin-top:8px;">Scale <input type="number" id="as-m-scale" class="as-input" step="0.05" min="0.1" max="5" value="${ov.meshScale}" /></label>
      <div class="as-row-btns" style="margin-top:10px;">
        <button type="button" id="as-m-auto" class="as-btn">Auto-Align to 1.2 (${(m.autoPivotOffset || [0, 0, 0]).join(", ")})</button>
        <button type="button" id="as-m-reset" class="as-btn as-btn-danger">Reset Building</button>
      </div>
    </div>
  `;

  const syncMesh = () => {
    if (ov.mode === "Skip") ov.mode = "VisualSwap";
    saveDraft();
    viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: ov, selectedPortIdx, simpleMode: uiPrefs.simpleMode });
    renderLeftPane();
  };
  document.getElementById("as-m-ox").addEventListener("input", (e) => { ov.meshOffset[0] = Number(e.target.value) || 0; syncMesh(); });
  document.getElementById("as-m-oy").addEventListener("input", (e) => { ov.meshOffset[1] = Number(e.target.value) || 0; syncMesh(); });
  document.getElementById("as-m-oz").addEventListener("input", (e) => { ov.meshOffset[2] = Number(e.target.value) || 0; syncMesh(); });
  document.getElementById("as-m-yaw").addEventListener("input", (e) => { ov.meshYaw = Number(e.target.value) || 0; syncMesh(); });
  document.getElementById("as-m-scale").addEventListener("input", (e) => { ov.meshScale = Number(e.target.value) || 1; syncMesh(); });

  const normYaw = (d) => (((Number(ov.meshYaw) || 0) + d) % 360 + 540) % 360 - 180;
  document.getElementById("as-m-rot-l").addEventListener("click", () => { ov.meshYaw = normYaw(-90); syncMesh(); renderRightPane(); });
  document.getElementById("as-m-rot-180").addEventListener("click", () => { ov.meshYaw = normYaw(180); syncMesh(); renderRightPane(); });
  document.getElementById("as-m-rot-r").addEventListener("click", () => { ov.meshYaw = normYaw(90); syncMesh(); renderRightPane(); });
  document.getElementById("as-m-ground").addEventListener("click", () => { ov.meshOffset[2] = 0; syncMesh(); renderRightPane(); });
  document.getElementById("as-m-center-xy").addEventListener("click", () => {
    const meshData = meshCache.get(m.id);
    const ab = meshData?.alpha?.bounds || m.bounds;
    const mb = meshData?.modern?.bounds;
    if (ab?.min && mb?.min) {
      const aCx = (ab.min[0] + ab.max[0]) * 0.5;
      const aCy = (ab.min[1] + ab.max[1]) * 0.5;
      const mCx = (mb.min[0] + mb.max[0]) * 0.5;
      const mCy = (mb.min[1] + mb.max[1]) * 0.5;
      ov.meshOffset[0] = Math.round((mCx - aCx) * 10) / 10;
      ov.meshOffset[1] = Math.round((mCy - aCy) * 10) / 10;
      syncMesh();
      renderRightPane();
      activeToast(`Centered XY on 1.2 (${ov.meshOffset[0]}, ${ov.meshOffset[1]} cm)`);
    } else {
      ov.meshOffset[0] = 0;
      ov.meshOffset[1] = 0;
      syncMesh();
      renderRightPane();
    }
  });

  document.getElementById("as-m-auto").addEventListener("click", () => {
    ov.meshOffset = [...(m.autoPivotOffset || [0, 0, 0])];
    syncMesh();
    renderRightPane();
  });
  document.getElementById("as-m-reset").addEventListener("click", () => {
    overridesById[m.id] = defaultOverrideFor(m);
    saveDraft();
    viewport?.setScene({ machine: m, meshData: meshCache.get(m.id), override: overridesById[m.id], selectedPortIdx, simpleMode: uiPrefs.simpleMode });
    renderLeftPane();
    renderRightPane();
    activeToast(`Reset ${friendlyMachineTitle(m)}`);
  });
}

function renderSyncTab(body) {
  const payload = buildOverridesPayload();
  body.innerHTML = `
    <div class="as-sec">
      <div class="as-lbl">Save &amp; Sync With Mod</div>
      <div class="as-stack-btns">
        <button type="button" id="as-sync-dl" class="as-btn as-btn-primary">Download alpha_overrides.json (${payload.enabledCount} active)</button>
        <button type="button" id="as-sync-link" class="as-btn">${linkedFileHandle ? `Write Linked: ${esc(linkedFileHandle.name)}` : "Link Local alpha_overrides.json (Instant Save)"}</button>
        <label class="as-btn as-file-btn">Import alpha_overrides.json <input type="file" id="as-sync-imp" accept=".json" hidden /></label>
      </div>
    </div>

    <div class="as-sec">
      <div class="as-lbl">Quick Presets</div>
      <div class="as-stack-btns">
        <button type="button" id="as-bulk-sug-new" class="as-btn as-btn-primary">Apply All Suggested Fits (Unedited Only)</button>
        <button type="button" id="as-bulk-sug-all" class="as-btn">Reset &amp; Apply All Suggested Fits</button>
        <button type="button" id="as-bulk-fluid-swap" class="as-btn">Also Swap Fluid Machines (Coal/Fuel/Nuclear/Refinery)</button>
        ${!uiPrefs.simpleMode ? `<button type="button" id="as-bulk-t1" class="as-btn">Enable All T1 Drop-In → 1:1 Swap</button>` : ""}
        ${!uiPrefs.simpleMode ? `<button type="button" id="as-bulk-t4" class="as-btn">Enable All Alpha-Only / Cheat → New Machine</button>` : ""}
        <button type="button" id="as-bulk-clear" class="as-btn as-btn-danger">Reset All Overrides</button>
      </div>
    </div>

    ${!uiPrefs.simpleMode ? `
    <div class="as-sec">
      <div class="as-lbl">Catalog Build: ${esc(catalog?.buildHash || "-")}</div>
      <textarea class="as-json-preview" readonly rows="10">${esc(JSON.stringify(payload, null, 2))}</textarea>
    </div>` : ""}
  `;

  document.getElementById("as-sync-dl").addEventListener("click", exportOverridesJson);

  document.getElementById("as-sync-link").addEventListener("click", async () => {
    try {
      if (!window.showSaveFilePicker) {
        activeToast("File System Access API unavailable here — use Download JSON.");
        return;
      }
      if (!linkedFileHandle) {
        linkedFileHandle = await window.showSaveFilePicker({
          suggestedName: "alpha_overrides.json",
          types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
        });
      }
      const writable = await linkedFileHandle.createWritable();
      await writable.write(JSON.stringify(buildOverridesPayload(), null, 2));
      await writable.close();
      renderSyncTab(body);
      activeToast(`Saved directly to ${linkedFileHandle.name} (run Alpha.Reload in-game!)`);
    } catch (err) {
      if (err?.name !== "AbortError") activeToast(`Link error: ${err.message}`);
    }
  });

  document.getElementById("as-sync-imp").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const incoming = data.machines || {};
      for (const m of catalog.buildables || []) {
        overridesById[m.id] = incoming[m.id] ? { ...defaultOverrideFor(m), ...incoming[m.id] } : defaultOverrideFor(m);
      }
      saveDraft();
      renderLeftPane();
      renderRightPane();
      activeToast(`Imported ${Object.keys(incoming).length} overrides`);
    } catch (err) {
      activeToast(`Import failed: ${err.message}`);
    }
  });

  document.getElementById("as-bulk-sug-new").addEventListener("click", () => {
    let n = 0;
    for (const m of catalog.buildables || []) {
      const ov = getOverride(m);
      if (ov.mode === "Skip" && m.suggestion) {
        applySuggestionToOverride(m, ov, null);
        n++;
      }
    }
    saveDraft();
    renderLeftPane();
    renderRightPane();
    activeToast(`Applied suggested fits to ${n} unconfigured item(s)`);
  });

  document.getElementById("as-bulk-sug-all").addEventListener("click", () => {
    let n = 0;
    for (const m of catalog.buildables || []) {
      const ov = defaultOverrideFor(m);
      overridesById[m.id] = ov;
      if (m.suggestion) {
        applySuggestionToOverride(m, ov, null);
        n++;
      }
    }
    saveDraft();
    renderLeftPane();
    renderRightPane();
    activeToast(`Reset & applied suggested fits across ${n} item(s)`);
  });

  document.getElementById("as-bulk-fluid-swap").addEventListener("click", () => {
    let n = 0;
    for (const m of catalog.buildables || []) {
      if (m.fluidMismatch && m.modernClassPath) {
        const ov = getOverride(m);
        ov.mode = "RetrofitSwap";
        ov.disableFluids = false;
        n++;
      }
    }
    saveDraft();
    renderLeftPane();
    renderRightPane();
    activeToast(`Configured ${n} fluid machine(s) for 1.2-pipe visual swap`);
  });

  document.getElementById("as-bulk-t1")?.addEventListener("click", () => {
    let n = 0;
    for (const m of catalog.buildables || []) {
      if (m.tier === "T1_DROP_IN") {
        getOverride(m).mode = "VisualSwap";
        n++;
      }
    }
    saveDraft();
    renderLeftPane();
    renderRightPane();
    activeToast(`Set ${n} T1 Drop-In buildables to 1:1 Swap`);
  });

  document.getElementById("as-bulk-t4")?.addEventListener("click", () => {
    let n = 0;
    for (const m of catalog.buildables || []) {
      if (m.tier === "T4_ALPHA_ONLY_OR_CHEAT") {
        const ov = getOverride(m);
        ov.mode = "StandaloneMachine";
        if (!ov.customDisplayName) ov.customDisplayName = `Alpha ${friendlyMachineTitle(m)}`;
        n++;
      }
    }
    saveDraft();
    renderLeftPane();
    renderRightPane();
    activeToast(`Set ${n} Alpha-Only/Cheat buildables to New Machine`);
  });

  document.getElementById("as-bulk-clear").addEventListener("click", () => {
    for (const m of catalog.buildables || []) {
      overridesById[m.id] = defaultOverrideFor(m);
    }
    saveDraft();
    renderLeftPane();
    renderRightPane();
    activeToast("Reset all overrides");
  });
}

function exportOverridesJson() {
  const payload = buildOverridesPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "alpha_overrides.json";
  a.click();
  URL.revokeObjectURL(a.href);
  activeToast(`Exported alpha_overrides.json (${payload.enabledCount} buildings)`);
}
