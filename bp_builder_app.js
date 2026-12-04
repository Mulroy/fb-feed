// 3D Blueprint Builder Main Controller (public/bp_builder_app.js)

import { mountSiteNav } from "./site_nav.js?v=20261204_1853";
import { BpViewport3D, transformPointByQuat } from "./bp_viewport_3d.js?v=20261204_1853";
import {
  computePlacement,
  computeBeamPlacement,
  computeZoopTransforms,
  findNearestPort,
  buildSplinePoints,
  intersectRayPlane,
  isDraggableBeam,
  groundOffsetZ,
  isInsideDesignerBounds,
  yawDegToQuat,
  quatToEulerDeg,
  snapNum,
} from "./bp_snapping.js?v=20261204_1853";
import {
  BlueprintState,
  DESIGNER_PRESETS,
  MATERIAL_FINISHES,
  PALETTE_CATEGORIES,
  MATERIAL_FILTERS_BY_CAT,
  DEFAULT_COLLAPSED_GROUPS,
  parseShapeAndFinish,
  getPaletteGroupName,
  filterAndGroupPalette,
  formatTileLabel,
  formatTileSizeBadge,
  nextActorId,
} from "./bp_state.js?v=20261204_1853";
import {
  decodeSbp,
  encodeSbp,
  decodeSbpcfg,
  encodeSbpcfg,
  decodeAssetToken,
} from "./bp_sbp_codec.js?v=20261204_1853";
import { mountPixelArtModal } from "./bp_pixel_art.js?v=20261204_1853";

const CATALOG_VERSION_PARAM = "20261204_1853";

mountSiteNav("blueprint", document.getElementById("bp-app-root"));

const toastEl = document.getElementById("toast");
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2400);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let catalog = null;
let catalogByClass = new Map();
let activeCat = "Foundations";
let activeMaterialByCat = {
  Foundations: "default",
  Walls: "default",
  Architecture: "metal",
};
const collapsedGroups = new Set(DEFAULT_COLLAPSED_GROUPS);
let searchQuery = "";
let activeBuildable = null;

let toolMode = "build"; // build | select | paint | spline
let snapEnabled = true;
let zoopEnabled = false;
let hLocked = false;
let nudgeStepCm = 100;
let rotStepDeg = 90;
let splineMode = "default";
let enforceBounds = true;
let activeYawDeg = 0;
let activeInspectorTab = "inspector"; // inspector | paint | bom

let activePaint = {
  colorSlot: 0,
  swatchId: "SwatchDesc_Slot0",
  swatchPath: "",
  primaryColor: null,
  secondaryColor: null,
  explicitPaint: false,
};
let ghostPlacement = null; // { pos, quat, valid, buildable, beamLength }
let zoopStart = null; // { pos, quat }
let zoopLastResult = null;
let beamStart = null; // { pos, viaDrag }
let beamAxisLock = "auto"; // "auto" | "horizontal" | "vertical"
let lastHoverClientPos = null;
let splineStart = null; // { pos, dir, actorId, portName, type }
let liftStart = null; // { pos, quat, height }

let gizmoStartMap = null;
let gizmoMinZMap = null;

let linkedDirHandle = null;
let linkedFiles = [];

const bpState = new BlueprintState(() => {
  viewport.setScene({ dims: bpState.dims, actors: bpState.actors, selectedIds: bpState.selectedIds });
  renderRightPane();
  updateStatusHud();
});

const viewport = new BpViewport3D(
  document.getElementById("bp-gl-canvas"),
  document.getElementById("bp-overlay-canvas"),
  {
    showGizmo: () => toolMode === "select" && bpState.selectedIds.size > 0,
    wantsMarquee: () => toolMode === "select",
    onGizmoStart: () => {
      bpState.pushUndo();
      gizmoStartMap = new Map();
      gizmoMinZMap = new Map();
      for (const a of bpState.actors) {
        if (!bpState.selectedIds.has(a.id)) continue;
        const bld = a.buildable || catalogByClass.get((a.classPath || "").split(".").pop());
        gizmoStartMap.set(a.id, {
          pos: [...a.pos],
          wireStart: a.wire?.startPos ? [...a.wire.startPos] : null,
          wireEnd: a.wire?.endPos ? [...a.wire.endPos] : null,
        });
        gizmoMinZMap.set(a.id, groundOffsetZ(bld));
      }
    },
    onGizmoDrag: (axisIdx, rawTotalCm) => {
      if (!gizmoStartMap) return 0;
      const step = snapEnabled ? nudgeStepCm : 1;
      const snappedTotal = snapEnabled ? snapNum(rawTotalCm, step) : Math.round(rawTotalCm);
      bpState.setSelectedPositionsFromSnapshot(gizmoStartMap, axisIdx, snappedTotal, gizmoMinZMap);
      return snappedTotal;
    },
    onGizmoEnd: () => {
      gizmoStartMap = null;
      gizmoMinZMap = null;
      bpState.saveDraft();
      renderRightPane();
    },
    onMarqueeSelect: (ids, shift) => {
      if (!shift) bpState.selectedIds.clear();
      for (const id of ids) bpState.selectedIds.add(id);
      viewport.setScene({ selectedIds: bpState.selectedIds });
      renderRightPane();
      updateStatusHud();
    },
    onWheelRotate: (dir) => {
      const delta = dir * rotStepDeg;
      if (toolMode === "select" && bpState.selectedIds.size > 0) {
        bpState.rotateSelected(delta);
      } else {
        activeYawDeg = (activeYawDeg + delta + 360) % 360;
        if (ghostPlacement && !beamStart) {
          ghostPlacement.quat = yawDegToQuat(activeYawDeg);
          viewport.setGhosts([ghostPlacement]);
        }
        updateStatusHud();
      }
    },
    onPointerHover: (e) => handleHover(e),
    onPointerDrag: (e) => handlePointerDrag(e),
    onPointerDragEnd: (e) => handlePointerDragEnd(e),
    onPointerClick: (e) => handleClick(e),
  },
);

function getEffectiveBeamLock(e) {
  if (e?.shiftKey || beamAxisLock === "vertical") return "vertical";
  if (e?.ctrlKey || beamAxisLock === "horizontal") return "horizontal";
  return "auto";
}

function resolveBeamEndPoint(hit, startPos, lockMode) {
  if (lockMode === "vertical") {
    const basis = viewport._cameraBasis();
    let nx = basis.fwd[0];
    let ny = basis.fwd[1];
    const nl = Math.hypot(nx, ny);
    const planeN = nl > 0.1 ? [nx / nl, ny / nl, 0] : [1, 0, 0];
    const vpPt = intersectRayPlane(hit.ray, startPos, planeN);
    if (vpPt) return vpPt;
  }
  if (lockMode === "horizontal") {
    return intersectRayPlane(hit.ray, startPos, [0, 0, 1]) || hit.floorPoint;
  }
  if (hit.actorHit) return hit.actorHit.point;
  return intersectRayPlane(hit.ray, startPos, [0, 0, 1]) || hit.floorPoint;
}

function resolveZoopEndPoint(hit, start, buildable, shiftKey) {
  if (shiftKey) {
    const basis = viewport._cameraBasis();
    let nx = basis.fwd[0];
    let ny = basis.fwd[1];
    const nl = Math.hypot(nx, ny);
    const planeN = nl > 0.1 ? [nx / nl, ny / nl, 0] : [1, 0, 0];
    const vpPt = intersectRayPlane(hit.ray, start.pos, planeN);
    if (vpPt) return vpPt;
  }
  if (buildable?.kind === "wall" || buildable?.kind === "sign") {
    const wallN = transformPointByQuat([1, 0, 0], start.quat);
    const wpPt = intersectRayPlane(hit.ray, start.pos, wallN);
    if (wpPt) return wpPt;
  }
  return intersectRayPlane(hit.ray, start.pos, [0, 0, 1]) || hit.actorHit?.point || hit.floorPoint;
}

function handlePointerDrag(e) {
  if (toolMode !== "build" || !isDraggableBeam(activeBuildable)) return;
  if (!beamStart && ghostPlacement) {
    beamStart = { pos: [...ghostPlacement.pos], viaDrag: true };
  }
  if (beamStart) {
    handleHover(e);
  }
}

function handlePointerDragEnd(e) {
  if (toolMode !== "build" || !isDraggableBeam(activeBuildable)) return;
  if (beamStart && beamStart.viaDrag) {
    handleHover(e);
    if (ghostPlacement && ghostPlacement.valid) {
      const lenCm = ghostPlacement.beamLength || 400;
      bpState.addActors([
        createActorFromBuildable(activeBuildable, ghostPlacement.pos, ghostPlacement.quat, { beamLength: lenCm }),
      ]);
      showToast(`Placed ${activeBuildable.displayName} (${(lenCm / 100).toFixed(1)}m)`);
    } else if (ghostPlacement && !ghostPlacement.valid) {
      showToast("Out of Blueprint Designer bounds (toggle Bounds or switch to Custom)");
    }
    beamStart = null;
    beamAxisLock = "auto";
    viewport.setAlignGuides([]);
    updateStatusHud();
  }
}

function handleHover(e) {
  lastHoverClientPos = { x: e.clientX, y: e.clientY };
  const hit = viewport.raycastScene(e.clientX, e.clientY);

  if (toolMode === "build" && activeBuildable) {
    if (hLocked && ghostPlacement) return; // Frozen for keyboard nudge!

    if (liftStart) {
      const targetZ = hit.actorHit ? hit.actorHit.point[2] : (hit.floorPoint ? 0 : liftStart.pos[2] + 400);
      const dz = Math.max(200, snapNum(targetZ - liftStart.pos[2], 100));
      liftStart.height = dz;
      viewport.setSplinePreview({
        kind: "lift",
        pos: liftStart.pos,
        topTransform: { pos: [0, 0, dz], quat: liftStart.quat },
        valid: true,
      });
      return;
    }

    if (isDraggableBeam(activeBuildable) && beamStart) {
      const lockMode = getEffectiveBeamLock(e);
      const endPt = resolveBeamEndPoint(hit, beamStart.pos, lockMode);
      if (!endPt) return;
      const beamRes = computeBeamPlacement(beamStart.pos, endPt, {
        snapEnabled,
        enforceBounds,
        dims: bpState.dims,
        forceVertical: lockMode === "vertical",
        forceHorizontal: lockMode === "horizontal",
      });
      ghostPlacement = { ...beamRes, buildable: activeBuildable };
      viewport.setAlignGuides([{ a: beamStart.pos, b: beamRes.endPos, color: [0.22, 0.85, 0.98, 0.95] }]);
      viewport.setGhosts([ghostPlacement]);
      updateStatusHud(e);
      return;
    }

    if (zoopEnabled && zoopStart) {
      const endPt = resolveZoopEndPoint(hit, zoopStart, activeBuildable, e.shiftKey);
      if (!endPt) return;
      const zRes = computeZoopTransforms(zoopStart.pos, endPt, activeBuildable, zoopStart.quat, {
        verticalOnly: e.shiftKey,
      });
      zoopLastResult = zRes;
      viewport.setAlignGuides(zRes.guide ? [zRes.guide] : []);
      viewport.setGhosts(
        zRes.transforms.map((xf) => ({
          buildable: activeBuildable,
          pos: xf.pos,
          quat: xf.quat,
          valid: !enforceBounds || isInsideDesignerBounds(xf.pos, bpState.dims, activeBuildable),
        })),
      );
      updateStatusHud();
      return;
    }

    const res = computePlacement({
      hit,
      buildable: activeBuildable,
      yawDeg: activeYawDeg,
      snapEnabled,
      actors: bpState.actors,
      catalogByClass,
      dims: bpState.dims,
      enforceBounds,
    });

    if (!res) {
      viewport.setGhosts([]);
      viewport.setAlignGuides([]);
      return;
    }

    ghostPlacement = isDraggableBeam(activeBuildable)
      ? { ...res, beamLength: 400, buildable: activeBuildable }
      : { ...res, buildable: activeBuildable };
    viewport.setAlignGuides(res.guides || []);
    viewport.setGhosts([ghostPlacement]);
    updateStatusHud();
    return;
  }

  if (toolMode === "spline" && activeBuildable && splineStart) {
    const pt = hit.actorHit ? hit.actorHit.point : hit.floorPoint;
    if (!pt) return;
    const wantPortType = activeBuildable.kind === "pipe" ? "pipe" : activeBuildable.kind === "wire" ? "power" : "conveyor";
    const nearPort = findNearestPort(pt, bpState.actors, catalogByClass, wantPortType, 180);
    const endPos = nearPort ? nearPort.worldPos : [snapNum(pt[0], 50), snapNum(pt[1], 50), Math.max(0, snapNum(pt[2], 50))];
    const endDir = nearPort ? nearPort.worldDir : null;

    if (activeBuildable.kind === "wire") {
      viewport.setSplinePreview({
        kind: "wire",
        pos: splineStart.pos,
        wire: { startPos: splineStart.pos, endPos },
        valid: true,
      });
    } else {
      const pts = buildSplinePoints(splineStart.pos, splineStart.dir, endPos, endDir, splineMode);
      viewport.setSplinePreview({
        kind: activeBuildable.kind === "pipe" ? "pipe" : "belt",
        pos: splineStart.pos,
        points: pts,
        valid: true,
      });
    }
    return;
  }

  viewport.setGhosts([]);
  viewport.setSplinePreview(null);
}

function handleClick(e) {
  const hit = viewport.raycastScene(e.clientX, e.clientY);

  if (toolMode === "select") {
    if (!e.shiftKey) bpState.selectedIds.clear();
    if (hit.actorHit) {
      const id = hit.actorHit.actor.id;
      if (e.shiftKey && bpState.selectedIds.has(id)) bpState.selectedIds.delete(id);
      else bpState.selectedIds.add(id);
    }
    viewport.setScene({ selectedIds: bpState.selectedIds });
    renderRightPane();
    updateStatusHud();
    return;
  }

  if (toolMode === "paint") {
    if (hit.actorHit) {
      bpState.pushUndo();
      const a = hit.actorHit.actor;
      a.customization = { ...activePaint, explicitPaint: true };
      a.dirty = true;
      bpState.saveDraft();
      viewport.setScene({ actors: bpState.actors });
      renderRightPane();
      showToast(`Painted ${hit.actorHit.buildable?.displayName || "piece"}`);
    }
    return;
  }

  if (toolMode === "spline" && activeBuildable) {
    const pt = hit.actorHit ? hit.actorHit.point : hit.floorPoint;
    if (!pt) return;
    const wantPortType = activeBuildable.kind === "pipe" ? "pipe" : activeBuildable.kind === "wire" ? "power" : "conveyor";
    const nearPort = findNearestPort(pt, bpState.actors, catalogByClass, wantPortType, 180);
    const snapPt = nearPort ? nearPort.worldPos : [snapNum(pt[0], 50), snapNum(pt[1], 50), Math.max(0, snapNum(pt[2], 50))];

    if (!splineStart) {
      splineStart = {
        pos: snapPt,
        dir: nearPort ? nearPort.worldDir : null,
        actorId: nearPort?.actorId || null,
        portName: nearPort?.portName || null,
        type: wantPortType,
      };
      showToast("Click destination port or surface to finish spline");
    } else {
      commitSpline(splineStart, {
        pos: snapPt,
        dir: nearPort ? nearPort.worldDir : null,
        actorId: nearPort?.actorId || null,
        portName: nearPort?.portName || null,
      });
      splineStart = null;
      viewport.setSplinePreview(null);
    }
    return;
  }

  if (toolMode === "build" && activeBuildable) {
    if (isDraggableBeam(activeBuildable)) {
      if (!beamStart && ghostPlacement) {
        beamStart = { pos: [...ghostPlacement.pos], viaDrag: false };
        beamAxisLock = "auto";
        showToast("Drag or move to stretch beam · Click to place (Shift = Vertical · Ctrl = Horizontal · C = Cycle)");
      } else if (beamStart && ghostPlacement) {
        if (ghostPlacement.valid) {
          const lenCm = ghostPlacement.beamLength || 400;
          bpState.addActors([
            createActorFromBuildable(activeBuildable, ghostPlacement.pos, ghostPlacement.quat, { beamLength: lenCm }),
          ]);
          showToast(`Placed ${activeBuildable.displayName} (${(lenCm / 100).toFixed(1)}m)`);
        } else {
          showToast("Out of Blueprint Designer bounds (toggle Bounds or switch to Custom)");
        }
        beamStart = null;
        beamAxisLock = "auto";
        viewport.setAlignGuides([]);
        updateStatusHud();
      }
      return;
    }

    if (activeBuildable.kind === "lift") {
      if (!liftStart && ghostPlacement) {
        liftStart = { pos: [...ghostPlacement.pos], quat: [...ghostPlacement.quat], height: 400 };
        showToast("Move/click top height for Conveyor Lift");
      } else if (liftStart) {
        bpState.addActors([createActorFromBuildable(activeBuildable, liftStart.pos, liftStart.quat, {
          topTransform: { pos: [0, 0, liftStart.height || 400], quat: [0, 0, 0, 1] },
        })]);
        liftStart = null;
        viewport.setSplinePreview(null);
      }
      return;
    }

    if (zoopEnabled) {
      if (!zoopStart && ghostPlacement) {
        zoopStart = { pos: [...ghostPlacement.pos], quat: [...ghostPlacement.quat] };
        zoopLastResult = null;
        showToast("Move along 1 axis and click to Zoop (Hold Shift for Vertical)");
      } else if (zoopStart) {
        const zRes = zoopLastResult || computeZoopTransforms(zoopStart.pos, ghostPlacement?.pos || zoopStart.pos, activeBuildable, zoopStart.quat, {
          verticalOnly: e.shiftKey,
        });
        const batch = zRes.transforms
          .filter((xf) => !enforceBounds || isInsideDesignerBounds(xf.pos, bpState.dims, activeBuildable))
          .map((xf) => createActorFromBuildable(activeBuildable, xf.pos, xf.quat));
        bpState.addActors(batch);
        zoopStart = null;
        zoopLastResult = null;
        viewport.setAlignGuides([]);
        showToast(`Zooped ${batch.length}x ${activeBuildable.displayName} along ${zRes.axis.toUpperCase()}`);
        updateStatusHud();
      }
      return;
    }

    if (ghostPlacement && ghostPlacement.valid) {
      bpState.addActors([createActorFromBuildable(activeBuildable, ghostPlacement.pos, ghostPlacement.quat)]);
      if (hLocked) {
        hLocked = false;
        syncToolbarButtons();
      }
    } else if (ghostPlacement && !ghostPlacement.valid) {
      showToast("Out of Blueprint Designer bounds (toggle Bounds or switch to Custom)");
    }
  }
}

function commitSpline(start, end) {
  const b = activeBuildable;
  const isWire = b.kind === "wire";
  if (isWire) {
    bpState.addActors([
      createActorFromBuildable(b, start.pos, [0, 0, 0, 1], {
        wire: {
          startPos: start.pos,
          endPos: end.pos,
          startActorId: start.actorId,
          startPortName: start.portName,
          endActorId: end.actorId,
          endPortName: end.portName,
        },
      }),
    ]);
    return;
  }

  const pts = buildSplinePoints(start.pos, start.dir, end.pos, end.dir, splineMode);
  const conns = [];
  const isPipe = b.kind === "pipe";
  if (start.actorId) {
    conns.push({
      compName: isPipe ? "PipelineConnection0" : "ConveyorAny0",
      type: isPipe ? "pipe" : "conveyor",
      connectedActorId: start.actorId,
      connectedPortName: start.portName,
    });
  }
  if (end.actorId) {
    conns.push({
      compName: isPipe ? "PipelineConnection1" : "ConveyorAny1",
      type: isPipe ? "pipe" : "conveyor",
      connectedActorId: end.actorId,
      connectedPortName: end.portName,
    });
  }
  bpState.addActors([
    createActorFromBuildable(b, start.pos, [0, 0, 0, 1], {
      splinePoints: pts,
      connections: conns,
    }),
  ]);
}

function createActorFromBuildable(b, pos, quat, extra = {}) {
  const actor = {
    id: nextActorId(),
    classPath: decodeAssetToken(b.classPath),
    recipePath: decodeAssetToken(b.recipePath),
    buildable: b,
    pos: [...pos],
    quat: [...quat],
    scale: [1, 1, 1],
    customization: { ...activePaint },
    dirty: true,
    ...extra,
  };
  if (b.kind === "sign" && !actor.sign) {
    const defLayout = catalog?.signLayouts?.[0]?.classPath || "";
    actor.sign = {
      layoutPath: decodeAssetToken(defLayout),
      texts: [{ elementName: "Name", text: "Label" }],
      fgColor: "#ffffff",
      bgColor: "#1e293b",
      auxColor: "#f59e0b",
      emissive: 1.0,
      glossiness: 0.2,
    };
  }
  if (b.kind === "light" && !actor.light) {
    actor.light = { colorSlot: 0, intensity: 1.0 };
  }
  return actor;
}

// =========================================================================
// Palette, Inspector, Swatches, Folder Sync UI
// =========================================================================

function syncActiveBuildableToMaterial(cat, matId) {
  if (!activeBuildable || !catalog?.buildables || matId === "all") return;
  if (activeBuildable.category !== cat) return;
  const { shape } = parseShapeAndFinish(activeBuildable.className, activeBuildable.kind);
  const cand = catalog.buildables.find((b) => {
    if (b.kind !== activeBuildable.kind) return false;
    if (cat === "Architecture" && b.kind !== "roof") return false;
    const p = parseShapeAndFinish(b.className, b.kind);
    return p.shape === shape && (b.kind === "roof" ? (matId === "metal" ? p.finish === "default" && !/_Orange_/i.test(b.className) : p.finish === matId) : p.finish === matId);
  });
  if (cand) activeBuildable = cand;
}

function selectPaletteBuildable(b) {
  activeBuildable = b;
  zoopStart = null;
  zoopLastResult = null;
  beamStart = null;
  beamAxisLock = "auto";
  splineStart = null;
  liftStart = null;
  hLocked = false;
  viewport.setAlignGuides([]);
  if (b.isSpline) {
    setToolMode("spline");
  } else if (toolMode === "select" || toolMode === "paint" || toolMode === "spline") {
    setToolMode("build");
  }
  renderPalette();
  syncToolbarButtons();
}

function renderPalette() {
  const catWrap = document.getElementById("bp-cat-tabs");
  const matWrap = document.getElementById("bp-mat-bar");
  const listWrap = document.getElementById("bp-palette-list");

  catWrap.innerHTML = "";
  for (const cat of PALETTE_CATEGORIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "bp-cat-tab" + (!searchQuery && activeCat === cat ? " active" : "");
    btn.textContent = cat;
    btn.addEventListener("click", () => {
      activeCat = cat;
      searchQuery = "";
      const sInp = document.getElementById("bp-search-input");
      if (sInp && sInp.value) sInp.value = "";
      renderPalette();
    });
    catWrap.appendChild(btn);
  }

  const matOptions = !searchQuery ? MATERIAL_FILTERS_BY_CAT[activeCat] : null;
  const curMat = activeMaterialByCat[activeCat] || "all";
  if (matWrap) {
    if (matOptions) {
      matWrap.classList.remove("hidden");
      matWrap.innerHTML = `<span class="bp-mat-label">${activeCat === "Architecture" ? "Roof:" : "Mat:"}</span>`;
      for (const opt of matOptions) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "bp-mat-pill" + (curMat === opt.id ? " active" : "");
        pill.textContent = opt.label;
        pill.addEventListener("click", () => {
          activeMaterialByCat[activeCat] = opt.id;
          syncActiveBuildableToMaterial(activeCat, opt.id);
          renderPalette();
        });
        matWrap.appendChild(pill);
      }
    } else {
      matWrap.classList.add("hidden");
      matWrap.innerHTML = "";
    }
  }

  const { totalCount, groups, isSearch } = filterAndGroupPalette(catalog?.buildables || [], {
    activeCat,
    matFilter: curMat,
    searchQuery,
  });

  // Auto-expand Foundations group if user actively picked one inside it
  if (activeBuildable && !isSearch) {
    const actGroup = getPaletteGroupName(activeBuildable, activeCat);
    if (activeBuildable.category === activeCat) {
      collapsedGroups.delete(`${activeCat}::${actGroup}`);
    }
  }

  listWrap.innerHTML = "";
  if (isSearch) {
    const sum = document.createElement("div");
    sum.className = "bp-search-summary";
    sum.textContent = `Found ${totalCount} buildable${totalCount === 1 ? "" : "s"} across all categories`;
    listWrap.appendChild(sum);
  }

  for (const grp of groups) {
    const groupKey = `${activeCat}::${grp.name}`;
    const isCollapsed = !isSearch && collapsedGroups.has(groupKey);

    const sec = document.createElement("div");
    sec.className = "bp-pal-group";

    const headBtn = document.createElement("button");
    headBtn.type = "button";
    headBtn.className = "bp-pal-group-head";
    headBtn.innerHTML = `
      <span>${isCollapsed ? "▸" : "▾"} ${esc(grp.name)}</span>
      <span class="bp-pal-group-count">${grp.items.length}</span>
    `;
    headBtn.addEventListener("click", () => {
      if (collapsedGroups.has(groupKey)) collapsedGroups.delete(groupKey);
      else collapsedGroups.add(groupKey);
      renderPalette();
    });
    sec.appendChild(headBtn);

    if (!isCollapsed) {
      const grid = document.createElement("div");
      grid.className = "bp-pal-grid";
      for (const b of grp.items) {
        const tile = document.createElement("button");
        tile.type = "button";
        tile.className = "bp-pal-tile" + (activeBuildable?.id === b.id ? " selected" : "");
        tile.title = `${b.displayName} (${b.className})`;
        const label = formatTileLabel(b, isSearch ? null : activeCat, isSearch ? "all" : curMat);
        const badge = formatTileSizeBadge(b);
        const portCnt = b.ports?.length || 0;
        tile.innerHTML = `
          <div class="bp-pal-tile-name">${esc(label)}</div>
          <div class="bp-pal-tile-meta">
            <span class="bp-pal-badge">${esc(badge)}</span>
            <span>${portCnt ? `${portCnt}p` : esc(b.kind)}</span>
          </div>
        `;
        tile.addEventListener("click", () => selectPaletteBuildable(b));
        grid.appendChild(tile);
      }
      sec.appendChild(grid);
    }

    listWrap.appendChild(sec);
  }
}

function renderRightPane() {
  const body = document.getElementById("bp-right-body");
  document.querySelectorAll(".bp-insp-tab").forEach((el) => {
    el.classList.toggle("active", el.dataset.tab === activeInspectorTab);
  });

  if (activeInspectorTab === "paint") {
    renderPaintTab(body);
    return;
  }
  if (activeInspectorTab === "bom") {
    renderBomAndFilesTab(body);
    return;
  }
  renderInspectorTab(body);
}

function renderInspectorTab(body) {
  const sel = bpState.actors.filter((a) => bpState.selectedIds.has(a.id));
  if (sel.length === 0) {
    body.innerHTML = `
      <div class="bp-sec-card">
        <div class="bp-sec-title">Quick Controls</div>
        <div style="font-size:12px; color:var(--muted); line-height:1.55;">
          <div><strong>LMB</strong>: Place / Select / Marquee</div>
          <div><strong>RMB Drag</strong>: Orbit · <strong>Shift+RMB / MMB</strong>: Pan</div>
          <div><strong>Wheel</strong>: Zoom · <strong>Shift+Wheel / R</strong>: Rotate</div>
          <div><strong>Beams</strong>: Hold <strong>Shift</strong> Vert · <strong>Ctrl</strong> Horiz · <strong>C</strong> Cycle</div>
          <div><strong>G</strong>: Snap / Free Place · <strong>Z</strong>: Zoop</div>
          <div><strong>H</strong>: Lock Ghost &amp; Arrow/PgUp/PgDn Nudge</div>
          <div><strong>F</strong>: Toggle WASD+QE Fly-Cam</div>
        </div>
      </div>
      <div class="bp-sec-card">
        <div class="bp-sec-title">Scene Summary</div>
        <div style="font-size:12.5px;">
          Actors: <strong>${bpState.actors.length}</strong><br/>
          Designer: <strong>${bpState.dims.join(" x ")}</strong> foundations (${bpState.dims[0] * 8}m x ${bpState.dims[1] * 8}m x ${bpState.dims[2] * 8}m)
        </div>
        <button type="button" id="insp-clear-btn" class="bp-tool-btn" style="color:#fca5a5;">🗑️ Clear Canvas</button>
      </div>
    `;
    document.getElementById("insp-clear-btn")?.addEventListener("click", () => {
      if (bpState.actors.length === 0 || confirm("Clear all pieces from the blueprint?")) {
        bpState.clearCanvas();
      }
    });
    return;
  }

  const first = sel[0];
  const bld = first.buildable || catalogByClass.get((first.classPath || "").split(".").pop());
  const [pitch, yaw, roll] = quatToEulerDeg(first.quat);

  body.innerHTML = `
    <div class="bp-sec-card">
      <div class="bp-sec-title">
        <span>${sel.length === 1 ? esc(bld?.displayName || "Selected Piece") : `${sel.length} Pieces Selected`}</span>
      </div>
      <div style="display:flex; gap:5px; flex-wrap:wrap;">
        <button type="button" id="insp-dup-btn" class="bp-mini-btn">📋 Duplicate</button>
        <button type="button" id="insp-mirx-btn" class="bp-mini-btn">↔ Mirror X</button>
        <button type="button" id="insp-miry-btn" class="bp-mini-btn">↕ Mirror Y</button>
        <button type="button" id="insp-rot90-btn" class="bp-mini-btn">↻ +90°</button>
        <button type="button" id="insp-del-btn" class="bp-mini-btn" style="color:#fca5a5;">🗑️ Del</button>
      </div>
    </div>

    ${sel.length === 1 ? `
    <div class="bp-sec-card">
      <div class="bp-sec-title">Transform (UE cm / deg)</div>
      <div class="bp-grid-3">
        <div class="bp-num-field"><label>X</label><input id="tr-x" type="number" step="10" value="${Math.round(first.pos[0] * 10) / 10}" /></div>
        <div class="bp-num-field"><label>Y</label><input id="tr-y" type="number" step="10" value="${Math.round(first.pos[1] * 10) / 10}" /></div>
        <div class="bp-num-field"><label>Z</label><input id="tr-z" type="number" step="10" value="${Math.round(first.pos[2] * 10) / 10}" /></div>
      </div>
      <div class="bp-grid-3">
        <div class="bp-num-field"><label>Pitch</label><input id="tr-p" type="number" step="5" value="${pitch}" /></div>
        <div class="bp-num-field"><label>Yaw</label><input id="tr-yaw" type="number" step="5" value="${yaw}" /></div>
        <div class="bp-num-field"><label>Roll</label><input id="tr-r" type="number" step="5" value="${roll}" /></div>
      </div>
      ${isDraggableBeam(bld) ? `
      <div class="bp-num-field" style="margin-top:6px;">
        <label>Beam Length (cm)</label>
        <input id="tr-beamlen" type="number" min="50" max="4000" step="100" value="${Math.round(first.beamLength ?? 400)}" />
      </div>
      ` : ""}
    </div>
    ` : ""}

    ${first.sign ? `
    <div class="bp-sec-card">
      <div class="bp-sec-title">Sign Config (${sel.length > 1 ? "Applies to Selected Signs" : "Single"})</div>
      <div class="bp-num-field">
        <label>Text / Glyph</label>
        <input id="sg-text" type="text" value="${esc(first.sign.texts?.[0]?.text || "")}" />
      </div>
      <div class="bp-grid-3">
        <div class="bp-num-field"><label>FG Color</label><input id="sg-fg" type="color" value="${first.sign.fgColor || "#ffffff"}" /></div>
        <div class="bp-num-field"><label>BG Color</label><input id="sg-bg" type="color" value="${first.sign.bgColor || "#1f2937"}" /></div>
        <div class="bp-num-field"><label>Aux Color</label><input id="sg-aux" type="color" value="${first.sign.auxColor || "#f59e0b"}" /></div>
      </div>
      <div class="bp-grid-2">
        <div class="bp-num-field"><label>Emission (0..3)</label><input id="sg-em" type="number" min="0" max="3" step="0.1" value="${first.sign.emissive ?? 1}" /></div>
        <div class="bp-num-field"><label>Gloss (0..1)</label><input id="sg-gl" type="number" min="0" max="1" step="0.05" value="${first.sign.glossiness ?? 0.2}" /></div>
      </div>
    </div>
    ` : ""}

    ${first.light ? `
    <div class="bp-sec-card">
      <div class="bp-sec-title">Light Config</div>
      <div class="bp-grid-2">
        <div class="bp-num-field"><label>Color Slot</label><input id="lt-slot" type="number" min="0" max="6" value="${first.light.colorSlot ?? 0}" /></div>
        <div class="bp-num-field"><label>Intensity</label><input id="lt-int" type="number" min="0" max="5" step="0.1" value="${first.light.intensity ?? 1}" /></div>
      </div>
    </div>
    ` : ""}
  `;

  document.getElementById("insp-dup-btn")?.addEventListener("click", () => { bpState.copySelected(); bpState.pasteClipboard(); });
  document.getElementById("insp-mirx-btn")?.addEventListener("click", () => bpState.mirrorSelected("x"));
  document.getElementById("insp-miry-btn")?.addEventListener("click", () => bpState.mirrorSelected("y"));
  document.getElementById("insp-rot90-btn")?.addEventListener("click", () => bpState.rotateSelected(90));
  document.getElementById("insp-del-btn")?.addEventListener("click", () => bpState.deleteSelected());

  if (sel.length === 1) {
    const commitTransform = () => {
      bpState.pushUndo();
      first.pos = [
        parseFloat(document.getElementById("tr-x").value) || 0,
        parseFloat(document.getElementById("tr-y").value) || 0,
        Math.max(0, parseFloat(document.getElementById("tr-z").value) || 0),
      ];
      first.quat = yawDegToQuat(
        parseFloat(document.getElementById("tr-yaw").value) || 0,
        parseFloat(document.getElementById("tr-p").value) || 0,
        parseFloat(document.getElementById("tr-r").value) || 0,
      );
      first.dirty = true;
      bpState.saveDraft();
      viewport.setScene({ actors: bpState.actors });
    };
    for (const id of ["tr-x", "tr-y", "tr-z", "tr-p", "tr-yaw", "tr-r"]) {
      document.getElementById(id)?.addEventListener("change", commitTransform);
    }
    document.getElementById("tr-beamlen")?.addEventListener("change", () => {
      bpState.pushUndo();
      const val = Math.max(50, Math.min(4000, parseFloat(document.getElementById("tr-beamlen").value) || 400));
      first.beamLength = val;
      first.dirty = true;
      bpState.saveDraft();
      viewport.setScene({ actors: bpState.actors });
    });
  }

  if (first.sign) {
    const syncSignFromInputs = () => {
      const txt = document.getElementById("sg-text").value;
      const fg = document.getElementById("sg-fg").value;
      const bg = document.getElementById("sg-bg").value;
      const aux = document.getElementById("sg-aux").value;
      const em = parseFloat(document.getElementById("sg-em").value) || 0;
      const gl = parseFloat(document.getElementById("sg-gl").value) || 0;
      for (const a of sel) {
        if (!a.sign) continue;
        a.sign.texts = [{ elementName: "Name", text: txt }];
        a.sign.fgColor = fg;
        a.sign.bgColor = bg;
        a.sign.auxColor = aux;
        a.sign.emissive = em;
        a.sign.glossiness = gl;
        a.dirty = true;
      }
    };
    for (const id of ["sg-text", "sg-fg", "sg-bg", "sg-aux", "sg-em", "sg-gl"]) {
      const el = document.getElementById(id);
      el?.addEventListener("input", () => {
        syncSignFromInputs();
        viewport.setScene({ actors: bpState.actors });
      });
      el?.addEventListener("change", () => {
        bpState.pushUndo();
        syncSignFromInputs();
        bpState.saveDraft();
        viewport.setScene({ actors: bpState.actors });
      });
    }
  }

  if (first.light) {
    const applyLight = () => {
      bpState.pushUndo();
      first.light.colorSlot = parseInt(document.getElementById("lt-slot").value, 10) || 0;
      first.light.intensity = parseFloat(document.getElementById("lt-int").value) || 1;
      first.dirty = true;
      bpState.saveDraft();
    };
    document.getElementById("lt-slot")?.addEventListener("change", applyLight);
    document.getElementById("lt-int")?.addEventListener("change", applyLight);
  }
}

function getDisplaySwatches() {
  const all = catalog?.swatches || [];
  const slots = [];
  for (const sw of all) {
    if (/^SwatchDesc_Slot(\d+)$/i.test(sw.id)) slots.push(sw);
  }
  slots.sort((a, b) => a.slot - b.slot);
  const concrete = all.find((s) => s.id === "SwatchDesc_Concrete");
  const custom = all.find((s) => s.id === "SwatchDesc_Custom");
  return [...slots.slice(0, 16), concrete, custom].filter(Boolean);
}

function renderPaintTab(body) {
  const swatches = getDisplaySwatches();
  body.innerHTML = `
    <div class="bp-sec-card">
      <div class="bp-sec-title">Customizer Swatches</div>
      <div class="bp-swatch-grid">
        ${swatches.map((sw) => `
          <button type="button" class="bp-swatch-btn ${activePaint.swatchId === sw.id ? "active" : ""}"
            data-swatch-id="${esc(sw.id)}" data-slot="${sw.slot}" title="${esc(sw.name)}"
            style="background: linear-gradient(135deg, ${sw.primary} 55%, ${sw.secondary} 55%);">
          </button>
        `).join("")}
      </div>
      <div class="bp-grid-2">
        <div class="bp-num-field">
          <label>Custom Primary</label>
          <input id="pt-prim" type="color" value="${activePaint.primaryColor || "#FA9549"}" />
        </div>
        <div class="bp-num-field">
          <label>Custom Secondary</label>
          <input id="pt-sec" type="color" value="${activePaint.secondaryColor || "#5F668C"}" />
        </div>
      </div>
      <div style="display:flex; gap:6px;">
        <button type="button" id="pt-apply-custom" class="bp-mini-btn" style="flex:1;">Use Custom Hex</button>
        <button type="button" id="pt-apply-sel" class="bp-mini-btn" style="flex:1;">Paint Selected (${bpState.selectedIds.size})</button>
      </div>
    </div>

    <div class="bp-sec-card">
      <div class="bp-sec-title">Surface Material Finishes</div>
      <div style="font-size:11.5px; color:var(--muted);">Swap selected Foundations / Walls to matching 1.2 material classes:</div>
      <div style="display:flex; flex-direction:column; gap:5px;">
        ${MATERIAL_FINISHES.map((f) => `<button type="button" class="bp-mini-btn bp-fin-btn" data-fin="${f.id}">${f.label}</button>`).join("")}
      </div>
    </div>
  `;

  body.querySelectorAll(".bp-swatch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const swId = btn.dataset.swatchId;
      const sw = swatches.find((s) => s.id === swId);
      const slot = sw ? sw.slot : parseInt(btn.dataset.slot, 10);
      activePaint = {
        colorSlot: slot,
        swatchId: swId,
        swatchPath: sw?.classPath || "",
        primaryColor: null,
        secondaryColor: null,
        explicitPaint: true,
      };
      if (bpState.selectedIds.size > 0) {
        const n = bpState.paintSelected(activePaint);
        showToast(`Painted ${n} selected piece(s) with ${sw?.name || `Slot ${slot}`}`);
      } else {
        renderPaintTab(body);
      }
    });
  });

  const primEl = document.getElementById("pt-prim");
  const secEl = document.getElementById("pt-sec");
  const syncCustomPaintFromInputs = () => {
    activePaint = {
      colorSlot: 255,
      swatchId: "SwatchDesc_Custom",
      swatchPath: "",
      primaryColor: primEl.value,
      secondaryColor: secEl.value,
      explicitPaint: true,
    };
  };

  for (const el of [primEl, secEl]) {
    el?.addEventListener("input", () => {
      syncCustomPaintFromInputs();
      if (bpState.selectedIds.size > 0) {
        for (const a of bpState.actors) {
          if (!bpState.selectedIds.has(a.id)) continue;
          a.customization = { ...(a.customization || {}), ...activePaint };
          a.dirty = true;
        }
        viewport.setScene({ actors: bpState.actors });
      }
    });
    el?.addEventListener("change", () => {
      syncCustomPaintFromInputs();
      if (bpState.selectedIds.size > 0) {
        bpState.paintSelected(activePaint);
      }
    });
  }

  document.getElementById("pt-apply-custom")?.addEventListener("click", () => {
    syncCustomPaintFromInputs();
    if (bpState.selectedIds.size > 0) {
      const n = bpState.paintSelected(activePaint);
      showToast(`Applied custom color to ${n} selected piece(s)`);
    } else {
      renderPaintTab(body);
    }
  });

  document.getElementById("pt-apply-sel")?.addEventListener("click", () => {
    const paintPatch = { ...activePaint, explicitPaint: true };
    const n = bpState.paintSelected(paintPatch);
    showToast(n ? `Painted ${n} selected piece(s)` : "Select pieces first or switch to Paint tool (X)");
  });

  body.querySelectorAll(".bp-fin-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const n = bpState.applyFinishToSelected(btn.dataset.fin, catalog);
      showToast(n ? `Swapped ${n} piece(s) to ${btn.textContent}` : "No compatible finish swap for selection");
    });
  });
}

function renderBomAndFilesTab(body) {
  const counts = new Map();
  for (const a of bpState.actors) {
    const bld = a.buildable || catalogByClass.get((a.classPath || "").split(".").pop());
    for (const ing of bld?.ingredients || []) {
      const itemNm = decodeAssetToken(ing.itemPath).split(".").pop().replace(/^Desc_/, "").replace(/_C$/, "");
      counts.set(itemNm, (counts.get(itemNm) || 0) + ing.amount);
    }
  }

  body.innerHTML = `
    <div class="bp-sec-card">
      <div class="bp-sec-title">Blueprint Config (.sbpcfg)</div>
      <div class="bp-num-field">
        <label>Description</label>
        <input id="cfg-desc" type="text" value="${esc(bpState.description)}" placeholder="Optional blueprint notes..." />
      </div>
      <div class="bp-grid-2">
        <div class="bp-num-field">
          <label>Icon ID</label>
          <input id="cfg-icon" type="number" min="0" value="${bpState.iconID}" />
        </div>
        <div class="bp-num-field">
          <label>Icon Color</label>
          <input id="cfg-col" type="color" value="#1b6f8e" />
        </div>
      </div>
    </div>

    <div class="bp-sec-card">
      <div class="bp-sec-title">Linked Blueprints Folder</div>
      ${linkedDirHandle ? `
        <div style="font-size:11.5px; color:#6ee7b7;">Linked: <strong>${esc(linkedDirHandle.name)}</strong> (${linkedFiles.length} .sbp)</div>
        <div style="display:flex; gap:5px;">
          <button type="button" id="fs-save-btn" class="bp-tool-btn bp-export-btn" style="flex:1;">💾 Save Directly to Folder</button>
          <button type="button" id="fs-refresh-btn" class="bp-mini-btn">↻</button>
        </div>
        <div class="bp-file-list">
          ${linkedFiles.map((f, idx) => `
            <div class="bp-file-row">
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(f.name)}</span>
              <button type="button" class="bp-mini-btn fs-load-btn" data-idx="${idx}">Load</button>
            </div>
          `).join("")}
        </div>
      ` : `
        <div style="font-size:11.5px; color:var(--muted);">
          Link <code>%LOCALAPPDATA%\\FactoryGame\\Saved\\SaveGames\\blueprints\\&lt;Session&gt;</code> for 1-click Load &amp; Save directly into your game.
        </div>
        <button type="button" id="fs-link-inline" class="bp-tool-btn">📁 Link Blueprints Folder</button>
      `}
    </div>

    <div class="bp-sec-card">
      <div class="bp-sec-title">Build Costs (${bpState.actors.length} Actors)</div>
      <div style="font-size:11.5px; color:#cbd5e1; max-height:180px; overflow-y:auto;">
        ${counts.size === 0 ? "<em>No build costs yet</em>" : [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div>${v}× ${esc(k)}</div>`).join("")}
      </div>
    </div>
  `;

  document.getElementById("cfg-desc")?.addEventListener("input", (e) => { bpState.description = e.target.value; bpState.saveDraft(); });
  document.getElementById("cfg-icon")?.addEventListener("change", (e) => { bpState.iconID = parseInt(e.target.value, 10) || 1; bpState.saveDraft(); });
  document.getElementById("fs-link-inline")?.addEventListener("click", linkBlueprintsFolder);
  document.getElementById("fs-refresh-btn")?.addEventListener("click", refreshLinkedFiles);
  document.getElementById("fs-save-btn")?.addEventListener("click", saveDirectlyToFolder);
  body.querySelectorAll(".fs-load-btn").forEach((btn) => {
    btn.addEventListener("click", () => loadFromLinkedFile(parseInt(btn.dataset.idx, 10)));
  });
}

function setToolMode(m) {
  toolMode = m;
  zoopStart = null;
  zoopLastResult = null;
  beamStart = null;
  beamAxisLock = "auto";
  splineStart = null;
  liftStart = null;
  hLocked = false;
  viewport.setGhosts([]);
  viewport.setSplinePreview(null);
  viewport.setAlignGuides([]);
  syncToolbarButtons();
  updateStatusHud();
}

function syncToolbarButtons() {
  document.getElementById("bp-mode-build").classList.toggle("active", toolMode === "build");
  document.getElementById("bp-mode-select").classList.toggle("active", toolMode === "select");
  document.getElementById("bp-mode-paint").classList.toggle("active", toolMode === "paint");
  document.getElementById("bp-mode-spline").classList.toggle("active", toolMode === "spline");

  const snapBtn = document.getElementById("bp-snap-toggle");
  snapBtn.classList.toggle("active", snapEnabled);
  snapBtn.textContent = snapEnabled ? "🧲 Snap: ON" : "🕊️ Free Place";

  const zoopBtn = document.getElementById("bp-zoop-toggle");
  zoopBtn.classList.toggle("active", zoopEnabled);
  zoopBtn.textContent = zoopEnabled ? "📐 Zoop: ON" : "📐 Zoop: OFF";

  const hBtn = document.getElementById("bp-hlock-toggle");
  hBtn.classList.toggle("active", hLocked);

  const camBtn = document.getElementById("bp-cam-toggle");
  camBtn.classList.toggle("active", viewport.flyMode);
  camBtn.textContent = viewport.flyMode ? "✈️ Fly-Cam" : "🎥 Orbit";

  document.getElementById("bp-bounds-toggle").classList.toggle("active", enforceBounds);
  document.getElementById("bp-undo-btn").disabled = bpState.undoStack.length === 0;
  document.getElementById("bp-redo-btn").disabled = bpState.redoStack.length === 0;
}

function updateStatusHud(ev = null) {
  const hud = document.getElementById("bp-vp-status");
  if (!hud) return;
  const lockMode = getEffectiveBeamLock(ev);
  const modeLabel = lockMode === "vertical" ? "VERTICAL" : lockMode === "horizontal" ? "HORIZONTAL" : "FREE";
  const parts = [
    `Tool: <strong>${toolMode.toUpperCase()}</strong>`,
    `Actors: <strong>${bpState.actors.length}</strong>`,
    `Selected: <strong>${bpState.selectedIds.size}</strong>`,
    `<span id="bp-yaw-reset" style="cursor:pointer; text-decoration:underline dotted;" title="Click to reset Yaw to 0°">Yaw: <strong>${activeYawDeg}°</strong></span>`,
    beamStart && ghostPlacement?.beamLength
      ? `<span style="color:#38bdf8;">BEAM [${modeLabel}]: <strong>${(ghostPlacement.beamLength / 100).toFixed(1)}m</strong> (Shift = Vert · Ctrl = Horiz · C = Cycle · Esc = Cancel)</span>`
      : "",
    zoopStart && zoopLastResult
      ? `<span style="color:#34d399;">ZOOP: <strong>${zoopLastResult.count}x</strong> along <strong>${zoopLastResult.axis.toUpperCase()}</strong> (Shift = Vertical · Esc = Cancel)</span>`
      : "",
    hLocked ? `<span style="color:#facc15;">LOCKED (Arrows / PgUp / PgDn to Nudge · Enter to Place)</span>` : "",
  ].filter(Boolean);
  hud.innerHTML = parts.join(" · ");
  document.getElementById("bp-yaw-reset")?.addEventListener("click", () => {
    activeYawDeg = 0;
    if (ghostPlacement && !beamStart) {
      ghostPlacement.quat = yawDegToQuat(0);
      viewport.setGhosts([ghostPlacement]);
    }
    updateStatusHud();
    showToast("Yaw reset to 0°");
  });
}

// =========================================================================
// File System Access API & Import / Export
// =========================================================================

async function linkBlueprintsFolder() {
  if (!window.showDirectoryPicker) {
    showToast("Folder linking requires Chrome/Edge; use Import/Export buttons instead");
    return;
  }
  try {
    linkedDirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    await refreshLinkedFiles();
    activeInspectorTab = "bom";
    renderRightPane();
    showToast(`Linked folder: ${linkedDirHandle.name}`);
  } catch (err) {
    if (err.name !== "AbortError") showToast(`Folder link failed: ${err.message}`);
  }
}

async function refreshLinkedFiles() {
  if (!linkedDirHandle) return;
  linkedFiles = [];
  for await (const entry of linkedDirHandle.values()) {
    if (entry.kind === "file" && entry.name.toLowerCase().endsWith(".sbp")) {
      linkedFiles.push(entry);
    }
  }
  linkedFiles.sort((a, b) => a.name.localeCompare(b.name));
  renderRightPane();
}

async function loadFromLinkedFile(idx) {
  const fh = linkedFiles[idx];
  if (!fh) return;
  try {
    const file = await fh.getFile();
    const buf = await file.arrayBuffer();
    let cfg = null;
    try {
      const cfgHandle = await linkedDirHandle.getFileHandle(fh.name + "cfg");
      const cfgFile = await cfgHandle.getFile();
      cfg = decodeSbpcfg(await cfgFile.arrayBuffer());
    } catch { }
    const decoded = await decodeSbp(buf);
    bpState.loadDecodedBlueprint(fh.name.replace(/\.sbp$/i, ""), decoded, cfg, catalogByClass);
    document.getElementById("bp-name-input").value = bpState.name;
    syncDesignerSelectFromDims();
    viewport.setPresetView("iso");
    showToast(`Loaded ${fh.name} (${decoded.actors.length} actors)`);
  } catch (err) {
    showToast(`Failed to load ${fh.name}: ${err.message}`);
  }
}

async function saveDirectlyToFolder() {
  if (!linkedDirHandle) return exportBlueprintDownload();
  const safeName = (bpState.name || "New Blueprint").replace(/[\\/:*?"<>|]/g, "_").trim() || "New Blueprint";
  try {
    const sbpBytes = await encodeSbp(bpState, catalog);
    const cfgBytes = encodeSbpcfg({ description: bpState.description, iconID: bpState.iconID, color: bpState.iconColor });

    const sbpHandle = await linkedDirHandle.getFileHandle(`${safeName}.sbp`, { create: true });
    const w1 = await sbpHandle.createWritable();
    await w1.write(sbpBytes);
    await w1.close();

    const cfgHandle = await linkedDirHandle.getFileHandle(`${safeName}.sbpcfg`, { create: true });
    const w2 = await cfgHandle.createWritable();
    await w2.write(cfgBytes);
    await w2.close();

    await refreshLinkedFiles();
    showToast(`Saved ${safeName}.sbp + .sbpcfg directly to ${linkedDirHandle.name}!`);
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
  }
}

async function exportBlueprintDownload() {
  const safeName = (bpState.name || "New Blueprint").replace(/[\\/:*?"<>|]/g, "_").trim() || "New Blueprint";
  const sbpBytes = await encodeSbp(bpState, catalog);
  const cfgBytes = encodeSbpcfg({ description: bpState.description, iconID: bpState.iconID, color: bpState.iconColor });

  const dl = (bytes, filename) => {
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  dl(sbpBytes, `${safeName}.sbp`);
  setTimeout(() => dl(cfgBytes, `${safeName}.sbpcfg`), 220);
  showToast(`Exported ${safeName}.sbp + .sbpcfg (${bpState.actors.length} actors)`);
}

function syncDesignerSelectFromDims() {
  const sel = document.getElementById("bp-designer-select");
  const customWrap = document.getElementById("bp-custom-dims");
  const key = Object.entries(DESIGNER_PRESETS).find(([, d]) => d[0] === bpState.dims[0] && d[1] === bpState.dims[1] && d[2] === bpState.dims[2])?.[0];
  if (key) {
    sel.value = key;
    customWrap.classList.add("hidden");
  } else {
    sel.value = "custom";
    customWrap.classList.remove("hidden");
    document.getElementById("bp-dim-x").value = bpState.dims[0];
    document.getElementById("bp-dim-y").value = bpState.dims[1];
    document.getElementById("bp-dim-z").value = bpState.dims[2];
  }
}

// =========================================================================
// Wire Events & Boot
// =========================================================================

function bindToolbarAndKeys() {
  document.getElementById("bp-name-input").addEventListener("input", (e) => {
    bpState.name = e.target.value;
    bpState.saveDraft();
  });

  document.getElementById("bp-designer-select").addEventListener("change", (e) => {
    const val = e.target.value;
    const customWrap = document.getElementById("bp-custom-dims");
    if (DESIGNER_PRESETS[val]) {
      bpState.dims = [...DESIGNER_PRESETS[val]];
      customWrap.classList.add("hidden");
    } else {
      customWrap.classList.remove("hidden");
      bpState.dims = [
        parseInt(document.getElementById("bp-dim-x").value, 10) || 8,
        parseInt(document.getElementById("bp-dim-y").value, 10) || 8,
        parseInt(document.getElementById("bp-dim-z").value, 10) || 8,
      ];
    }
    viewport.setScene({ dims: bpState.dims });
    bpState.saveDraft();
    renderRightPane();
  });

  for (const [idx, id] of ["bp-dim-x", "bp-dim-y", "bp-dim-z"].entries()) {
    document.getElementById(id).addEventListener("change", (e) => {
      bpState.dims[idx] = Math.max(1, Math.min(32, parseInt(e.target.value, 10) || 6));
      viewport.setScene({ dims: bpState.dims });
      bpState.saveDraft();
    });
  }

  document.getElementById("bp-undo-btn").addEventListener("click", () => { bpState.undo(); syncToolbarButtons(); });
  document.getElementById("bp-redo-btn").addEventListener("click", () => { bpState.redo(); syncToolbarButtons(); });
  document.getElementById("bp-mode-build").addEventListener("click", () => setToolMode("build"));
  document.getElementById("bp-mode-select").addEventListener("click", () => setToolMode("select"));
  document.getElementById("bp-mode-paint").addEventListener("click", () => setToolMode("paint"));
  document.getElementById("bp-mode-spline").addEventListener("click", () => setToolMode("spline"));

  document.getElementById("bp-snap-toggle").addEventListener("click", () => { snapEnabled = !snapEnabled; syncToolbarButtons(); });
  document.getElementById("bp-zoop-toggle").addEventListener("click", () => { zoopEnabled = !zoopEnabled; zoopStart = null; zoopLastResult = null; viewport.setAlignGuides([]); syncToolbarButtons(); updateStatusHud(); });
  document.getElementById("bp-hlock-toggle").addEventListener("click", () => { hLocked = !hLocked; syncToolbarButtons(); updateStatusHud(); });
  document.getElementById("bp-nudge-step").addEventListener("change", (e) => { nudgeStepCm = parseInt(e.target.value, 10) || 100; });
  document.getElementById("bp-rot-step").addEventListener("change", (e) => { rotStepDeg = parseInt(e.target.value, 10) || 90; });
  document.getElementById("bp-spline-mode").addEventListener("change", (e) => { splineMode = e.target.value; });

  document.getElementById("bp-cam-toggle").addEventListener("click", () => { viewport.setFlyMode(!viewport.flyMode); syncToolbarButtons(); });
  document.getElementById("bp-bounds-toggle").addEventListener("click", () => { enforceBounds = !enforceBounds; syncToolbarButtons(); });

  document.getElementById("bp-search-input").addEventListener("input", (e) => { searchQuery = e.target.value.trim(); renderPalette(); });
  document.querySelectorAll(".bp-insp-tab").forEach((btn) => {
    btn.addEventListener("click", () => { activeInspectorTab = btn.dataset.tab; renderRightPane(); });
  });

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => viewport.setPresetView(btn.dataset.view));
  });
  document.getElementById("bp-ortho-btn").addEventListener("click", (e) => {
    const p = viewport.toggleProjection();
    e.target.textContent = p === "ortho" ? "Ortho" : "Persp";
  });
  document.getElementById("bp-rendermode-btn").addEventListener("click", (e) => {
    const m = viewport.cycleRenderMode();
    e.target.textContent = m === "shaded_edge" ? "Shaded+Edge" : m === "solid" ? "Solid" : "X-Ray";
  });

  const zSlider = document.getElementById("bp-zslice-slider");
  const zVal = document.getElementById("bp-zslice-val");
  zSlider.addEventListener("input", () => {
    const v = parseInt(zSlider.value, 10);
    viewport.setZSlice(v);
    zVal.textContent = v >= 5900 ? "ALL" : `${(v / 100).toFixed(0)}m`;
  });

  document.getElementById("bp-folder-link-btn").addEventListener("click", linkBlueprintsFolder);
  document.getElementById("bp-export-btn").addEventListener("click", () => {
    if (linkedDirHandle) saveDirectlyToFolder();
    else exportBlueprintDownload();
  });

  const impInput = document.getElementById("bp-import-file");
  document.getElementById("bp-import-btn").addEventListener("click", () => impInput.click());
  impInput.addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    const sbpFile = files.find((f) => f.name.toLowerCase().endsWith(".sbp"));
    const cfgFile = files.find((f) => f.name.toLowerCase().endsWith(".sbpcfg"));
    if (!sbpFile) return;
    try {
      const decoded = await decodeSbp(await sbpFile.arrayBuffer());
      const cfg = cfgFile ? decodeSbpcfg(await cfgFile.arrayBuffer()) : null;
      bpState.loadDecodedBlueprint(sbpFile.name.replace(/\.sbp$/i, ""), decoded, cfg, catalogByClass);
      document.getElementById("bp-name-input").value = bpState.name;
      syncDesignerSelectFromDims();
      viewport.setPresetView("iso");
      showToast(`Imported ${sbpFile.name} (${decoded.actors.length} actors)`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
    impInput.value = "";
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); bpState.undo(); syncToolbarButtons(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); bpState.redo(); syncToolbarButtons(); return; }
    if (mod && e.key.toLowerCase() === "c") { e.preventDefault(); const n = bpState.copySelected(); showToast(`Copied ${n} piece(s)`); return; }
    if (mod && e.key.toLowerCase() === "v") { e.preventDefault(); const n = bpState.pasteClipboard(); showToast(`Pasted ${n} piece(s)`); return; }
    if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); bpState.copySelected(); bpState.pasteClipboard(); return; }
    if (mod && e.key === "0") {
      e.preventDefault();
      activeYawDeg = 0;
      if (ghostPlacement && !beamStart) {
        ghostPlacement.quat = yawDegToQuat(0);
        viewport.setGhosts([ghostPlacement]);
      }
      updateStatusHud();
      showToast("Yaw reset to 0°");
      return;
    }

    if ((e.key === "Shift" || e.key === "Control") && beamStart && lastHoverClientPos) {
      handleHover({ clientX: lastHoverClientPos.x, clientY: lastHoverClientPos.y, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey });
      return;
    }

    if (e.key === "Delete" || e.key === "Backspace") {
      if (bpState.selectedIds.size > 0) {
        e.preventDefault();
        bpState.deleteSelected();
      }
      return;
    }

    const k = e.key.toLowerCase();
    if (k === "c" && !mod && beamStart) {
      const order = ["auto", "horizontal", "vertical"];
      beamAxisLock = order[(order.indexOf(beamAxisLock) + 1) % order.length];
      showToast(`Beam Axis Lock: ${beamAxisLock.toUpperCase()}`);
      if (lastHoverClientPos) {
        handleHover({ clientX: lastHoverClientPos.x, clientY: lastHoverClientPos.y, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey });
      } else {
        updateStatusHud(e);
      }
      return;
    }
    if (k === "b") setToolMode("build");
    else if (k === "v") setToolMode("select");
    else if (k === "x") setToolMode("paint");
    else if (k === "l") setToolMode("spline");
    else if (k === "g") { snapEnabled = !snapEnabled; syncToolbarButtons(); }
    else if (k === "z") { zoopEnabled = !zoopEnabled; zoopStart = null; zoopLastResult = null; viewport.setAlignGuides([]); syncToolbarButtons(); updateStatusHud(); }
    else if (k === "h") { hLocked = !hLocked; syncToolbarButtons(); updateStatusHud(); }
    else if (k === "f") { viewport.setFlyMode(!viewport.flyMode); syncToolbarButtons(); }
    else if (k === "r") {
      const delta = e.shiftKey ? -rotStepDeg : rotStepDeg;
      if (toolMode === "select" && bpState.selectedIds.size > 0) {
        bpState.rotateSelected(delta);
      } else {
        activeYawDeg = (activeYawDeg + delta + 360) % 360;
        if (ghostPlacement) {
          ghostPlacement.quat = yawDegToQuat(activeYawDeg);
          viewport.setGhosts([ghostPlacement]);
        }
        updateStatusHud();
      }
    } else if (e.key === "Escape") {
      hLocked = false;
      zoopStart = null;
      zoopLastResult = null;
      beamStart = null;
      beamAxisLock = "auto";
      splineStart = null;
      liftStart = null;
      viewport.setSplinePreview(null);
      viewport.setAlignGuides([]);
      syncToolbarButtons();
      updateStatusHud();
    } else if (e.key === "Enter" && hLocked && ghostPlacement && ghostPlacement.valid) {
      const extra = ghostPlacement.beamLength ? { beamLength: ghostPlacement.beamLength } : {};
      bpState.addActors([createActorFromBuildable(ghostPlacement.buildable, ghostPlacement.pos, ghostPlacement.quat, extra)]);
      hLocked = false;
      syncToolbarButtons();
      updateStatusHud();
    } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"].includes(e.key)) {
      let dx = 0, dy = 0, dz = 0;
      if (e.key === "ArrowUp") dx = nudgeStepCm;
      else if (e.key === "ArrowDown") dx = -nudgeStepCm;
      else if (e.key === "ArrowRight") dy = nudgeStepCm;
      else if (e.key === "ArrowLeft") dy = -nudgeStepCm;
      else if (e.key === "PageUp") dz = nudgeStepCm;
      else if (e.key === "PageDown") dz = -nudgeStepCm;

      if (hLocked && ghostPlacement) {
        e.preventDefault();
        ghostPlacement.pos = [
          ghostPlacement.pos[0] + dx,
          ghostPlacement.pos[1] + dy,
          Math.max(0, ghostPlacement.pos[2] + dz),
        ];
        viewport.setGhosts([ghostPlacement]);
        updateStatusHud();
      } else if (toolMode === "select" && bpState.selectedIds.size > 0) {
        e.preventDefault();
        bpState.nudgeSelected(dx, dy, dz);
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if ((e.key === "Shift" || e.key === "Control") && beamStart && lastHoverClientPos) {
      handleHover({ clientX: lastHoverClientPos.x, clientY: lastHoverClientPos.y, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey });
    }
  });
}

async function init() {
  bindToolbarAndKeys();

  const resp = await fetch(`./bp_catalog.json?v=${CATALOG_VERSION_PARAM}`);
  catalog = await resp.json();
  viewport.setCatalog(catalog);

  for (const b of catalog.buildables || []) {
    catalogByClass.set(b.className, b);
  }

  // Pick a friendly default foundation
  activeBuildable =
    catalog.buildables.find((b) => b.className === "Build_Foundation_8x2_01_C") ||
    catalog.buildables.find((b) => b.kind === "foundation") ||
    catalog.buildables[0];

  // Try restoring auto-saved draft
  bpState.tryLoadDraft(catalogByClass);
  document.getElementById("bp-name-input").value = bpState.name;
  syncDesignerSelectFromDims();

  viewport.setScene({ dims: bpState.dims, actors: bpState.actors, selectedIds: bpState.selectedIds });
  viewport.setPresetView("iso");

  // Setup Pixel Art modal
  const paModal = document.getElementById("bp-pixelart-modal");
  const paBody = document.getElementById("bp-pixelart-body");
  const pixelArt = mountPixelArtModal(paModal, paBody, catalog, () => bpState.dims, (stampedActors, label) => {
    setToolMode("select");
    bpState.addActors(stampedActors, true);
    showToast(`Stamped ${label}`);
  });
  document.getElementById("bp-pixelart-open").addEventListener("click", () => pixelArt.open());
  document.getElementById("bp-pixelart-close").addEventListener("click", () => paModal.classList.add("hidden"));

  renderPalette();
  renderRightPane();
  syncToolbarButtons();
  updateStatusHud();
}

init();
