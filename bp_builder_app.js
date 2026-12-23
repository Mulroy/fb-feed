// 3D Blueprint Builder Main Controller (public/bp_builder_app.js)

import { mountSiteNav } from "./site_nav.js?v=20261223_1128";
import { BpViewport3D, transformPointByQuat, BIOME_BACKGROUNDS } from "./bp_viewport_3d.js?v=20261223_1128";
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
  rotateQuatWorldZ,
  snapNum,
  quantizePos,
  cycleWheelSnapStep,
  normalizeDeg,
} from "./bp_snapping.js?v=20261223_1128";
import { QuickBpLibrary } from "./bp_quick_bp.js?v=20261223_1128";
import {
  GDriveClient,
  generateAppsScriptTemplate,
  parseSetupHash,
  encodeSetupHash,
  findFolderInTree,
  getFolderBreadcrumb,
} from "./bp_gdrive.js?v=20261223_1128";
import {
  GitHubSyncClient,
  normalizeRepoInput,
  parseGitHubSetupHash,
} from "./bp_github.js?v=20261223_1128";
import { renderQrSvg } from "./qr_svg.js?v=20261223_1128";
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
  cloneActor,
} from "./bp_state.js?v=20261223_1128";
import {
  decodeSbp,
  encodeSbp,
  decodeSbpcfg,
  encodeSbpcfg,
  decodeAssetToken,
} from "./bp_sbp_codec.js?v=20261223_1128";
import { mountPixelArtModal } from "./bp_pixel_art.js?v=20261223_1128";
import { mountRefImageOverlay } from "./bp_ref_overlay.js?v=20261223_1128";
import { mountProtoStudioModal, parseGeminiSetupHash, saveGeminiSetupConfig } from "./bp_proto_studio.js?v=20261223_1128";

const CATALOG_VERSION_PARAM = "20261223_1128";
const PREFS_STORAGE_KEY = "bp_builder_prefs_v1";
const VALID_NUDGE_STEPS = [1, 5, 10, 25, 50, 100];
const VALID_ROUND_ROT_STEPS = [1, 5, 15, 45, 90];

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
let smallNudgeStepCm = 50;
let smallNudgeLocked = false;
let roundPosStepCm = 50;
let roundRotStepDeg = 15;
let rotStepDeg = 90;
let splineMode = "default";
let enforceBounds = true;
let hudHidden = false;
let biomeBg = "dark";
let leftPaneCollapsed = false;
let quickSearchOpen = false;
let quickSearchItems = [];
let quickSearchActiveIdx = 0;
let recentBuildableIds = [];
let leftPaneMode = "pieces"; // pieces | quickbps
let activeQuickBp = null;
let quickBpAnchor = null; // { pos: [x, y, z] }
const collapsedQbpFolders = new Set();
const quickBpLib = new QuickBpLibrary();
let groupYawAccum = 0;

function getPlacementGridCm() {
  return nudgeStepCm === 1 || (smallNudgeLocked && smallNudgeStepCm === 1) ? 1 : 5;
}

function getNudgePrecisionCm(stepCm) {
  return stepCm === 1 ? 1 : 5;
}
let lastGroupSelKey = "";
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
let altDupDrag = null; // { srcActor, buildable, pos, quat, srcQuat, yawDeg, deltaYawDeg, preserveQuat, beamLength, valid }

let gizmoStartMap = null;
let gizmoMinZMap = null;

let touchMarqueeMode = false;
let touchMultiSelect = false;
let mobileSelectNudgeOpen = false;
let activeMobileDrawer = null; // null | "left" | "right" | "tools"
let refOverlayApi = null;
const isMobileLayout = () => window.matchMedia?.("(max-width: 1024px)")?.matches;

let linkedDirHandle = null;
let linkedFiles = [];

const CLOUD_PROVIDER_KEY = "bp_cloud_provider_v1";
const gdrive = new GDriveClient();
const githubCloud = new GitHubSyncClient();
let cloudProvider = (() => {
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(CLOUD_PROVIDER_KEY) : null;
    if (saved === "github" || saved === "gdrive") return saved;
  } catch { }
  return !githubCloud.isConfigured() && gdrive.isConfigured() ? "gdrive" : "github";
})();
let modalCloudTab = cloudProvider;
let gdriveConnected = false;
let gdriveBusy = false;
let gdriveTree = null;
let gdriveSection = "prototypes"; // "prototypes" | "universal"
let gdriveCurFolderId = null;
let gdriveSyncStatus = "";
let qbpSyncTimer = null;

function getActiveCloud() {
  return cloudProvider === "github" ? githubCloud : gdrive;
}

function getCloudLabel(provider = cloudProvider) {
  return provider === "github" ? "GitHub" : "Google Drive";
}

function setCloudProvider(provider) {
  cloudProvider = provider === "gdrive" ? "gdrive" : "github";
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CLOUD_PROVIDER_KEY, cloudProvider);
    }
  } catch { }
}

const bpState = new BlueprintState(() => {
  viewport.setScene({ dims: bpState.dims, actors: bpState.actors, selectedIds: bpState.selectedIds });
  renderRightPane();
  updateStatusHud();
  syncToolbarButtons();
  renderMobileContextBar();
});

const viewport = new BpViewport3D(
  document.getElementById("bp-gl-canvas"),
  document.getElementById("bp-overlay-canvas"),
  {
    assetVersion: CATALOG_VERSION_PARAM,
    showGizmo: () => toolMode === "select" && bpState.selectedIds.size > 0,
    wantsMarquee: () => toolMode === "select",
    wantsTouchMarquee: () => toolMode === "select" && touchMarqueeMode,
    isTouchMultiSelect: () => touchMultiSelect,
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
    onGizmoDrag: (axisIdx, rawTotalCm, ev) => {
      if (!gizmoStartMap) return 0;
      const activeStep = (smallNudgeLocked || ev?.ctrlKey || ev?.metaKey || ev?.altKey) ? smallNudgeStepCm : nudgeStepCm;
      const gridStep = getNudgePrecisionCm(activeStep);
      const step = snapEnabled ? activeStep : gridStep;
      const snappedTotal = snapNum(rawTotalCm, step);
      bpState.setSelectedPositionsFromSnapshot(gizmoStartMap, axisIdx, snappedTotal, gizmoMinZMap, gridStep);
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
    onWheelSnapStep: (dir, ev) => {
      if (ev?.shiftKey || smallNudgeLocked) {
        smallNudgeStepCm = cycleWheelSnapStep(smallNudgeStepCm, dir);
        const smallSel = document.getElementById("bp-small-nudge-step");
        if (smallSel) smallSel.value = String(smallNudgeStepCm);
        saveBuilderPrefs();
        syncToolbarButtons();
        updateStatusHud();
        renderMobileContextBar();
        showToast(`Small Nudge: ${smallNudgeStepCm}cm`);
      } else {
        nudgeStepCm = cycleWheelSnapStep(nudgeStepCm, dir);
        const nudgeSel = document.getElementById("bp-nudge-step");
        if (nudgeSel) nudgeSel.value = String(nudgeStepCm);
        saveBuilderPrefs();
        syncToolbarButtons();
        updateStatusHud();
        renderMobileContextBar();
        showToast(`Snap / Nudge: ${nudgeStepCm}cm`);
      }
    },
    onWheelRotate: (dir) => {
      const delta = dir * rotStepDeg;
      if (altDupDrag) {
        altDupDrag.yawDeg = normalizeDeg(altDupDrag.yawDeg + delta);
        altDupDrag.deltaYawDeg += delta;
        altDupDrag.quat = altDupDrag.preserveQuat
          ? rotateQuatWorldZ(altDupDrag.srcQuat, altDupDrag.deltaYawDeg)
          : yawDegToQuat(altDupDrag.yawDeg);
        updateAltDupGhost();
        updateStatusHud();
      } else if (toolMode === "select" && bpState.selectedIds.size > 0) {
        bpState.rotateSelected(delta, getPlacementGridCm());
      } else {
        activeYawDeg = (activeYawDeg + delta + 360) % 360;
        if (activeQuickBp && quickBpAnchor) {
          updateQuickBpGhosts();
        } else if (ghostPlacement && !beamStart) {
          ghostPlacement.quat = yawDegToQuat(activeYawDeg);
          viewport.setGhosts([ghostPlacement]);
        }
        updateStatusHud();
      }
    },
    onMiddleClick: (e) => sampleBuildableAtEvent(e),
    onAltDuplicateStart: (e, hit) => handleAltDuplicateStart(e, hit),
    onAltDuplicateDrag: (e, vp, st) => handleAltDuplicateDrag(e, vp, st),
    onAltDuplicateEnd: (e, vp, st) => handleAltDuplicateEnd(e, vp, st),
    onAltDuplicateCancel: () => cancelAltDuplicateDrag(),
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
  if (buildable?.kind === "wall") {
    const wallN = transformPointByQuat([1, 0, 0], start.quat);
    const wpPt = intersectRayPlane(hit.ray, start.pos, wallN);
    if (wpPt) return wpPt;
  } else if (buildable?.kind === "sign") {
    const signN = transformPointByQuat([0, 1, 0], start.quat);
    const spPt = intersectRayPlane(hit.ray, start.pos, signN);
    if (spPt) return spPt;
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

  if (toolMode === "build" && activeQuickBp) {
    if (hLocked && quickBpAnchor) return;
    const rawPt = hit.actorHit ? hit.actorHit.point : hit.floorPoint;
    if (!rawPt) {
      viewport.setGhosts([]);
      return;
    }
    const grid = getPlacementGridCm();
    const step = snapEnabled ? nudgeStepCm : grid;
    const ax = snapNum(rawPt[0], step);
    const ay = snapNum(rawPt[1], step);
    const az = hit.actorHit ? Math.max(0, snapNum(rawPt[2], grid)) : 0;
    quickBpAnchor = { pos: [ax, ay, az] };
    updateQuickBpGhosts();
    return;
  }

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
        posStep: getPlacementGridCm(),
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
        posStep: getPlacementGridCm(),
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
      posStep: getPlacementGridCm(),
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
    const grid = getPlacementGridCm();
    const endPos = nearPort
      ? quantizePos(nearPort.worldPos, grid, 0)
      : [snapNum(pt[0], 50), snapNum(pt[1], 50), Math.max(0, snapNum(pt[2], 50))];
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

function rotateActiveOrSelected(deltaDeg) {
  if (altDupDrag) {
    altDupDrag.yawDeg = normalizeDeg(altDupDrag.yawDeg + deltaDeg);
    altDupDrag.deltaYawDeg += deltaDeg;
    altDupDrag.quat = altDupDrag.preserveQuat
      ? rotateQuatWorldZ(altDupDrag.srcQuat, altDupDrag.deltaYawDeg)
      : yawDegToQuat(altDupDrag.yawDeg);
    updateAltDupGhost();
    updateStatusHud();
    return;
  }
  if (toolMode === "select" && bpState.selectedIds.size > 0) {
    bpState.rotateSelected(deltaDeg, getPlacementGridCm());
  } else {
    activeYawDeg = (activeYawDeg + deltaDeg + 360) % 360;
    if (activeQuickBp && quickBpAnchor) {
      updateQuickBpGhosts();
    } else if (ghostPlacement && !beamStart) {
      ghostPlacement.quat = yawDegToQuat(activeYawDeg);
      viewport.setGhosts([ghostPlacement]);
    }
    updateStatusHud();
    syncMobileTopAndDock();
  }
}

function nudgeActiveOrSelected(dx, dy, dz) {
  const prec = getNudgePrecisionCm(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)));
  if (hLocked && activeQuickBp && quickBpAnchor) {
    quickBpAnchor.pos = quantizePos([
      quickBpAnchor.pos[0] + dx,
      quickBpAnchor.pos[1] + dy,
      quickBpAnchor.pos[2] + dz,
    ], prec, 0);
    updateQuickBpGhosts();
    renderMobileContextBar();
    return true;
  }
  if (hLocked && ghostPlacement) {
    const minZ = activeBuildable ? groundOffsetZ(activeBuildable) : 0;
    ghostPlacement.pos = quantizePos([
      ghostPlacement.pos[0] + dx,
      ghostPlacement.pos[1] + dy,
      ghostPlacement.pos[2] + dz,
    ], prec, minZ);
    if (activeBuildable) {
      ghostPlacement.valid = !enforceBounds || isInsideDesignerBounds(ghostPlacement.pos, bpState.dims, activeBuildable);
    }
    viewport.setGhosts([ghostPlacement]);
    updateStatusHud();
    renderMobileContextBar();
    return true;
  }
  if (toolMode === "select" && bpState.selectedIds.size > 0) {
    bpState.nudgeSelected(dx, dy, dz, true, prec);
    return true;
  }
  return false;
}

function commitLockedGhost() {
  if (hLocked && activeQuickBp && quickBpAnchor) {
    return commitQuickBpPlacement();
  }
  if (!hLocked || !ghostPlacement) return false;
  if (!ghostPlacement.valid) {
    showToast("Out of Designer bounds (toggle Bounds or switch to Custom)");
    return false;
  }
  const extra = ghostPlacement.beamLength ? { beamLength: ghostPlacement.beamLength } : {};
  bpState.addActors([createActorFromBuildable(ghostPlacement.buildable, ghostPlacement.pos, ghostPlacement.quat, extra)]);
  hLocked = false;
  syncToolbarButtons();
  updateStatusHud();
  renderMobileContextBar();
  return true;
}

function updateAltDupGhost() {
  if (!altDupDrag) return;
  viewport.setGhosts([
    {
      buildable: altDupDrag.buildable,
      pos: altDupDrag.pos,
      quat: altDupDrag.quat,
      valid: altDupDrag.valid,
      beamLength: altDupDrag.beamLength,
      customization: altDupDrag.srcActor.customization,
      sign: altDupDrag.srcActor.sign,
    },
  ]);
}

function sampleBuildableAtEvent(e) {
  const hit = viewport.raycastScene(e.clientX, e.clientY);
  if (!hit?.actorHit) return;
  const a = hit.actorHit.actor;
  const bld = hit.actorHit.buildable || catalogByClass.get((a.classPath || "").split(".").pop());

  if (toolMode === "paint") {
    if (a.customization) {
      activePaint = {
        ...activePaint,
        ...JSON.parse(JSON.stringify(a.customization)),
        explicitPaint: true,
      };
      if (activeInspectorTab === "paint") renderRightPane();
      renderMobileContextBar();
      showToast("Sampled paint swatch");
    }
    return;
  }

  if (!bld) {
    showToast("Cannot sample unknown piece");
    return;
  }
  if (bld.category) activeCat = bld.category;
  activeYawDeg = normalizeDeg(Math.round(quatToEulerDeg(a.quat).yaw));
  selectPaletteBuildable(bld);
  lastHoverClientPos = { x: e.clientX, y: e.clientY };
  handleHover(e);
  showToast(`Sampled ${bld.displayName} (${activeYawDeg}°)`);
}

function handleAltDuplicateStart(e, hit) {
  const srcActor = hit?.actorHit?.actor;
  const bld = hit?.actorHit?.buildable || catalogByClass.get((srcActor?.classPath || "").split(".").pop());
  if (!srcActor || !bld) return false;

  zoopStart = null;
  zoopLastResult = null;
  beamStart = null;
  beamAxisLock = "auto";
  splineStart = null;
  liftStart = null;
  hLocked = false;
  viewport.setSplinePreview(null);
  viewport.setAlignGuides([]);

  const yawDeg = normalizeDeg(Math.round(quatToEulerDeg(srcActor.quat).yaw));
  const preserveQuat = Math.abs(srcActor.quat?.[0] || 0) > 1e-4 || Math.abs(srcActor.quat?.[1] || 0) > 1e-4;
  altDupDrag = {
    srcActor,
    buildable: bld,
    pos: [...srcActor.pos],
    quat: [...(srcActor.quat || [0, 0, 0, 1])],
    srcQuat: [...(srcActor.quat || [0, 0, 0, 1])],
    yawDeg,
    deltaYawDeg: 0,
    preserveQuat,
    beamLength: srcActor.beamLength ?? null,
    valid: true,
  };
  updateAltDupGhost();
  updateStatusHud();
  return true;
}

function handleAltDuplicateDrag(e) {
  if (!altDupDrag) return;
  lastHoverClientPos = { x: e.clientX, y: e.clientY };
  const hit = viewport.raycastScene(e.clientX, e.clientY);
  const res = computePlacement({
    hit,
    buildable: altDupDrag.buildable,
    yawDeg: altDupDrag.yawDeg,
    snapEnabled,
    actors: bpState.actors,
    catalogByClass,
    dims: bpState.dims,
    enforceBounds,
    posStep: getPlacementGridCm(),
  });
  if (res) {
    altDupDrag.pos = res.pos;
    altDupDrag.quat = altDupDrag.preserveQuat
      ? rotateQuatWorldZ(altDupDrag.srcQuat, altDupDrag.deltaYawDeg)
      : res.quat;
    altDupDrag.valid = res.valid;
    viewport.setAlignGuides(res.guides || []);
    updateAltDupGhost();
  }
}

function handleAltDuplicateEnd(e, vp, st) {
  if (!altDupDrag) return;
  const dup = altDupDrag;
  altDupDrag = null;
  viewport.setAlignGuides([]);
  viewport.setGhosts([]);

  if (!st?.moved) {
    const cloned = cloneActor(dup.srcActor, {
      pos: dup.srcActor.pos,
      quat: dup.srcActor.quat,
      buildable: dup.buildable,
    });
    setToolMode("select");
    bpState.addActors([cloned], true);
    showToast(`Duplicated ${dup.buildable.displayName} in place — drag gizmo or nudge`);
  } else if (dup.valid) {
    const cloned = cloneActor(dup.srcActor, {
      pos: dup.pos,
      quat: dup.quat,
      buildable: dup.buildable,
    });
    const keepSelected = toolMode === "select";
    bpState.addActors([cloned], keepSelected);
    if (toolMode === "build") {
      if (dup.buildable.category) activeCat = dup.buildable.category;
      activeYawDeg = dup.yawDeg;
      selectPaletteBuildable(dup.buildable);
      lastHoverClientPos = { x: e.clientX, y: e.clientY };
      handleHover(e);
    }
    showToast(`Duplicated ${dup.buildable.displayName}`);
  } else {
    showToast("Out of Blueprint Designer bounds (toggle Bounds or switch to Custom)");
  }
  syncToolbarButtons();
  updateStatusHud();
  renderMobileContextBar();
}

function cancelAltDuplicateDrag() {
  if (!altDupDrag) return;
  altDupDrag = null;
  viewport.cancelActiveDrag();
  viewport.setAlignGuides([]);
  viewport.setGhosts([]);
  updateStatusHud();
  showToast("Cancelled duplicate");
}

function cancelActiveBuildOp() {
  if (altDupDrag) {
    cancelAltDuplicateDrag();
    return;
  }
  const hadSubOp = Boolean(hLocked || zoopStart || beamStart || splineStart || liftStart);
  hLocked = false;
  zoopStart = null;
  zoopLastResult = null;
  beamStart = null;
  beamAxisLock = "auto";
  splineStart = null;
  liftStart = null;
  if (hadSubOp) {
    viewport.setSplinePreview(null);
    viewport.setAlignGuides([]);
    syncToolbarButtons();
    updateStatusHud();
    renderMobileContextBar();
    return;
  }
  if (toolMode !== "select") {
    setToolMode("select");
    renderQuickBpPane();
    showToast("Select Mode (V)");
    return;
  }
  if (bpState.selectedIds.size > 0) {
    bpState.selectedIds.clear();
    viewport.setScene({ selectedIds: bpState.selectedIds });
    renderRightPane();
    updateStatusHud();
    syncMobileTopAndDock();
    renderMobileContextBar();
    showToast("Selection cleared");
  }
}

function cycleBeamAxisLock(ev = null) {
  const order = ["auto", "horizontal", "vertical"];
  beamAxisLock = order[(order.indexOf(beamAxisLock) + 1) % order.length];
  showToast(`Beam Axis Lock: ${beamAxisLock.toUpperCase()}`);
  if (lastHoverClientPos) {
    handleHover({ clientX: lastHoverClientPos.x, clientY: lastHoverClientPos.y, shiftKey: ev?.shiftKey, ctrlKey: ev?.ctrlKey });
  } else {
    updateStatusHud(ev);
  }
  renderMobileContextBar();
}

function handleClick(e) {
  const isTouch = e.pointerType === "touch";
  const multi = Boolean(e.shiftKey || (isTouch && touchMultiSelect));
  const hit = viewport.raycastScene(e.clientX, e.clientY);

  if (toolMode === "select") {
    if (!multi) bpState.selectedIds.clear();
    if (hit.actorHit) {
      const id = hit.actorHit.actor.id;
      if (multi && bpState.selectedIds.has(id)) bpState.selectedIds.delete(id);
      else bpState.selectedIds.add(id);
    }
    viewport.setScene({ selectedIds: bpState.selectedIds });
    renderRightPane();
    updateStatusHud();
    syncMobileTopAndDock();
    renderMobileContextBar();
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
    const grid = getPlacementGridCm();
    const snapPt = nearPort
      ? quantizePos(nearPort.worldPos, grid, 0)
      : [snapNum(pt[0], 50), snapNum(pt[1], 50), Math.max(0, snapNum(pt[2], 50))];

    if (!splineStart) {
      splineStart = {
        pos: snapPt,
        dir: nearPort ? nearPort.worldDir : null,
        actorId: nearPort?.actorId || null,
        portName: nearPort?.portName || null,
        type: wantPortType,
      };
      renderMobileContextBar();
      showToast("Tap destination port or surface to finish spline");
    } else {
      commitSpline(splineStart, {
        pos: snapPt,
        dir: nearPort ? nearPort.worldDir : null,
        actorId: nearPort?.actorId || null,
        portName: nearPort?.portName || null,
      });
      splineStart = null;
      viewport.setSplinePreview(null);
      renderMobileContextBar();
    }
    return;
  }

  if (toolMode === "build" && activeQuickBp) {
    if (isTouch && hLocked) {
      const rawPt = hit.actorHit ? hit.actorHit.point : hit.floorPoint;
      if (rawPt) {
        const grid = getPlacementGridCm();
        const step = snapEnabled ? nudgeStepCm : grid;
        quickBpAnchor = {
          pos: [
            snapNum(rawPt[0], step),
            snapNum(rawPt[1], step),
            hit.actorHit ? Math.max(0, snapNum(rawPt[2], grid)) : 0,
          ],
        };
        updateQuickBpGhosts();
        renderMobileContextBar();
      }
      return;
    }
    if (isTouch) handleHover(e);
    commitQuickBpPlacement();
    return;
  }

  if (toolMode === "build" && activeBuildable) {
    if (isTouch) {
      if (hLocked) {
        const res = computePlacement({
          hit,
          buildable: activeBuildable,
          yawDeg: activeYawDeg,
          snapEnabled,
          actors: bpState.actors,
          catalogByClass,
          dims: bpState.dims,
          enforceBounds,
          posStep: getPlacementGridCm(),
        });
        if (res) {
          ghostPlacement = isDraggableBeam(activeBuildable)
            ? { ...res, beamLength: ghostPlacement?.beamLength || 400, buildable: activeBuildable }
            : { ...res, buildable: activeBuildable };
          viewport.setAlignGuides(res.guides || []);
          viewport.setGhosts([ghostPlacement]);
          updateStatusHud();
          renderMobileContextBar();
        }
        return;
      }
      handleHover(e);
    }

    if (isDraggableBeam(activeBuildable)) {
      if (!beamStart && ghostPlacement) {
        beamStart = { pos: [...ghostPlacement.pos], viaDrag: false };
        beamAxisLock = "auto";
        renderMobileContextBar();
        showToast(isTouch ? "Tap destination to place beam (use Axis chip to lock Vert/Horiz)" : "Drag or move to stretch beam · Click to place (Shift = Vertical · Ctrl = Horizontal · C = Cycle)");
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
        renderMobileContextBar();
      }
      return;
    }

    if (activeBuildable.kind === "lift") {
      if (!liftStart && ghostPlacement) {
        liftStart = { pos: [...ghostPlacement.pos], quat: [...ghostPlacement.quat], height: 400 };
        renderMobileContextBar();
        showToast("Move/tap top height for Conveyor Lift");
      } else if (liftStart) {
        bpState.addActors([createActorFromBuildable(activeBuildable, liftStart.pos, liftStart.quat, {
          topTransform: { pos: [0, 0, liftStart.height || 400], quat: [0, 0, 0, 1] },
        })]);
        liftStart = null;
        viewport.setSplinePreview(null);
        renderMobileContextBar();
      }
      return;
    }

    if (zoopEnabled) {
      if (!zoopStart && ghostPlacement) {
        zoopStart = { pos: [...ghostPlacement.pos], quat: [...ghostPlacement.quat] };
        zoopLastResult = null;
        renderMobileContextBar();
        showToast("Move/tap along 1 axis to Zoop");
      } else if (zoopStart) {
        const zRes = zoopLastResult || computeZoopTransforms(zoopStart.pos, ghostPlacement?.pos || zoopStart.pos, activeBuildable, zoopStart.quat, {
          verticalOnly: e.shiftKey,
          posStep: getPlacementGridCm(),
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
        renderMobileContextBar();
      }
      return;
    }

    if (ghostPlacement && ghostPlacement.valid) {
      bpState.addActors([createActorFromBuildable(activeBuildable, ghostPlacement.pos, ghostPlacement.quat)]);
      if (hLocked) {
        hLocked = false;
        syncToolbarButtons();
        renderMobileContextBar();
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
      emissive: 1,
      glossiness: 0,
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

function setMobileDrawer(which) {
  activeMobileDrawer = which;
  document.querySelector(".bp-left-pane")?.classList.toggle("mobile-open", which === "left");
  document.querySelector(".bp-right-pane")?.classList.toggle("mobile-open", which === "right");
  document.querySelector(".bp-toolbar")?.classList.toggle("mobile-open", which === "tools");
  document.getElementById("bp-drawer-backdrop")?.classList.toggle("hidden", which === null);
  if (which !== null) {
    refOverlayApi?.closeDrawer?.();
    document.querySelector(".bp-slice-box")?.classList.remove("mobile-open");
  }
  syncMobileTopAndDock();
}

function selectPaletteBuildable(b) {
  activeQuickBp = null;
  quickBpAnchor = null;
  activeBuildable = b;
  if (b?.id) {
    recentBuildableIds = [b.id, ...recentBuildableIds.filter((id) => id !== b.id)].slice(0, 8);
  }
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
  renderQuickBpPane();
  syncToolbarButtons();
  renderMobileContextBar();
  updateStatusHud();
  if (isMobileLayout()) {
    setMobileDrawer(null);
    showToast(`Selected: ${b.displayName}`);
  }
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

function loadBuilderPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (VALID_NUDGE_STEPS.includes(parsed?.nudgeStepCm)) nudgeStepCm = parsed.nudgeStepCm;
    if (VALID_NUDGE_STEPS.includes(parsed?.smallNudgeStepCm)) smallNudgeStepCm = parsed.smallNudgeStepCm;
    if (typeof parsed?.smallNudgeLocked === "boolean") smallNudgeLocked = parsed.smallNudgeLocked;
    if (VALID_NUDGE_STEPS.includes(parsed?.roundPosStepCm)) roundPosStepCm = parsed.roundPosStepCm;
    if (VALID_ROUND_ROT_STEPS.includes(parsed?.roundRotStepDeg)) roundRotStepDeg = parsed.roundRotStepDeg;
    if (typeof parsed?.biomeBg === "string" && BIOME_BACKGROUNDS.some((b) => b.id === parsed.biomeBg)) {
      biomeBg = parsed.biomeBg;
    }
    if (typeof parsed?.leftPaneCollapsed === "boolean") leftPaneCollapsed = parsed.leftPaneCollapsed;
  } catch { }
}

function saveBuilderPrefs() {
  try {
    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        nudgeStepCm,
        smallNudgeStepCm,
        smallNudgeLocked,
        roundPosStepCm,
        roundRotStepDeg,
        biomeBg,
        leftPaneCollapsed,
      }),
    );
  } catch { }
}

function setLeftPaneCollapsed(next, persist = true) {
  leftPaneCollapsed = Boolean(next);
  document.querySelector(".bp-workspace")?.classList.toggle("bp-left-collapsed", leftPaneCollapsed);
  viewport.dirty = true;
  if (persist) saveBuilderPrefs();
}

function closeToolbarDropdowns() {
  document.querySelectorAll(".bp-dropdown.open").forEach((dd) => {
    dd.classList.remove("open");
    dd.querySelector(".bp-menu-trigger")?.setAttribute("aria-expanded", "false");
  });
}

function isAnyModalOpen() {
  for (const id of [
    "bp-quicksearch-modal",
    "bp-new-modal",
    "bp-quickbp-modal",
    "bp-gdrive-modal",
    "bp-pixelart-modal",
    "bp-proto-modal",
  ]) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains("hidden")) return true;
  }
  return false;
}

function setHudHidden(next) {
  hudHidden = Boolean(next);
  document.body.classList.toggle("bp-hud-hidden", hudHidden);
  document.getElementById("bp-app-root")?.classList.toggle("bp-hud-hidden", hudHidden);
  if (hudHidden) {
    setMobileDrawer(null);
    refOverlayApi?.closeDrawer?.();
  }
  viewport.dirty = true;
  syncToolbarButtons();
  showToast(hudHidden ? "HUD Hidden — press Tab to show · N or / for Quick Search" : "HUD Restored");
}

function getQuickSearchMatches(query) {
  const list = catalog?.buildables || [];
  const qbpList = quickBpLib.items || [];
  const q = String(query || "").trim().toLowerCase();
  if (!q) {
    const byId = new Map(list.map((b) => [b.id, b]));
    const picks = [];
    for (const qbp of qbpList.slice(0, 5)) {
      picks.push({ type: "qbp", item: qbp });
    }
    const seen = new Set();
    for (const id of recentBuildableIds) {
      const b = byId.get(id);
      if (b && !seen.has(b.id)) {
        seen.add(b.id);
        picks.push({ type: "buildable", item: b });
      }
    }
    const commonClasses = [
      "Build_Foundation_8x2_01_C",
      "Build_Wall_Concrete_8x4_C",
      "Build_Wall_8x4_01_C",
      "Build_Beam_Painted_C",
      "Build_StandaloneWidgetSign_SmallVeryWide_C",
      "Build_Pillar_Small_Concrete_C",
      "Build_Roof_A_01_C",
      "Build_ConstructorMk1_C",
      "Build_ConveyorAttachmentMerger_C",
      "Build_ConveyorAttachmentSplitter_C",
      "Build_PowerPoleMk1_C",
    ];
    for (const cls of commonClasses) {
      const b = catalogByClass.get(cls);
      if (b && !seen.has(b.id)) {
        seen.add(b.id);
        picks.push({ type: "buildable", item: b });
      }
    }
    for (const b of list) {
      if (picks.length >= 24) break;
      if (!seen.has(b.id)) {
        seen.add(b.id);
        picks.push({ type: "buildable", item: b });
      }
    }
    return picks;
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scoredQbp = [];
  for (const qbp of qbpList) {
    const nm = (qbp.name || "").toLowerCase();
    const hay = `${nm} quick blueprint`;
    if (!tokens.every((t) => hay.includes(t))) continue;
    let score = nm === q ? 1200 : nm.startsWith(q) ? 800 : 500;
    scoredQbp.push({ type: "qbp", item: qbp, score });
  }
  scoredQbp.sort((a, b) => (b.score - a.score) || a.item.name.localeCompare(b.item.name));

  const scored = [];
  for (const b of list) {
    const dn = (b.displayName || "").toLowerCase();
    const cn = (b.className || "").toLowerCase();
    const hay = `${dn} ${cn} ${(b.subCategory || "").toLowerCase()} ${(b.category || "").toLowerCase()} ${(b.kind || "").toLowerCase()}`;
    if (!tokens.every((t) => hay.includes(t))) continue;

    let score = 0;
    if (dn === q) score += 1000;
    else if (dn.startsWith(q)) score += 600;
    else if (dn.includes(q)) score += 350;
    for (const t of tokens) {
      if (dn.startsWith(t)) score += 120;
      else if (new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(dn)) score += 90;
      else if (dn.includes(t)) score += 60;
      else if (cn.includes(t)) score += 25;
      else score += 10;
    }
    scored.push({ type: "buildable", item: b, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.item.displayName.length - b.item.displayName.length) || a.item.displayName.localeCompare(b.item.displayName));
  return [...scoredQbp.slice(0, 8), ...scored.slice(0, 36)].map(({ type, item }) => ({ type, item }));
}

function renderQuickSearchResults() {
  const listEl = document.getElementById("bp-qs-list");
  if (!listEl) return;
  const q = document.getElementById("bp-qs-input")?.value || "";
  quickSearchItems = getQuickSearchMatches(q);
  if (quickSearchActiveIdx >= quickSearchItems.length) quickSearchActiveIdx = Math.max(0, quickSearchItems.length - 1);

  if (quickSearchItems.length === 0) {
    listEl.innerHTML = `<div class="bp-qs-empty">No matching buildables for "${esc(q)}"</div>`;
    return;
  }

  listEl.innerHTML = quickSearchItems.map((entry, idx) => {
    if (entry.type === "qbp") {
      const it = entry.item;
      return `
        <button type="button" class="bp-qs-row ${idx === quickSearchActiveIdx ? "active" : ""}" data-qs-idx="${idx}">
          <span class="bp-qs-row-main">
            <span class="bp-pal-badge" style="color:#facc15;">⭐ ${it.actorCount}p</span>
            <span class="bp-qs-row-name">${esc(it.name)}</span>
          </span>
          <span class="bp-qs-row-cat">Quick Blueprint</span>
        </button>
      `;
    }
    const b = entry.item;
    return `
      <button type="button" class="bp-qs-row ${idx === quickSearchActiveIdx ? "active" : ""}" data-qs-idx="${idx}">
        <span class="bp-qs-row-main">
          <span class="bp-pal-badge">${esc(formatTileSizeBadge(b))}</span>
          <span class="bp-qs-row-name">${esc(b.displayName)}</span>
        </span>
        <span class="bp-qs-row-cat">${esc(b.subCategory || b.category || b.kind)}</span>
      </button>
    `;
  }).join("");

  listEl.querySelectorAll(".bp-qs-row").forEach((row) => {
    row.addEventListener("click", () => {
      const entry = quickSearchItems[parseInt(row.dataset.qsIdx, 10)];
      if (!entry) return;
      if (entry.type === "qbp") {
        selectQuickBp(entry.item);
        closeQuickSearch();
        showToast(`Quick BP: ${entry.item.name}`);
      } else {
        selectPaletteBuildable(entry.item);
        closeQuickSearch();
        showToast(`Selected: ${entry.item.displayName}`);
      }
    });
  });

  listEl.querySelector(".bp-qs-row.active")?.scrollIntoView({ block: "nearest" });
}

function openQuickSearch() {
  const modal = document.getElementById("bp-quicksearch-modal");
  const inp = document.getElementById("bp-qs-input");
  if (!modal || !inp) return;
  quickSearchOpen = true;
  viewport.keysDown?.clear?.();
  modal.classList.remove("hidden");
  inp.value = "";
  quickSearchActiveIdx = 0;
  renderQuickSearchResults();
  requestAnimationFrame(() => inp.focus());
}

function closeQuickSearch() {
  const modal = document.getElementById("bp-quicksearch-modal");
  const inp = document.getElementById("bp-qs-input");
  quickSearchOpen = false;
  modal?.classList.add("hidden");
  inp?.blur?.();
}

function attachNumberScrubber(inputEl, opts = {}) {
  if (!inputEl || inputEl.dataset.scrubBound === "1") return;
  inputEl.dataset.scrubBound = "1";
  inputEl.classList.add("bp-scrub-input");
  if (!inputEl.title) {
    inputEl.title = "Click to type · Drag left/right to adjust (Shift: fast · Ctrl: fine)";
  }

  const baseStep = opts.baseStep ?? 1;
  const coarseStep = opts.coarseStep ?? baseStep * 10;
  const fineStep = opts.fineStep ?? baseStep * 0.1;
  const pxPerStep = opts.pxPerStep ?? 2;
  const minVal = opts.min ?? -Infinity;
  const maxVal = opts.max ?? Infinity;
  const decimals = opts.decimals ?? 1;
  const clampVal = (v) => Math.max(minVal, Math.min(maxVal, v));
  const formatVal = (v) => String(decimals === 0 ? Math.round(v) : Number(v.toFixed(decimals)));

  const startScrub = (e) => {
    if (e.button !== 0 || inputEl.disabled) return;
    if (e.target === inputEl && document.activeElement === inputEl) return;
    e.preventDefault();

    const startX = e.clientX;
    let lastX = e.clientX;
    let accumPx = 0;
    let curVal = clampVal(parseFloat(inputEl.value) || 0);
    let dragging = false;

    const onMove = (mv) => {
      if (!dragging) {
        if (Math.abs(mv.clientX - startX) < 4) return;
        dragging = true;
        lastX = mv.clientX;
        inputEl.classList.add("bp-scrubbing");
        document.body.classList.add("bp-scrubbing");
        opts.onStart?.(curVal);
        return;
      }
      accumPx += mv.clientX - lastX;
      lastX = mv.clientX;
      const step = mv.shiftKey ? coarseStep : (mv.ctrlKey || mv.metaKey) ? fineStep : baseStep;
      const steps = Math.trunc(accumPx / pxPerStep);
      if (steps !== 0) {
        accumPx -= steps * pxPerStep;
        curVal = clampVal(curVal + steps * step);
        inputEl.value = formatVal(curVal);
        opts.onChange?.(parseFloat(inputEl.value));
      }
    };

    const onEnd = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      inputEl.classList.remove("bp-scrubbing");
      document.body.classList.remove("bp-scrubbing");
      if (dragging) {
        opts.onEnd?.(parseFloat(inputEl.value) || 0);
      } else {
        inputEl.focus();
        inputEl.select();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  inputEl.addEventListener("pointerdown", startScrub);
  const labelEl = inputEl.closest(".bp-num-field")?.querySelector("label");
  if (labelEl) {
    labelEl.classList.add("bp-scrub-label");
    if (!labelEl.title) labelEl.title = "Drag left/right to adjust";
    labelEl.addEventListener("pointerdown", startScrub);
  }
}

function startFreshBlueprint() {
  cancelActiveBuildOp();
  bpState.resetNewBlueprint();
  const nameInp = document.getElementById("bp-name-input");
  if (nameInp) nameInp.value = bpState.name;
  syncDesignerSelectFromDims();
  viewport.setPresetView("iso");
  syncToolbarButtons();
  updateStatusHud();
  showToast("Started new blueprint");
}

function openNewBlueprintModal() {
  const modal = document.getElementById("bp-new-modal");
  const msg = document.getElementById("bp-new-msg");
  if (!modal || !msg) return startFreshBlueprint();
  const nm = bpState.name || "New Blueprint";
  const cnt = bpState.actors.length;
  msg.textContent = `Save changes to "${nm}" (${cnt} piece${cnt === 1 ? "" : "s"}) before starting a new blueprint?`;
  modal.classList.remove("hidden");
}

function closeNewBlueprintModal() {
  document.getElementById("bp-new-modal")?.classList.add("hidden");
}

function requestNewBlueprint() {
  if (!bpState.hasUnsavedChanges()) {
    startFreshBlueprint();
    return;
  }
  openNewBlueprintModal();
}

function updateQuickBpCountBadge() {
  const badge = document.getElementById("bp-qbp-count-badge");
  if (badge) badge.textContent = String(quickBpLib.items.length);
}

function setLeftPaneMode(mode) {
  leftPaneMode = mode === "quickbps" ? "quickbps" : "pieces";
  document.getElementById("bp-left-tab-pieces")?.classList.toggle("active", leftPaneMode === "pieces");
  document.getElementById("bp-left-tab-quickbps")?.classList.toggle("active", leftPaneMode === "quickbps");
  document.querySelector(".bp-left-pane .bp-pane-head")?.classList.toggle("hidden", leftPaneMode !== "pieces");
  document.getElementById("bp-palette-list")?.classList.toggle("hidden", leftPaneMode !== "pieces");
  const qbpPane = document.getElementById("bp-qbp-pane");
  if (qbpPane) qbpPane.classList.toggle("hidden", leftPaneMode !== "quickbps");
  if (leftPaneMode === "quickbps") renderQuickBpPane();
}

function updateQuickBpGhosts() {
  if (!activeQuickBp || !quickBpAnchor) {
    viewport.setGhosts([]);
    return;
  }
  const preview = quickBpLib.instantiateAt(
    activeQuickBp,
    quickBpAnchor.pos,
    activeYawDeg,
    catalogByClass,
    nextActorId,
    getPlacementGridCm(),
  );
  viewport.setGhosts(
    preview.map((a) => ({
      ...a,
      valid: !enforceBounds || isInsideDesignerBounds(a.pos, bpState.dims, a.buildable),
    })),
  );
  updateStatusHud();
}

function commitQuickBpPlacement() {
  if (!activeQuickBp || !quickBpAnchor) return false;
  const batch = quickBpLib.instantiateAt(
    activeQuickBp,
    quickBpAnchor.pos,
    activeYawDeg,
    catalogByClass,
    nextActorId,
    getPlacementGridCm(),
  );
  if (enforceBounds && batch.some((a) => !isInsideDesignerBounds(a.pos, bpState.dims, a.buildable))) {
    showToast("Quick BP extends out of Designer bounds (toggle Bounds or switch to Custom)");
    return false;
  }
  bpState.addActors(batch, false);
  if (hLocked) {
    hLocked = false;
    syncToolbarButtons();
    renderMobileContextBar();
  }
  showToast(`Stamped "${activeQuickBp.name}" (${batch.length} pcs)`);
  return true;
}

function selectQuickBp(item) {
  if (!item) return;
  setToolMode("build");
  activeQuickBp = item;
  quickBpAnchor = null;
  renderQuickBpPane();
  syncToolbarButtons();
  renderMobileContextBar();
  updateStatusHud();
  if (isMobileLayout()) {
    setMobileDrawer(null);
    showToast(`Quick BP: ${item.name}`);
  }
}

function populateQuickBpFolderSelect(selectedId = "") {
  const sel = document.getElementById("bp-qbp-folder");
  if (!sel) return;
  const opts = quickBpLib.getFolderOptions();
  sel.innerHTML = `<option value="">(Root — Unsorted)</option>` +
    opts.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join("");
  sel.value = selectedId || "";
}

function openQuickBpSaveModal() {
  const sel = bpState.actors.filter((a) => bpState.selectedIds.has(a.id));
  if (sel.length === 0) {
    showToast("Select one or more pieces first to save a Quick Blueprint");
    return;
  }
  const modal = document.getElementById("bp-quickbp-modal");
  const sum = document.getElementById("bp-qbp-summary");
  const nameInp = document.getElementById("bp-qbp-name");
  if (!modal || !nameInp) return;

  if (sum) sum.textContent = `${sel.length} selected piece${sel.length === 1 ? "" : "s"} will be normalized for stamp placement.`;
  const firstBld = sel[0].buildable || catalogByClass.get((sel[0].classPath || "").split(".").pop());
  nameInp.value = sel.length === 1 ? (firstBld?.displayName || "Quick Piece") : `Assembly (${sel.length} pcs)`;
  populateQuickBpFolderSelect("");
  modal.classList.remove("hidden");
  requestAnimationFrame(() => {
    nameInp.focus();
    nameInp.select();
  });
}

function closeQuickBpSaveModal() {
  document.getElementById("bp-quickbp-modal")?.classList.add("hidden");
}

function renderQuickBpPane() {
  updateQuickBpCountBadge();
  const pane = document.getElementById("bp-qbp-pane");
  if (!pane) return;

  const folderOpts = quickBpLib.getFolderOptions();
  const tree = quickBpLib.getTree();

  const renderItemHtml = (it) => {
    const isSel = activeQuickBp?.id === it.id;
    const w = ((it.sizeCm?.[0] || 0) / 100).toFixed(1);
    const d = ((it.sizeCm?.[1] || 0) / 100).toFixed(1);
    return `
      <div class="bp-qbp-item ${isSel ? "selected" : ""}">
        <button type="button" class="bp-qbp-item-main" data-qbp-pick="${esc(it.id)}" title="Click to place in 3D viewport">
          <span class="bp-qbp-item-name">⭐ ${esc(it.name)}</span>
          <span class="bp-qbp-item-meta">${it.actorCount} pcs · ${w}×${d}m</span>
        </button>
        <div class="bp-qbp-item-actions">
          <select class="bp-qbp-move-sel" data-qbp-move="${esc(it.id)}" title="Move to folder">
            <option value="" ${!it.folderId ? "selected" : ""}>Root</option>
            ${folderOpts.map((o) => `<option value="${esc(o.id)}" ${it.folderId === o.id ? "selected" : ""}>${esc(o.label)}</option>`).join("")}
          </select>
          <button type="button" class="bp-qbp-icon-btn" data-qbp-ren="${esc(it.id)}" title="Rename">✏️</button>
          <button type="button" class="bp-qbp-icon-btn" data-qbp-del="${esc(it.id)}" title="Delete" style="color:#fca5a5;">🗑️</button>
        </div>
      </div>
    `;
  };

  const renderFolderHtml = (node) => {
    const f = node.folder;
    const isCol = collapsedQbpFolders.has(f.id);
    return `
      <div class="bp-qbp-folder">
        <div class="bp-qbp-folder-head">
          <button type="button" class="bp-qbp-folder-toggle" data-fld-tog="${esc(f.id)}">${isCol ? "▸" : "▾"} 📁 ${esc(f.name)} (${node.totalItems})</button>
          <div class="bp-qbp-folder-acts">
            <button type="button" class="bp-qbp-icon-btn" data-fld-sub="${esc(f.id)}" title="New subfolder inside ${esc(f.name)}">+Sub</button>
            <button type="button" class="bp-qbp-icon-btn" data-fld-ren="${esc(f.id)}" title="Rename folder">✏️</button>
            <button type="button" class="bp-qbp-icon-btn" data-fld-del="${esc(f.id)}" title="Delete folder (keeps items)" style="color:#fca5a5;">🗑️</button>
          </div>
        </div>
        ${isCol ? "" : `
          <div class="bp-qbp-children">
            ${node.children.map(renderFolderHtml).join("")}
            ${node.items.map(renderItemHtml).join("")}
          </div>
        `}
      </div>
    `;
  };

  pane.innerHTML = `
    <div class="bp-qbp-head">
      <button type="button" id="qbp-newfld-btn" class="bp-mini-btn">+ Folder</button>
      <button type="button" id="qbp-save-sel-btn" class="bp-mini-btn bp-accent-btn">⭐ From Selection</button>
      <button type="button" id="qbp-export-btn" class="bp-mini-btn" title="Backup Quick BPs JSON">⬇ JSON</button>
      <button type="button" id="qbp-import-btn" class="bp-mini-btn" title="Import Quick BPs JSON">⬆ JSON</button>
      ${gdriveConnected ? `<button type="button" id="qbp-gd-sync-btn" class="bp-mini-btn" title="Sync Quick Blueprints with ${esc(getCloudLabel())}">☁️ Sync</button>` : ""}
      <input id="qbp-import-file" type="file" accept=".json" class="hidden" />
    </div>
    ${quickBpLib.items.length === 0 && quickBpLib.folders.length === 0 ? `
      <div style="font-size:12px; color:var(--muted); padding:10px 4px; line-height:1.5;">
        No Quick Blueprints yet.<br/>Select pieces in <strong>Select (V)</strong> mode and click <strong>⭐ Quick BP</strong> in the Inspector to save reusable sub-assemblies.
      </div>
    ` : ""}
    ${tree.folders.map(renderFolderHtml).join("")}
    ${tree.rootItems.map(renderItemHtml).join("")}
  `;

  pane.querySelector("#qbp-newfld-btn")?.addEventListener("click", () => {
    const nm = prompt("New Folder name:");
    if (nm && nm.trim()) {
      quickBpLib.createFolder(nm, null);
      renderQuickBpPane();
    }
  });
  pane.querySelector("#qbp-save-sel-btn")?.addEventListener("click", openQuickBpSaveModal);
  pane.querySelector("#qbp-gd-sync-btn")?.addEventListener("click", () => syncQuickBpsWithDrive({ manual: true }));
  pane.querySelector("#qbp-export-btn")?.addEventListener("click", () => {
    const bytes = new TextEncoder().encode(quickBpLib.exportJson());
    triggerBlobDownload(bytes, "quick_blueprints_backup.json");
    showToast(`Exported ${quickBpLib.items.length} Quick BP(s)`);
  });
  const qbpImp = pane.querySelector("#qbp-import-file");
  pane.querySelector("#qbp-import-btn")?.addEventListener("click", () => qbpImp?.click());
  qbpImp?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const res = quickBpLib.importJson(await f.text());
      renderQuickBpPane();
      showToast(`Imported ${res.addedItems} Quick BP(s) & ${res.addedFolders} folder(s)`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
    qbpImp.value = "";
  });

  pane.querySelectorAll("[data-fld-tog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fid = btn.dataset.fldTog;
      if (collapsedQbpFolders.has(fid)) collapsedQbpFolders.delete(fid);
      else collapsedQbpFolders.add(fid);
      renderQuickBpPane();
    });
  });
  pane.querySelectorAll("[data-fld-sub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nm = prompt("New Subfolder name:");
      if (nm && nm.trim()) {
        collapsedQbpFolders.delete(btn.dataset.fldSub);
        quickBpLib.createFolder(nm, btn.dataset.fldSub);
        renderQuickBpPane();
      }
    });
  });
  pane.querySelectorAll("[data-fld-ren]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cur = quickBpLib.folders.find((f) => f.id === btn.dataset.fldRen);
      const nm = prompt("Rename folder:", cur?.name || "");
      if (nm && nm.trim()) {
        quickBpLib.renameFolder(btn.dataset.fldRen, nm);
        renderQuickBpPane();
      }
    });
  });
  pane.querySelectorAll("[data-fld-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (confirm("Delete folder? Items and subfolders inside will move up one level.")) {
        quickBpLib.deleteFolder(btn.dataset.fldDel);
        renderQuickBpPane();
      }
    });
  });

  pane.querySelectorAll("[data-qbp-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const it = quickBpLib.getItem(btn.dataset.qbpPick);
      if (it) selectQuickBp(it);
    });
  });
  pane.querySelectorAll("[data-qbp-move]").forEach((sel) => {
    sel.addEventListener("change", () => {
      quickBpLib.moveItem(sel.dataset.qbpMove, sel.value || null);
      renderQuickBpPane();
    });
  });
  pane.querySelectorAll("[data-qbp-ren]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cur = quickBpLib.getItem(btn.dataset.qbpRen);
      const nm = prompt("Rename Quick Blueprint:", cur?.name || "");
      if (nm && nm.trim()) {
        quickBpLib.renameItem(btn.dataset.qbpRen, nm);
        renderQuickBpPane();
      }
    });
  });
  pane.querySelectorAll("[data-qbp-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cur = quickBpLib.getItem(btn.dataset.qbpDel);
      if (confirm(`Delete Quick Blueprint "${cur?.name || ""}"?`)) {
        if (activeQuickBp?.id === btn.dataset.qbpDel) {
          activeQuickBp = null;
          quickBpAnchor = null;
          viewport.setGhosts([]);
        }
        quickBpLib.deleteItem(btn.dataset.qbpDel);
        renderQuickBpPane();
      }
    });
  });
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
          <div><strong>LMB</strong>: Place / Select / Marquee · <strong>Esc</strong>: Drop to Select</div>
          <div><strong>RMB Drag</strong>: Orbit · <strong>MMB Click</strong>: Sample · <strong>MMB Drag</strong>: Pan</div>
          <div><strong>Alt+Drag Piece</strong>: Duplicate &amp; Snap · <strong>Alt+Click</strong>: Clone in Place</div>
          <div><strong>Wheel</strong>: Zoom · <strong>Shift+Wheel / R</strong>: Rotate · <strong>Ctrl+Wheel</strong>: Snap Step</div>
          <div><strong>Beams</strong>: Hold <strong>Shift</strong> Vert · <strong>Ctrl</strong> Horiz · <strong>C</strong> Cycle</div>
          <div><strong>G</strong>: Snap / Free Place · <strong>Z</strong>: Zoop · <strong>H</strong>: Lock (${nudgeStepCm}cm)</div>
          <div><strong>Ctrl+Arrows</strong> · <strong>Shift/Alt+PgUp/Dn</strong> · <strong>⚡ Fine</strong>: ${smallNudgeStepCm}cm</div>
          <div><strong>Tab</strong>: Hide / Show All HUD · <strong>N</strong> / <strong>/</strong>: Quick Search</div>
          <div><strong>F</strong>: Fly-Cam · Drag numbers or click ⌖ to round</div>
        </div>
        <div class="bp-sec-title" style="margin-top:8px;">Touch Controls</div>
        <div style="font-size:12px; color:var(--muted); line-height:1.55;">
          <div><strong>1-Finger Drag</strong>: Orbit · <strong>2-Finger Pinch/Drag</strong>: Zoom &amp; Pan</div>
          <div><strong>Tap</strong>: Place / Select · <strong>🔒 Aim</strong>: Preview &amp; Nudge</div>
        </div>
      </div>
      <div class="bp-sec-card">
        <div class="bp-sec-title">Scene Summary</div>
        <div style="font-size:12.5px;">
          Actors: <strong>${bpState.actors.length}</strong><br/>
          Designer: <strong>${bpState.dims.join(" x ")}</strong> foundations (${bpState.dims[0] * 8}m x ${bpState.dims[1] * 8}m x ${bpState.dims[2] * 8}m)
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" id="insp-center-btn" class="bp-tool-btn" style="flex:1;" title="Center all pieces around Designer (0, 0)">🎯 Center on Origin</button>
          <button type="button" id="insp-clear-btn" class="bp-tool-btn" style="color:#fca5a5;">🗑️ Clear</button>
        </div>
      </div>
    `;
    document.getElementById("insp-center-btn")?.addEventListener("click", () => {
      if (bpState.centerBlueprintOnOrigin()) {
        viewport.frameActors(bpState.actors);
        showToast("Centered blueprint on Designer (0, 0)");
      } else {
        showToast("Blueprint is already centered on Designer (0, 0)");
      }
    });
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
  const rawEm = Number(first.sign?.emissive ?? 1);
  const isStdEm = [0, 1, 2, 3].includes(rawEm);
  const rawGl = Number(first.sign?.glossiness ?? 0);
  const isStdGl = rawGl === 0 || rawGl === 1;
  const selKey = sel.map((a) => a.id).join(",");
  if (selKey !== lastGroupSelKey) {
    lastGroupSelKey = selKey;
    groupYawAccum = 0;
  }
  const grp = sel.length > 1 ? bpState.getSelectedGroupInfo() : null;
  const roundBarHtml = (includeYawOnly = false) => `
    <div class="bp-round-bar">
      <span style="font-size:10.5px; color:var(--muted); font-weight:700;">Round:</span>
      <select id="tr-round-pos" class="bp-round-sel" title="Location Round Increment">
        ${VALID_NUDGE_STEPS.map((v) => `<option value="${v}" ${roundPosStepCm === v ? "selected" : ""}>${v}cm</option>`).join("")}
      </select>
      <select id="tr-round-rot" class="bp-round-sel" title="Rotation Round Increment">
        ${VALID_ROUND_ROT_STEPS.map((v) => `<option value="${v}" ${roundRotStepDeg === v ? "selected" : ""}>${v}°</option>`).join("")}
      </select>
      <button type="button" id="tr-round-loc-btn" class="bp-mini-btn" title="Round ${includeYawOnly ? "Group X, Y, Z" : "X, Y, Z"}">⌖ Loc</button>
      <button type="button" id="tr-round-rot-btn" class="bp-mini-btn" title="Round ${includeYawOnly ? "Group Yaw" : "Pitch, Yaw, Roll"}">⌖ ${includeYawOnly ? "Yaw" : "Rot"}</button>
      <button type="button" id="tr-round-all-btn" class="bp-mini-btn" title="Round Location &amp; Rotation">⌖ All</button>
      ${includeYawOnly ? `<button type="button" id="tr-round-each-btn" class="bp-mini-btn" title="Round each individual piece separately">⌖ Each</button>` : ""}
    </div>
  `;

  body.innerHTML = `
    <div class="bp-sec-card">
      <div class="bp-sec-title">
        <span>${sel.length === 1 ? esc(bld?.displayName || "Selected Piece") : `${sel.length} Pieces Selected`}</span>
      </div>
      <div style="display:flex; gap:5px; flex-wrap:wrap;">
        <button type="button" id="insp-quickbp-btn" class="bp-mini-btn bp-accent-btn" title="Save selection as reusable Quick Blueprint">⭐ Quick BP</button>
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
      ${roundBarHtml(false)}
      <div class="bp-grid-3">
        <div class="bp-num-field"><div class="bp-num-label-row"><label>X</label><button type="button" class="bp-round-mini" data-round-axis="x" title="Round X to ${roundPosStepCm}cm">⌖</button></div><input id="tr-x" type="number" step="10" value="${Math.round(first.pos[0] * 10) / 10}" /></div>
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Y</label><button type="button" class="bp-round-mini" data-round-axis="y" title="Round Y to ${roundPosStepCm}cm">⌖</button></div><input id="tr-y" type="number" step="10" value="${Math.round(first.pos[1] * 10) / 10}" /></div>
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Z</label><button type="button" class="bp-round-mini" data-round-axis="z" title="Round Z to ${roundPosStepCm}cm">⌖</button></div><input id="tr-z" type="number" step="10" value="${Math.round(first.pos[2] * 10) / 10}" /></div>
      </div>
      <div class="bp-grid-3">
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Pitch</label><button type="button" class="bp-round-mini" data-round-axis="pitch" title="Round Pitch to ${roundRotStepDeg}°">⌖</button></div><input id="tr-p" type="number" step="5" value="${pitch}" /></div>
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Yaw</label><button type="button" class="bp-round-mini" data-round-axis="yaw" title="Round Yaw to ${roundRotStepDeg}°">⌖</button></div><input id="tr-yaw" type="number" step="5" value="${yaw}" /></div>
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Roll</label><button type="button" class="bp-round-mini" data-round-axis="roll" title="Round Roll to ${roundRotStepDeg}°">⌖</button></div><input id="tr-r" type="number" step="5" value="${roll}" /></div>
      </div>
      ${isDraggableBeam(bld) ? `
      <div class="bp-num-field" style="margin-top:6px;">
        <label>Beam Length (cm)</label>
        <input id="tr-beamlen" type="number" min="50" max="4000" step="100" value="${Math.round(first.beamLength ?? 400)}" />
      </div>
      ` : ""}
    </div>
    ` : `
    <div class="bp-sec-card">
      <div class="bp-sec-title">Group Transform (${sel.length} pcs · cm / Yaw)</div>
      ${roundBarHtml(true)}
      <div class="bp-grid-3">
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Group X</label><button type="button" class="bp-round-mini" data-grp-round="x" title="Round Group X to ${roundPosStepCm}cm">⌖</button></div><input id="grp-x" type="number" step="10" value="${grp?.cx ?? 0}" /></div>
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Group Y</label><button type="button" class="bp-round-mini" data-grp-round="y" title="Round Group Y to ${roundPosStepCm}cm">⌖</button></div><input id="grp-y" type="number" step="10" value="${grp?.cy ?? 0}" /></div>
        <div class="bp-num-field"><div class="bp-num-label-row"><label>Base Z</label><button type="button" class="bp-round-mini" data-grp-round="z" title="Round Base Z to ${roundPosStepCm}cm">⌖</button></div><input id="grp-z" type="number" step="10" value="${grp?.minZ ?? 0}" /></div>
      </div>
      <div class="bp-grid-2" style="align-items:end;">
        <div class="bp-num-field">
          <div class="bp-num-label-row"><label>Group Yaw Δ</label><button type="button" class="bp-round-mini" data-grp-round="yaw" title="Round first piece Yaw to ${roundRotStepDeg}°">⌖</button></div>
          <input id="grp-yaw" type="number" step="5" value="${groupYawAccum}" />
        </div>
        <div style="display:flex; gap:4px; flex-wrap:wrap;">
          <button type="button" class="bp-mini-btn" data-grp-rot="-90">-90°</button>
          <button type="button" class="bp-mini-btn" data-grp-rot="90">+90°</button>
          <button type="button" class="bp-mini-btn" data-grp-rot="45">+45°</button>
          <button type="button" class="bp-mini-btn" data-grp-rot="180">180°</button>
        </div>
      </div>
    </div>
    `}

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
        <div class="bp-num-field">
          <label>Emission${!isStdEm ? ` <span class="bp-custom-val-tag">(${+rawEm.toFixed(2)})</span>` : ""}</label>
          <div class="bp-seg-group" role="group" aria-label="Sign Emission">
            ${[0, 1, 2, 3].map((v) => `<button type="button" class="bp-seg-btn ${rawEm === v ? "active" : ""}" data-sg-em="${v}" title="Emission ${v}">${v}</button>`).join("")}
          </div>
        </div>
        <div class="bp-num-field">
          <label>Finish${!isStdGl ? ` <span class="bp-custom-val-tag">(${+rawGl.toFixed(2)})</span>` : ""}</label>
          <div class="bp-seg-group" role="group" aria-label="Sign Finish">
            <button type="button" class="bp-seg-btn ${rawGl === 0 ? "active" : ""}" data-sg-gl="0" title="Matte finish (0)">Matte</button>
            <button type="button" class="bp-seg-btn ${rawGl === 1 ? "active" : ""}" data-sg-gl="1" title="Glossy finish (1)">Glossy</button>
          </div>
        </div>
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

  document.getElementById("insp-quickbp-btn")?.addEventListener("click", openQuickBpSaveModal);
  document.getElementById("insp-dup-btn")?.addEventListener("click", () => { bpState.copySelected(); bpState.pasteClipboard(); });
  document.getElementById("insp-mirx-btn")?.addEventListener("click", () => bpState.mirrorSelected("x"));
  document.getElementById("insp-miry-btn")?.addEventListener("click", () => bpState.mirrorSelected("y"));
  document.getElementById("insp-rot90-btn")?.addEventListener("click", () => bpState.rotateSelected(90, getPlacementGridCm()));
  document.getElementById("insp-del-btn")?.addEventListener("click", () => bpState.deleteSelected());

  document.getElementById("tr-round-pos")?.addEventListener("change", (e) => {
    const v = parseInt(e.target.value, 10);
    if (VALID_NUDGE_STEPS.includes(v)) {
      roundPosStepCm = v;
      saveBuilderPrefs();
      body.querySelectorAll("[data-round-axis='x'],[data-round-axis='y'],[data-round-axis='z'],[data-grp-round='x'],[data-grp-round='y'],[data-grp-round='z']")
        .forEach((b) => { b.title = `Round to ${v}cm`; });
    }
  });
  document.getElementById("tr-round-rot")?.addEventListener("change", (e) => {
    const v = parseInt(e.target.value, 10);
    if (VALID_ROUND_ROT_STEPS.includes(v)) {
      roundRotStepDeg = v;
      saveBuilderPrefs();
      body.querySelectorAll("[data-round-axis='pitch'],[data-round-axis='yaw'],[data-round-axis='roll'],[data-grp-round='yaw']")
        .forEach((b) => { b.title = `Round to ${v}°`; });
    }
  });

  const isGroupSel = sel.length > 1;
  document.getElementById("tr-round-loc-btn")?.addEventListener("click", () => {
    bpState.roundSelected({ posStep: roundPosStepCm, axes: ["x", "y", "z"], groupMode: isGroupSel });
    showToast(`Rounded ${isGroupSel ? "group " : ""}location to ${roundPosStepCm}cm`);
  });
  document.getElementById("tr-round-rot-btn")?.addEventListener("click", () => {
    bpState.roundSelected({ rotStep: roundRotStepDeg, axes: isGroupSel ? ["yaw"] : ["pitch", "yaw", "roll"], groupMode: isGroupSel });
    showToast(`Rounded ${isGroupSel ? "group yaw" : "rotation"} to ${roundRotStepDeg}°`);
  });
  document.getElementById("tr-round-all-btn")?.addEventListener("click", () => {
    bpState.roundSelected({ posStep: roundPosStepCm, rotStep: roundRotStepDeg, axes: isGroupSel ? ["x", "y", "z", "yaw"] : ["x", "y", "z", "pitch", "yaw", "roll"], groupMode: isGroupSel });
    showToast(`Rounded to ${roundPosStepCm}cm / ${roundRotStepDeg}°`);
  });
  document.getElementById("tr-round-each-btn")?.addEventListener("click", () => {
    bpState.roundSelected({ posStep: roundPosStepCm, rotStep: roundRotStepDeg, axes: ["x", "y", "z", "pitch", "yaw", "roll"], groupMode: false });
    showToast(`Rounded each piece to ${roundPosStepCm}cm / ${roundRotStepDeg}°`);
  });

  if (sel.length === 1) {
    body.querySelectorAll("[data-round-axis]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ax = btn.dataset.roundAxis;
        const isPos = ax === "x" || ax === "y" || ax === "z";
        bpState.roundSelected({
          posStep: isPos ? roundPosStepCm : null,
          rotStep: isPos ? null : roundRotStepDeg,
          axes: [ax],
          groupMode: false,
        });
        showToast(`Rounded ${ax.toUpperCase()} to ${isPos ? `${roundPosStepCm}cm` : `${roundRotStepDeg}°`}`);
      });
    });
    const applyTransformFromInputs = (save = false) => {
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
      if (save) {
        bpState.saveDraft();
        syncToolbarButtons();
      }
      viewport.setScene({ actors: bpState.actors });
    };
    const commitTransform = () => {
      bpState.pushUndo();
      applyTransformFromInputs(true);
    };
    for (const id of ["tr-x", "tr-y", "tr-z"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener("change", commitTransform);
      attachNumberScrubber(el, {
        baseStep: 1,
        coarseStep: 10,
        fineStep: 0.1,
        pxPerStep: 2,
        min: id === "tr-z" ? 0 : -Infinity,
        decimals: 1,
        onStart: () => bpState.pushUndo(),
        onChange: () => applyTransformFromInputs(false),
        onEnd: () => applyTransformFromInputs(true),
      });
    }
    for (const id of ["tr-p", "tr-yaw", "tr-r"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener("change", commitTransform);
      attachNumberScrubber(el, {
        baseStep: 1,
        coarseStep: 5,
        fineStep: 0.1,
        pxPerStep: 3,
        decimals: 1,
        onStart: () => bpState.pushUndo(),
        onChange: () => applyTransformFromInputs(false),
        onEnd: () => applyTransformFromInputs(true),
      });
    }
    const beamLenEl = document.getElementById("tr-beamlen");
    if (beamLenEl) {
      const applyBeamLen = (save = false) => {
        const val = Math.max(50, Math.min(4000, parseFloat(beamLenEl.value) || 400));
        first.beamLength = val;
        first.dirty = true;
        if (save) {
          bpState.saveDraft();
          syncToolbarButtons();
        }
        viewport.setScene({ actors: bpState.actors });
      };
      beamLenEl.addEventListener("change", () => {
        bpState.pushUndo();
        applyBeamLen(true);
      });
      attachNumberScrubber(beamLenEl, {
        baseStep: 10,
        coarseStep: 50,
        fineStep: 1,
        pxPerStep: 2,
        min: 50,
        max: 4000,
        decimals: 0,
        onStart: () => bpState.pushUndo(),
        onChange: () => applyBeamLen(false),
        onEnd: () => applyBeamLen(true),
      });
    }
  } else {
    const grpX = document.getElementById("grp-x");
    const grpY = document.getElementById("grp-y");
    const grpZ = document.getElementById("grp-z");
    const grpYaw = document.getElementById("grp-yaw");
    let yawCommitted = groupYawAccum;
    let scrubSnap = null;
    let scrubInfo = null;
    let scrubYawBase = groupYawAccum;

    const commitGroupFromInputs = () => {
      const curInfo = bpState.getSelectedGroupInfo();
      const snap = bpState.captureSelectedTransformSnapshot();
      if (!curInfo || !snap) return;
      const dx = (parseFloat(grpX?.value) || 0) - curInfo.cx;
      const dy = (parseFloat(grpY?.value) || 0) - curInfo.cy;
      const dz = Math.max(0, parseFloat(grpZ?.value) || 0) - curInfo.minZ;
      const nextYaw = parseFloat(grpYaw?.value) || 0;
      const deltaYaw = nextYaw - yawCommitted;
      bpState.pushUndo();
      bpState.transformSelectedGroupFromSnapshot(snap, dx, dy, dz, deltaYaw, false, getPlacementGridCm());
      yawCommitted = nextYaw;
      groupYawAccum = normalizeDeg(nextYaw);
      bpState.saveDraft();
      syncToolbarButtons();
      viewport.setScene({ actors: bpState.actors });
    };

    const startGroupScrub = () => {
      scrubSnap = bpState.captureSelectedTransformSnapshot();
      scrubInfo = bpState.getSelectedGroupInfo();
      scrubYawBase = yawCommitted;
      bpState.pushUndo();
    };
    const updateGroupScrub = () => {
      if (!scrubSnap || !scrubInfo) return;
      const dx = (parseFloat(grpX?.value) || 0) - scrubInfo.cx;
      const dy = (parseFloat(grpY?.value) || 0) - scrubInfo.cy;
      const dz = Math.max(0, parseFloat(grpZ?.value) || 0) - scrubInfo.minZ;
      const nextYaw = parseFloat(grpYaw?.value) || 0;
      const deltaYaw = nextYaw - scrubYawBase;
      bpState.transformSelectedGroupFromSnapshot(scrubSnap, dx, dy, dz, deltaYaw, false, getPlacementGridCm());
      viewport.setScene({ actors: bpState.actors });
    };
    const endGroupScrub = () => {
      yawCommitted = parseFloat(grpYaw?.value) || 0;
      groupYawAccum = normalizeDeg(yawCommitted);
      scrubSnap = null;
      scrubInfo = null;
      bpState.saveDraft();
      syncToolbarButtons();
    };

    for (const [el, isZ] of [[grpX, false], [grpY, false], [grpZ, true]]) {
      if (!el) continue;
      el.addEventListener("change", commitGroupFromInputs);
      attachNumberScrubber(el, {
        baseStep: 1,
        coarseStep: 10,
        fineStep: 0.1,
        pxPerStep: 2,
        min: isZ ? 0 : -Infinity,
        decimals: 1,
        onStart: startGroupScrub,
        onChange: updateGroupScrub,
        onEnd: endGroupScrub,
      });
    }
    if (grpYaw) {
      grpYaw.addEventListener("change", commitGroupFromInputs);
      attachNumberScrubber(grpYaw, {
        baseStep: 1,
        coarseStep: 5,
        fineStep: 0.1,
        pxPerStep: 3,
        decimals: 1,
        onStart: startGroupScrub,
        onChange: updateGroupScrub,
        onEnd: endGroupScrub,
      });
    }

    body.querySelectorAll("[data-grp-rot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = parseFloat(btn.dataset.grpRot) || 0;
        groupYawAccum = normalizeDeg(groupYawAccum + d);
        bpState.rotateSelected(d, getPlacementGridCm());
      });
    });

    body.querySelectorAll("[data-grp-round]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ax = btn.dataset.grpRound;
        if (ax === "yaw") {
          bpState.roundSelected({ rotStep: roundRotStepDeg, axes: ["yaw"], groupMode: true });
          showToast(`Rounded group yaw to ${roundRotStepDeg}°`);
        } else {
          bpState.roundSelected({ posStep: roundPosStepCm, axes: [ax], groupMode: true });
          showToast(`Rounded group ${ax.toUpperCase()} to ${roundPosStepCm}cm`);
        }
      });
    });
  }

  if (first.sign) {
    const syncSignFromInputs = () => {
      const txt = document.getElementById("sg-text").value;
      const fg = document.getElementById("sg-fg").value;
      const bg = document.getElementById("sg-bg").value;
      const aux = document.getElementById("sg-aux").value;
      for (const a of sel) {
        if (!a.sign) continue;
        a.sign.texts = [{ elementName: "Name", text: txt }];
        a.sign.fgColor = fg;
        a.sign.bgColor = bg;
        a.sign.auxColor = aux;
        a.dirty = true;
      }
    };
    for (const id of ["sg-text", "sg-fg", "sg-bg", "sg-aux"]) {
      const el = document.getElementById(id);
      el?.addEventListener("input", () => {
        syncSignFromInputs();
        viewport.setScene({ actors: bpState.actors });
      });
      el?.addEventListener("change", () => {
        bpState.pushUndo();
        syncSignFromInputs();
        bpState.saveDraft();
        syncToolbarButtons();
        viewport.setScene({ actors: bpState.actors });
      });
    }
    body.querySelectorAll("[data-sg-em]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = parseInt(btn.dataset.sgEm, 10) || 0;
        bpState.pushUndo();
        for (const a of sel) {
          if (!a.sign) continue;
          a.sign.emissive = val;
          a.dirty = true;
        }
        bpState.saveDraft();
        viewport.setScene({ actors: bpState.actors });
        body.querySelectorAll("[data-sg-em]").forEach((b) => b.classList.toggle("active", b === btn));
        btn.closest(".bp-num-field")?.querySelector(".bp-custom-val-tag")?.remove();
        syncToolbarButtons();
      });
    });
    body.querySelectorAll("[data-sg-gl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = parseInt(btn.dataset.sgGl, 10) || 0;
        bpState.pushUndo();
        for (const a of sel) {
          if (!a.sign) continue;
          a.sign.glossiness = val;
          a.dirty = true;
        }
        bpState.saveDraft();
        viewport.setScene({ actors: bpState.actors });
        body.querySelectorAll("[data-sg-gl]").forEach((b) => b.classList.toggle("active", b === btn));
        btn.closest(".bp-num-field")?.querySelector(".bp-custom-val-tag")?.remove();
        syncToolbarButtons();
      });
    });
  }

  if (first.light) {
    const ltSlotEl = document.getElementById("lt-slot");
    const ltIntEl = document.getElementById("lt-int");
    const applyLight = (save = false) => {
      first.light.colorSlot = parseInt(ltSlotEl?.value, 10) || 0;
      first.light.intensity = parseFloat(ltIntEl?.value) || 1;
      first.dirty = true;
      if (save) {
        bpState.saveDraft();
        syncToolbarButtons();
      }
    };
    const commitLight = () => {
      bpState.pushUndo();
      applyLight(true);
    };
    ltSlotEl?.addEventListener("change", commitLight);
    ltIntEl?.addEventListener("change", commitLight);
    if (ltSlotEl) {
      attachNumberScrubber(ltSlotEl, {
        baseStep: 1,
        coarseStep: 1,
        fineStep: 1,
        pxPerStep: 18,
        min: 0,
        max: 6,
        decimals: 0,
        onStart: () => bpState.pushUndo(),
        onChange: () => applyLight(false),
        onEnd: () => applyLight(true),
      });
    }
    if (ltIntEl) {
      attachNumberScrubber(ltIntEl, {
        baseStep: 0.1,
        coarseStep: 0.5,
        fineStep: 0.05,
        pxPerStep: 8,
        min: 0,
        max: 5,
        decimals: 2,
        onStart: () => bpState.pushUndo(),
        onChange: () => applyLight(false),
        onEnd: () => applyLight(true),
      });
    }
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

function countFilesInTreeNode(node) {
  if (!node) return 0;
  let total = node.files?.length || 0;
  for (const sub of node.folders || []) {
    total += countFilesInTreeNode(sub);
  }
  return total;
}

function getActiveGDriveRoot() {
  if (!gdriveTree) return null;
  return gdriveSection === "universal" ? gdriveTree.universal : gdriveTree.prototypes;
}

function updateGDriveScriptPreview() {
  const pre = document.getElementById("bp-gd-script-preview");
  if (!pre) return;
  const fid = document.getElementById("bp-gd-setup-fid")?.value?.trim() || "PASTE_YOUR_FOLDER_ID_HERE";
  const pinInp = document.getElementById("bp-gd-pin")?.value;
  const pinVal = pinInp !== undefined && pinInp !== "" ? pinInp : (gdrive.pin || "CHANGE_ME_PIN");
  pre.value = generateAppsScriptTemplate(fid, pinVal);
}

function setModalCloudTab(tab) {
  modalCloudTab = tab === "gdrive" ? "gdrive" : "github";
  document.getElementById("bp-cloud-tab-github")?.classList.toggle("active", modalCloudTab === "github");
  document.getElementById("bp-cloud-tab-gdrive")?.classList.toggle("active", modalCloudTab === "gdrive");
  document.getElementById("bp-cloud-pane-github")?.classList.toggle("hidden", modalCloudTab !== "github");
  document.getElementById("bp-cloud-pane-gdrive")?.classList.toggle("hidden", modalCloudTab !== "gdrive");
}

function syncGDriveModalState(statusMsg = null, isErr = false) {
  const ghRepoInp = document.getElementById("bp-gh-repo");
  const ghBranchInp = document.getElementById("bp-gh-branch");
  const ghPathInp = document.getElementById("bp-gh-path");
  const ghTokenInp = document.getElementById("bp-gh-token");
  const ghAutoChk = document.getElementById("bp-gh-autosync");
  const ghStatusEl = document.getElementById("bp-gh-status");
  const ghShareBtn = document.getElementById("bp-gh-sharelink-btn");
  const ghShareNativeBtn = document.getElementById("bp-gh-share-native-btn");
  const ghPairBox = document.getElementById("bp-gh-pair-box");
  const ghQrEl = document.getElementById("bp-gh-qr");
  const ghDiscBtn = document.getElementById("bp-gh-disconnect-btn");
  const ghCfg = githubCloud.isConfigured();
  if (ghRepoInp) ghRepoInp.value = githubCloud.repo || "";
  if (ghBranchInp) ghBranchInp.value = githubCloud.branch || "";
  if (ghPathInp) ghPathInp.value = githubCloud.basePath || "";
  if (ghTokenInp) ghTokenInp.value = githubCloud.token || "";
  if (ghAutoChk) ghAutoChk.checked = Boolean(githubCloud.autoSyncQbp);
  if (ghShareBtn) ghShareBtn.classList.toggle("hidden", !ghCfg);
  if (ghShareNativeBtn) ghShareNativeBtn.classList.toggle("hidden", !ghCfg || typeof navigator.share !== "function");
  if (ghPairBox) ghPairBox.classList.toggle("hidden", !ghCfg);
  if (ghQrEl) {
    if (ghCfg) {
      const url = githubCloud.buildPairingUrl();
      try {
        ghQrEl.innerHTML = url ? renderQrSvg(url, { size: 176 }) : "";
      } catch (err) {
        ghQrEl.textContent = `QR unavailable: ${err.message}`;
      }
    } else {
      ghQrEl.innerHTML = "";
    }
  }
  if (ghDiscBtn) ghDiscBtn.classList.toggle("hidden", !ghCfg);
  if (ghStatusEl) {
    ghStatusEl.classList.remove("ok", "err");
    if (statusMsg && (modalCloudTab === "github" || cloudProvider === "github")) {
      ghStatusEl.textContent = statusMsg;
      ghStatusEl.classList.add(isErr ? "err" : "ok");
    } else if (gdriveConnected && cloudProvider === "github") {
      ghStatusEl.textContent = `Connected to GitHub (${githubCloud.repo} · ${githubCloud.resolvedBranch}). ${gdriveSyncStatus || "Ready."}`;
      ghStatusEl.classList.add("ok");
    } else if (githubCloud.isConfigured()) {
      ghStatusEl.textContent = "Saved GitHub repo settings. Click Connect & Sync to verify.";
    } else {
      ghStatusEl.textContent =
        "Not connected. Sync Prototypes, Universal Blueprints & Quick BPs directly to a private GitHub repository using a Fine-Grained Token (no public endpoints).";
    }
  }

  const urlInp = document.getElementById("bp-gd-url");
  const pinInp = document.getElementById("bp-gd-pin");
  const autoChk = document.getElementById("bp-gd-autosync");
  const statusEl = document.getElementById("bp-gd-status");
  const shareBtn = document.getElementById("bp-gd-sharelink-btn");
  const discBtn = document.getElementById("bp-gd-disconnect-btn");
  if (urlInp) urlInp.value = gdrive.url || "";
  if (pinInp) pinInp.value = gdrive.pin || "";
  if (autoChk) autoChk.checked = Boolean(gdrive.autoSyncQbp);
  if (shareBtn) shareBtn.classList.toggle("hidden", !gdrive.isConfigured());
  if (discBtn) discBtn.classList.toggle("hidden", !gdrive.isConfigured());
  if (statusEl) {
    statusEl.classList.remove("ok", "err");
    if (statusMsg && (modalCloudTab === "gdrive" || cloudProvider === "gdrive")) {
      statusEl.textContent = statusMsg;
      statusEl.classList.add(isErr ? "err" : "ok");
    } else if (gdriveConnected && cloudProvider === "gdrive") {
      statusEl.textContent = `Connected to Drive folder. ${gdriveSyncStatus || "Ready."}`;
      statusEl.classList.add("ok");
    } else if (gdrive.isConfigured()) {
      statusEl.textContent = "Saved bridge URL. Click Connect & Sync to verify.";
    } else {
      statusEl.textContent =
        "Not connected. Paste your Google Apps Script Web App URL below to access Prototypes, Universal Blueprints & Quick BPs anywhere.";
    }
  }
  updateGDriveScriptPreview();
}

function openGDriveModal() {
  const modal = document.getElementById("bp-gdrive-modal");
  if (!modal) return;
  setModalCloudTab(cloudProvider);
  syncGDriveModalState();
  modal.classList.remove("hidden");
  requestAnimationFrame(() => {
    const focusId = modalCloudTab === "github" ? "bp-gh-repo" : "bp-gd-url";
    document.getElementById(focusId)?.focus();
  });
}

function closeGDriveModal() {
  document.getElementById("bp-gdrive-modal")?.classList.add("hidden");
}

async function refreshGDriveTree({ silent = false } = {}) {
  const client = getActiveCloud();
  if (!client.isConfigured()) return null;
  const tree = await client.fetchTree();
  gdriveTree = tree;
  const secRoot = getActiveGDriveRoot();
  if (!secRoot) {
    gdriveCurFolderId = null;
  } else if (!gdriveCurFolderId || !findFolderInTree(secRoot, gdriveCurFolderId)) {
    gdriveCurFolderId = secRoot.id;
  }
  if (!silent && activeInspectorTab === "bom") renderRightPane();
  return tree;
}

async function syncQuickBpsWithDrive({ manual = false } = {}) {
  const client = getActiveCloud();
  if (!gdriveConnected && !client.isConfigured()) return false;
  try {
    const res = await client.loadQuickBps();
    const merged = quickBpLib.mergeFromRemote(res?.data || null);
    if (merged.changed) {
      updateQuickBpCountBadge();
      if (leftPaneMode === "quickbps") renderQuickBpPane();
    }
    if (merged.needsPush || !res?.data) {
      await client.saveQuickBps(quickBpLib.exportSyncPayload());
    }
    const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    gdriveSyncStatus = `Synced at ${stamp} (${quickBpLib.items.length} Quick BPs)`;
    if (activeInspectorTab === "bom") renderRightPane();
    if (manual) {
      const notes = [];
      if (merged.addedItems) notes.push(`+${merged.addedItems} pulled`);
      if (merged.needsPush) notes.push("pushed local");
      showToast(`Quick BPs synced${notes.length ? ` (${notes.join(", ")})` : ""}`);
    }
    return true;
  } catch (err) {
    gdriveSyncStatus = `Sync error: ${err.message}`;
    if (manual) showToast(`Quick BP sync failed: ${err.message}`);
    return false;
  }
}

function scheduleQuickBpCloudPush() {
  const client = getActiveCloud();
  if (!gdriveConnected || !client.autoSyncQbp) return;
  clearTimeout(qbpSyncTimer);
  qbpSyncTimer = setTimeout(async () => {
    try {
      await client.saveQuickBps(quickBpLib.exportSyncPayload());
      const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      gdriveSyncStatus = `Auto-synced at ${stamp}`;
      if (activeInspectorTab === "bom") renderRightPane();
    } catch (err) {
      gdriveSyncStatus = `Sync error: ${err.message}`;
    }
  }, 1500);
}

async function connectAndRefreshGDrive({ silent = false } = {}) {
  const client = getActiveCloud();
  const label = getCloudLabel();
  if (!client.isConfigured() || gdriveBusy) return false;
  gdriveBusy = true;
  if (!silent) syncGDriveModalState(`Connecting to ${label}...`);
  try {
    await client.ping();
    gdriveConnected = true;
    await refreshGDriveTree({ silent: true });
    if (client.autoSyncQbp) {
      await syncQuickBpsWithDrive({ manual: false });
    }
    syncToolbarButtons();
    syncGDriveModalState(`Connected to ${label}! Prototypes & Universal Blueprints loaded.`, false);
    if (leftPaneMode === "quickbps") renderQuickBpPane();
    renderRightPane();
    if (!silent) showToast(`Connected to ${label}!`);
    return true;
  } catch (err) {
    gdriveConnected = false;
    syncToolbarButtons();
    syncGDriveModalState(`Connection failed: ${err.message}`, true);
    renderRightPane();
    if (!silent) showToast(`${label} error: ${err.message}`);
    return false;
  } finally {
    gdriveBusy = false;
  }
}

async function loadFromGDriveFile(fileObj) {
  if (!fileObj?.sbpId) return;
  const client = getActiveCloud();
  const label = getCloudLabel();
  try {
    showToast(`Loading ${fileObj.name} from ${label}...`);
    const loaded = await client.loadBlueprint(fileObj.sbpId, fileObj.cfgId);
    const decoded = await decodeSbp(loaded.sbpBytes.buffer);
    const cfg = loaded.cfgBytes ? decodeSbpcfg(loaded.cfgBytes.buffer) : null;
    const bpName = fileObj.baseName || loaded.name || fileObj.name.replace(/\.sbp$/i, "");
    bpState.loadDecodedBlueprint(bpName, decoded, cfg, catalogByClass);
    document.getElementById("bp-name-input").value = bpState.name;
    syncDesignerSelectFromDims();
    viewport.frameActors(bpState.actors);
    showToast(`Loaded "${bpName}" from ${label} (${decoded.actors.length} actors)`);
  } catch (err) {
    showToast(`${label} load failed: ${err.message}`);
  }
}

async function saveToGDriveFolder(targetFolderId = null) {
  const secRoot = getActiveGDriveRoot();
  const folderId = targetFolderId || gdriveCurFolderId || secRoot?.id;
  if (!gdriveConnected || !folderId) {
    openGDriveModal();
    return false;
  }
  const client = getActiveCloud();
  const label = getCloudLabel();
  const safeName = (bpState.name || "New Blueprint").replace(/[\\/:*?"<>|]/g, "_").trim() || "New Blueprint";
  try {
    showToast(`Saving "${safeName}" to ${label}...`);
    const sbpBytes = await encodeSbp(bpState, catalog);
    const cfgBytes = encodeSbpcfg({ description: bpState.description, iconID: bpState.iconID, color: bpState.iconColor });
    await client.saveBlueprint(folderId, safeName, sbpBytes, cfgBytes);
    bpState.markSaved();
    syncToolbarButtons();
    await refreshGDriveTree();
    showToast(`Saved "${safeName}" to ${label}!`);
    return true;
  } catch (err) {
    showToast(`${label} save failed: ${err.message}`);
    return false;
  }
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

  const protoCount = countFilesInTreeNode(gdriveTree?.prototypes);
  const univCount = countFilesInTreeNode(gdriveTree?.universal);
  const secRoot = getActiveGDriveRoot();
  const curFolder = (secRoot && findFolderInTree(secRoot, gdriveCurFolderId)) || secRoot;
  const crumbs = secRoot && curFolder ? getFolderBreadcrumb(secRoot, curFolder.id) : [];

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
      <div class="bp-sec-title">Export Downloads</div>
      <div style="font-size:11.5px; color:var(--muted);">Download files individually (ideal for mobile Safari/Chrome):</div>
      <div class="bp-grid-2">
        <button type="button" id="bom-dl-sbp" class="bp-tool-btn bp-export-btn">💾 .sbp</button>
        <button type="button" id="bom-dl-cfg" class="bp-tool-btn">💾 .sbpcfg</button>
      </div>
    </div>

    <div class="bp-sec-card">
      <div class="bp-sec-title">${
        gdriveConnected
          ? cloudProvider === "github"
            ? `🐙 GitHub Cloud · ${esc(githubCloud.repo)}`
            : "☁️ Google Drive Cloud"
          : "☁️ Cloud Sync"
      }</div>
      ${gdriveConnected && curFolder ? `
        <div class="bp-gd-tabs">
          <button type="button" class="bp-gd-tab ${gdriveSection === "prototypes" ? "active" : ""}" data-gd-sec="prototypes">🧪 Prototypes (${protoCount})</button>
          <button type="button" class="bp-gd-tab ${gdriveSection === "universal" ? "active" : ""}" data-gd-sec="universal">🌐 Universal (${univCount})</button>
        </div>
        <div style="display:flex; align-items:center; justify-content:space-between; gap:4px;">
          <div class="bp-gd-crumb">
            ${crumbs.map((c, i) => `
              ${i > 0 ? `<span>/</span>` : ""}
              <button type="button" class="bp-gd-crumb-btn ${i === crumbs.length - 1 ? "current" : ""}" data-gd-nav="${esc(c.id)}">${esc(c.name)}</button>
            `).join("")}
          </div>
          <div style="display:flex; gap:3px; flex:0 0 auto;">
            <button type="button" id="gd-mkdir-btn" class="bp-mini-btn" title="New subfolder here">+Folder</button>
            <button type="button" id="gd-refresh-btn" class="bp-mini-btn" title="Refresh ${esc(getCloudLabel())} files">↻</button>
            <button type="button" id="gd-cfg-btn" class="bp-mini-btn" title="Cloud Sync Settings">⚙️</button>
          </div>
        </div>
        <button type="button" id="gd-save-btn" class="bp-tool-btn bp-export-btn">☁️ Save Current to ${esc(curFolder.name)}</button>
        <div class="bp-file-list">
          ${(curFolder.folders || []).map((f) => `
            <div class="bp-gd-folder-row">
              <button type="button" class="bp-gd-folder-open" data-gd-openfld="${esc(f.id)}">📁 ${esc(f.name)} (${countFilesInTreeNode(f)})</button>
              <button type="button" class="bp-qbp-icon-btn" data-gd-delfld="${esc(f.id)}" data-gd-fldname="${esc(f.name)}" title="${cloudProvider === "github" ? "Delete folder from repo" : "Move folder to Trash"}" style="color:#fca5a5;">🗑️</button>
            </div>
          `).join("")}
          ${(curFolder.files || []).map((f, idx) => `
            <div class="bp-file-row">
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;" title="${esc(f.name)}">${esc(f.baseName || f.name)}</span>
              <div style="display:flex; gap:3px; flex:0 0 auto;">
                <button type="button" class="bp-mini-btn gd-load-btn" data-idx="${idx}">Load</button>
                <button type="button" class="bp-qbp-icon-btn gd-del-btn" data-idx="${idx}" title="${cloudProvider === "github" ? "Delete from repo" : "Move to Trash"}" style="color:#fca5a5;">🗑️</button>
              </div>
            </div>
          `).join("")}
          ${(curFolder.folders?.length || 0) === 0 && (curFolder.files?.length || 0) === 0
            ? `<div style="font-size:11px; color:var(--muted); padding:6px;">Folder is empty. Save your current blueprint here or create a subfolder.</div>`
            : ""}
        </div>
        <div class="bp-gd-sync-foot">
          <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">⭐ ${esc(gdriveSyncStatus || `${quickBpLib.items.length} Quick BPs`)}</span>
          <button type="button" id="gd-sync-qbp-btn" class="bp-mini-btn">⇅ Sync QBP</button>
        </div>
      ` : `
        <div style="font-size:11.5px; color:var(--muted); line-height:1.45;">
          Sync <strong>Prototypes</strong>, <strong>Universal Blueprints</strong> &amp; <strong>⭐ Quick BPs</strong> across desktop and mobile via your private GitHub repo or Google Drive.
        </div>
        <div style="display:flex; gap:5px;">
          <button type="button" id="gd-open-btn" class="bp-tool-btn" style="flex:1;">🐙 Connect GitHub / Cloud Sync</button>
          ${getActiveCloud().isConfigured() ? `<button type="button" id="gd-retry-btn" class="bp-mini-btn" title="Reconnect to ${esc(getCloudLabel())}">↻ Retry</button>` : ""}
        </div>
      `}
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
          ${window.showDirectoryPicker
            ? "Link <code>%LOCALAPPDATA%\\FactoryGame\\Saved\\SaveGames\\blueprints\\&lt;Session&gt;</code> for 1-click Load &amp; Save directly into your game."
            : "Direct folder linking is available on desktop Chrome/Edge. Use Download buttons above on mobile."}
        </div>
        ${window.showDirectoryPicker ? `<button type="button" id="fs-link-inline" class="bp-tool-btn">📁 Link Blueprints Folder</button>` : ""}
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
  document.getElementById("bom-dl-sbp")?.addEventListener("click", () => exportSingleBlueprintFile("sbp"));
  document.getElementById("bom-dl-cfg")?.addEventListener("click", () => exportSingleBlueprintFile("sbpcfg"));
  document.getElementById("fs-link-inline")?.addEventListener("click", linkBlueprintsFolder);
  document.getElementById("fs-refresh-btn")?.addEventListener("click", refreshLinkedFiles);
  document.getElementById("fs-save-btn")?.addEventListener("click", saveDirectlyToFolder);
  body.querySelectorAll(".fs-load-btn").forEach((btn) => {
    btn.addEventListener("click", () => loadFromLinkedFile(parseInt(btn.dataset.idx, 10)));
  });

  document.getElementById("gd-open-btn")?.addEventListener("click", openGDriveModal);
  document.getElementById("gd-retry-btn")?.addEventListener("click", () => connectAndRefreshGDrive({ silent: false }));
  document.getElementById("gd-cfg-btn")?.addEventListener("click", openGDriveModal);
  document.getElementById("gd-refresh-btn")?.addEventListener("click", async () => {
    try {
      await refreshGDriveTree();
      showToast(`Refreshed ${getCloudLabel()} files`);
    } catch (err) {
      showToast(`Refresh failed: ${err.message}`);
    }
  });
  document.getElementById("gd-save-btn")?.addEventListener("click", () => saveToGDriveFolder(curFolder?.id || null));
  document.getElementById("gd-mkdir-btn")?.addEventListener("click", async () => {
    const nm = prompt(`New subfolder inside "${curFolder?.name || "folder"}":`);
    if (!nm || !nm.trim() || !curFolder) return;
    try {
      await getActiveCloud().createFolder(curFolder.id, nm.trim());
      await refreshGDriveTree();
      showToast(`Created folder "${nm.trim()}"`);
    } catch (err) {
      showToast(`Create folder failed: ${err.message}`);
    }
  });
  document.getElementById("gd-sync-qbp-btn")?.addEventListener("click", () => syncQuickBpsWithDrive({ manual: true }));
  body.querySelectorAll("[data-gd-sec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      gdriveSection = btn.dataset.gdSec === "universal" ? "universal" : "prototypes";
      const nextRoot = getActiveGDriveRoot();
      gdriveCurFolderId = nextRoot?.id || null;
      renderBomAndFilesTab(body);
    });
  });
  body.querySelectorAll("[data-gd-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      gdriveCurFolderId = btn.dataset.gdNav;
      renderBomAndFilesTab(body);
    });
  });
  body.querySelectorAll("[data-gd-openfld]").forEach((btn) => {
    btn.addEventListener("click", () => {
      gdriveCurFolderId = btn.dataset.gdOpenfld;
      renderBomAndFilesTab(body);
    });
  });
  body.querySelectorAll("[data-gd-delfld]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fn = btn.dataset.gdFldname || "folder";
      const msg =
        cloudProvider === "github"
          ? `Delete folder "${fn}" and all files inside it from GitHub repo?`
          : `Move Drive folder "${fn}" to Trash?`;
      if (!confirm(msg)) return;
      try {
        await getActiveCloud().deleteFolder(btn.dataset.gdDelfld);
        await refreshGDriveTree();
        showToast(cloudProvider === "github" ? `Deleted folder "${fn}"` : `Trashed folder "${fn}"`);
      } catch (err) {
        showToast(`Delete folder failed: ${err.message}`);
      }
    });
  });
  body.querySelectorAll(".gd-load-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = curFolder?.files?.[parseInt(btn.dataset.idx, 10)];
      if (f) loadFromGDriveFile(f);
    });
  });
  body.querySelectorAll(".gd-del-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const f = curFolder?.files?.[parseInt(btn.dataset.idx, 10)];
      if (!f) return;
      const msg =
        cloudProvider === "github"
          ? `Delete "${f.name}" from GitHub repo? (Recoverable in git history)`
          : `Move "${f.name}" to Google Drive Trash?`;
      if (!confirm(msg)) return;
      try {
        await getActiveCloud().deleteBlueprint(f.sbpId, f.cfgId);
        await refreshGDriveTree();
        showToast(cloudProvider === "github" ? `Deleted "${f.name}" from repo` : `Moved "${f.name}" to Trash`);
      } catch (err) {
        showToast(`Delete failed: ${err.message}`);
      }
    });
  });
}

function setToolMode(m) {
  toolMode = m;
  if (m !== "build") {
    activeQuickBp = null;
    quickBpAnchor = null;
  }
  zoopStart = null;
  zoopLastResult = null;
  beamStart = null;
  beamAxisLock = "auto";
  splineStart = null;
  liftStart = null;
  hLocked = false;
  touchMarqueeMode = false;
  mobileSelectNudgeOpen = false;
  viewport.setGhosts([]);
  viewport.setSplinePreview(null);
  viewport.setAlignGuides([]);
  syncToolbarButtons();
  updateStatusHud();
  renderMobileContextBar();
}

function syncMobileTopAndDock() {
  const mUndo = document.getElementById("bp-m-undo");
  const mRedo = document.getElementById("bp-m-redo");
  if (mUndo) mUndo.disabled = bpState.undoStack.length === 0;
  if (mRedo) mRedo.disabled = bpState.redoStack.length === 0;

  const chip = document.getElementById("bp-m-active-chip");
  if (chip) {
    if (toolMode === "select") {
      chip.textContent = `🖱️ Select (${bpState.selectedIds.size})`;
    } else if (toolMode === "paint") {
      chip.textContent = "🎨 Paint Mode";
    } else if (activeQuickBp) {
      const shortName = activeQuickBp.name.length > 20
        ? `${activeQuickBp.name.slice(0, 19)}…`
        : activeQuickBp.name;
      chip.textContent = `⭐ ${shortName} · ${activeYawDeg}°`;
    } else if (activeBuildable) {
      const shortName = activeBuildable.displayName.length > 22
        ? `${activeBuildable.displayName.slice(0, 21)}…`
        : activeBuildable.displayName;
      chip.textContent = `${toolMode === "spline" ? "〰️" : "🔨"} ${shortName} · ${activeYawDeg}°`;
    } else {
      chip.textContent = "🧱 Choose Piece";
    }
  }

  document.getElementById("bp-dock-build")?.classList.toggle("active", !activeMobileDrawer && (toolMode === "build" || toolMode === "spline"));
  document.getElementById("bp-dock-select")?.classList.toggle("active", !activeMobileDrawer && toolMode === "select");
  document.getElementById("bp-dock-paint")?.classList.toggle("active", !activeMobileDrawer && toolMode === "paint");
  document.getElementById("bp-dock-pieces")?.classList.toggle("active", activeMobileDrawer === "left");
  document.getElementById("bp-dock-inspect")?.classList.toggle("active", activeMobileDrawer === "right");
  document.getElementById("bp-m-tools-btn")?.classList.toggle("active", activeMobileDrawer === "tools");

  const badge = document.getElementById("bp-dock-sel-badge");
  if (badge) {
    const cnt = bpState.selectedIds.size;
    badge.textContent = cnt > 99 ? "99+" : String(cnt);
    badge.classList.toggle("hidden", cnt === 0);
  }
}

function renderMobileContextBar() {
  const bar = document.getElementById("bp-mobile-context-bar");
  if (!bar) return;

  const rows = [];
  if (toolMode === "build") {
    const r1 = [
      `<button type="button" class="bp-mini-btn" data-mact="rot">↻ +${rotStepDeg}°</button>`,
      `<button type="button" class="bp-mini-btn ${hLocked ? "active" : ""}" data-mact="aim">🔒 Aim</button>`,
      `<button type="button" class="bp-mini-btn ${snapEnabled ? "active" : ""}" data-mact="snap">🧲 ${snapEnabled ? "Snap" : "Free"}</button>`,
      `<button type="button" class="bp-mini-btn ${zoopEnabled ? "active" : ""}" data-mact="zoop">📐 Zoop</button>`,
    ];
    if (beamStart) {
      r1.push(`<button type="button" class="bp-mini-btn active" data-mact="beamaxis">Axis: ${beamAxisLock.toUpperCase()}</button>`);
      r1.push(`<button type="button" class="bp-mini-btn" data-mact="cancel" style="color:#fca5a5;">✕ Cancel</button>`);
    } else if (zoopStart || liftStart) {
      r1.push(`<button type="button" class="bp-mini-btn" data-mact="cancel" style="color:#fca5a5;">✕ Cancel</button>`);
    }
    rows.push(`<div class="bp-mctx-row">${r1.join("")}</div>`);

    if (hLocked) {
      if (activeQuickBp ? quickBpAnchor : ghostPlacement) {
        const activeStep = smallNudgeLocked ? smallNudgeStepCm : nudgeStepCm;
        const stepLabel = activeStep >= 100 ? `${activeStep / 100}m` : `${activeStep}cm`;
        rows.push(`
          <div class="bp-mctx-row">
            <span style="font-size:10.5px; color:#facc15; font-weight:700; white-space:nowrap;">${stepLabel}:</span>
            <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="${-activeStep}" data-dy="0" data-dz="0">◀ X-</button>
            <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="${activeStep}" data-dy="0" data-dz="0">▶ X+</button>
            <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="${activeStep}" data-dz="0">▲ Y+</button>
            <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="${-activeStep}" data-dz="0">▼ Y-</button>
            <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="0" data-dz="${activeStep}">⬆ Z+</button>
            <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="0" data-dz="${-activeStep}">⬇ Z-</button>
            <button type="button" class="bp-mini-btn bp-export-btn" data-mact="place">✓ Place</button>
            <button type="button" class="bp-mini-btn" data-mact="cancel" style="color:#fca5a5;">✕</button>
          </div>
        `);
      } else {
        rows.push(`<div class="bp-mctx-row"><span style="font-size:11px; color:#facc15;">Tap canvas to aim ghost, then Nudge &amp; Place</span></div>`);
      }
    }
  } else if (toolMode === "select") {
    const hasSel = bpState.selectedIds.size > 0;
    const r1 = [
      `<button type="button" class="bp-mini-btn ${touchMarqueeMode ? "active" : ""}" data-mact="marquee">⬚ Box</button>`,
      `<button type="button" class="bp-mini-btn ${touchMultiSelect ? "active" : ""}" data-mact="multi">+ Multi</button>`,
    ];
    if (hasSel) {
      r1.push(`<button type="button" class="bp-mini-btn bp-accent-btn" data-mact="qbp">⭐ Quick BP</button>`);
      r1.push(`<button type="button" class="bp-mini-btn" data-mact="rot">↻ +${rotStepDeg}°</button>`);
      r1.push(`<button type="button" class="bp-mini-btn ${mobileSelectNudgeOpen ? "active" : ""}" data-mact="selnudge">↕ Nudge</button>`);
      r1.push(`<button type="button" class="bp-mini-btn" data-mact="dup">📋 Dup</button>`);
      r1.push(`<button type="button" class="bp-mini-btn" data-mact="del" style="color:#fca5a5;">🗑️ Del</button>`);
    }
    rows.push(`<div class="bp-mctx-row">${r1.join("")}</div>`);

    if (mobileSelectNudgeOpen && hasSel) {
      const activeStep = smallNudgeLocked ? smallNudgeStepCm : nudgeStepCm;
      rows.push(`
        <div class="bp-mctx-row">
          <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="${-activeStep}" data-dy="0" data-dz="0">◀ X-</button>
          <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="${activeStep}" data-dy="0" data-dz="0">▶ X+</button>
          <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="${activeStep}" data-dz="0">▲ Y+</button>
          <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="${-activeStep}" data-dz="0">▼ Y-</button>
          <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="0" data-dz="${activeStep}">⬆ Z+</button>
          <button type="button" class="bp-mini-btn" data-mact="nudge" data-dx="0" data-dy="0" data-dz="${-activeStep}">⬇ Z-</button>
          <button type="button" class="bp-mini-btn" data-mact="mirx">↔ MirX</button>
          <button type="button" class="bp-mini-btn" data-mact="miry">↕ MirY</button>
        </div>
      `);
    }
  } else if (toolMode === "paint") {
    const sw = catalog?.swatches?.find((s) => s.id === activePaint.swatchId);
    const prim = activePaint.primaryColor || sw?.primary || "#FA9549";
    const sec = activePaint.secondaryColor || sw?.secondary || "#5F668C";
    const selCount = bpState.selectedIds.size;
    rows.push(`
      <div class="bp-mctx-row">
        <span style="width:18px; height:18px; border-radius:4px; border:1px solid #fff; flex:0 0 auto; background:linear-gradient(135deg, ${esc(prim)} 55%, ${esc(sec)} 55%);"></span>
        <button type="button" class="bp-mini-btn bp-accent-btn" data-mact="pickswatch">🎨 Pick Swatch</button>
        ${selCount > 0 ? `<button type="button" class="bp-mini-btn bp-export-btn" data-mact="paintsel">Paint Selected (${selCount})</button>` : `<span style="font-size:11px; color:var(--muted); white-space:nowrap;">Tap pieces to paint</span>`}
      </div>
    `);
  } else if (toolMode === "spline") {
    const r1 = [
      `<button type="button" class="bp-mini-btn" data-mact="splinemode">Route: ${esc(splineMode)}</button>`,
      `<button type="button" class="bp-mini-btn" data-mact="openpieces">🧱 Splines</button>`,
    ];
    if (splineStart) {
      r1.push(`<button type="button" class="bp-mini-btn" data-mact="cancel" style="color:#fca5a5;">✕ Cancel</button>`);
    }
    rows.push(`<div class="bp-mctx-row">${r1.join("")}</div>`);
  }

  bar.innerHTML = rows.join("");
  bar.dataset.rows = String(rows.length);

  bar.querySelectorAll("[data-mact]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.mact;
      if (act === "rot") {
        rotateActiveOrSelected(rotStepDeg);
      } else if (act === "aim") {
        hLocked = !hLocked;
        syncToolbarButtons();
        updateStatusHud();
        renderMobileContextBar();
        if (hLocked && !ghostPlacement) {
          showToast("Tap canvas to aim ghost, then fine-nudge & Place");
        }
      } else if (act === "snap") {
        snapEnabled = !snapEnabled;
        syncToolbarButtons();
        renderMobileContextBar();
      } else if (act === "zoop") {
        zoopEnabled = !zoopEnabled;
        zoopStart = null;
        zoopLastResult = null;
        viewport.setAlignGuides([]);
        syncToolbarButtons();
        updateStatusHud();
        renderMobileContextBar();
      } else if (act === "beamaxis") {
        cycleBeamAxisLock();
      } else if (act === "cancel") {
        cancelActiveBuildOp();
      } else if (act === "nudge") {
        nudgeActiveOrSelected(
          parseInt(btn.dataset.dx, 10) || 0,
          parseInt(btn.dataset.dy, 10) || 0,
          parseInt(btn.dataset.dz, 10) || 0,
        );
      } else if (act === "place") {
        commitLockedGhost();
      } else if (act === "marquee") {
        touchMarqueeMode = !touchMarqueeMode;
        renderMobileContextBar();
        if (touchMarqueeMode) showToast("1-finger drag now draws Box Selection");
      } else if (act === "multi") {
        touchMultiSelect = !touchMultiSelect;
        renderMobileContextBar();
      } else if (act === "selnudge") {
        mobileSelectNudgeOpen = !mobileSelectNudgeOpen;
        renderMobileContextBar();
      } else if (act === "qbp") {
        openQuickBpSaveModal();
      } else if (act === "dup") {
        bpState.copySelected();
        bpState.pasteClipboard();
      } else if (act === "del") {
        bpState.deleteSelected();
      } else if (act === "mirx") {
        bpState.mirrorSelected("x");
      } else if (act === "miry") {
        bpState.mirrorSelected("y");
      } else if (act === "pickswatch") {
        activeInspectorTab = "paint";
        renderRightPane();
        setMobileDrawer("right");
      } else if (act === "paintsel") {
        const n = bpState.paintSelected({ ...activePaint, explicitPaint: true });
        showToast(n ? `Painted ${n} selected piece(s)` : "Nothing selected");
      } else if (act === "splinemode") {
        const order = ["default", "straight", "curved"];
        splineMode = order[(order.indexOf(splineMode) + 1) % order.length];
        const selEl = document.getElementById("bp-spline-mode");
        if (selEl) selEl.value = splineMode;
        renderMobileContextBar();
      } else if (act === "openpieces") {
        setMobileDrawer("left");
      }
    });
  });

  const vpStatus = document.getElementById("bp-vp-status");
  if (vpStatus) vpStatus.dataset.ctxRows = String(rows.length);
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

  const fineBtn = document.getElementById("bp-fine-toggle");
  if (fineBtn) {
    fineBtn.classList.toggle("active", smallNudgeLocked);
    fineBtn.textContent = smallNudgeLocked ? `⚡ Fine (${smallNudgeStepCm}cm)` : "⚡ Fine";
  }

  const hudBtn = document.getElementById("bp-hud-toggle");
  if (hudBtn) {
    hudBtn.classList.toggle("active", hudHidden);
    hudBtn.textContent = hudHidden ? "👁️ Show HUD" : "👁️ Hide HUD";
  }

  const gdBtn = document.getElementById("bp-gdrive-btn");
  if (gdBtn) {
    gdBtn.classList.toggle("active", gdriveConnected);
    gdBtn.textContent = gdriveConnected
      ? cloudProvider === "github"
        ? "🐙 GitHub ✓"
        : "☁️ Drive ✓"
      : "☁️ Cloud Sync";
  }

  const exportBtn = document.getElementById("bp-export-btn");
  const unsaved = bpState.hasUnsavedChanges();
  if (exportBtn) {
    exportBtn.classList.toggle("has-unsaved", unsaved);
    exportBtn.title = unsaved ? "Unsaved changes — Export .sbp + .sbpcfg" : "Export .sbp + .sbpcfg";
  }
  document.getElementById("bp-menu-file-btn")?.classList.toggle("has-unsaved", unsaved);

  document.getElementById("bp-undo-btn").disabled = bpState.undoStack.length === 0;
  document.getElementById("bp-redo-btn").disabled = bpState.redoStack.length === 0;

  syncMobileTopAndDock();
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
    altDupDrag
      ? `<span style="color:#facc15;">DUPLICATE: <strong>${esc(altDupDrag.buildable.displayName)}</strong> (Release to place · Scroll / R to rotate · Esc to cancel)</span>`
      : "",
    activeQuickBp
      ? `<span style="color:#facc15;">Quick BP: <strong>${esc(activeQuickBp.name)}</strong> (${activeQuickBp.actorCount} pcs · Esc to clear)</span>`
      : "",
    beamStart && ghostPlacement?.beamLength
      ? `<span style="color:#38bdf8;">BEAM [${modeLabel}]: <strong>${(ghostPlacement.beamLength / 100).toFixed(1)}m</strong> (Shift = Vert · Ctrl = Horiz · C = Cycle · Esc = Cancel)</span>`
      : "",
    zoopStart && zoopLastResult
      ? `<span style="color:#34d399;">ZOOP: <strong>${zoopLastResult.count}x</strong> along <strong>${zoopLastResult.axis.toUpperCase()}</strong> (Shift = Vertical · Esc = Cancel)</span>`
      : "",
    hLocked ? `<span style="color:#facc15;">LOCKED (Nudge: ${smallNudgeLocked ? smallNudgeStepCm : nudgeStepCm}cm · Shift/Alt+PgUp/Dn: ${smallNudgeStepCm}cm · Enter: Place)</span>` : "",
  ].filter(Boolean);
  hud.innerHTML = parts.join(" · ");
  document.getElementById("bp-yaw-reset")?.addEventListener("click", () => {
    activeYawDeg = 0;
    if (activeQuickBp && quickBpAnchor) {
      updateQuickBpGhosts();
    } else if (ghostPlacement && !beamStart) {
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
    viewport.frameActors(bpState.actors);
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
    bpState.markSaved();
    syncToolbarButtons();
    showToast(`Saved ${safeName}.sbp + .sbpcfg directly to ${linkedDirHandle.name}!`);
    return true;
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
    return false;
  }
}

function triggerBlobDownload(bytes, filename) {
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

async function exportSingleBlueprintFile(kind = "sbp") {
  const safeName = (bpState.name || "New Blueprint").replace(/[\\/:*?"<>|]/g, "_").trim() || "New Blueprint";
  if (kind === "sbpcfg") {
    const cfgBytes = encodeSbpcfg({ description: bpState.description, iconID: bpState.iconID, color: bpState.iconColor });
    triggerBlobDownload(cfgBytes, `${safeName}.sbpcfg`);
    showToast(`Downloaded ${safeName}.sbpcfg`);
  } else {
    const sbpBytes = await encodeSbp(bpState, catalog);
    triggerBlobDownload(sbpBytes, `${safeName}.sbp`);
    bpState.markSaved();
    syncToolbarButtons();
    showToast(`Downloaded ${safeName}.sbp (${bpState.actors.length} actors)`);
  }
}

async function exportBlueprintDownload() {
  const safeName = (bpState.name || "New Blueprint").replace(/[\\/:*?"<>|]/g, "_").trim() || "New Blueprint";
  try {
    const sbpBytes = await encodeSbp(bpState, catalog);
    const cfgBytes = encodeSbpcfg({ description: bpState.description, iconID: bpState.iconID, color: bpState.iconColor });

    triggerBlobDownload(sbpBytes, `${safeName}.sbp`);
    setTimeout(() => triggerBlobDownload(cfgBytes, `${safeName}.sbpcfg`), 450);
    bpState.markSaved();
    syncToolbarButtons();
    showToast(`Exported ${safeName}.sbp + .sbpcfg (${bpState.actors.length} actors)`);
    return true;
  } catch (err) {
    showToast(`Export failed: ${err.message}`);
    return false;
  }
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
    const el = document.getElementById(id);
    if (!el) continue;
    const applyDim = (save = false) => {
      bpState.dims[idx] = Math.max(1, Math.min(32, parseInt(el.value, 10) || 6));
      viewport.setScene({ dims: bpState.dims });
      if (save) {
        bpState.saveDraft();
        syncToolbarButtons();
      }
    };
    el.addEventListener("change", () => applyDim(true));
    attachNumberScrubber(el, {
      baseStep: 1,
      coarseStep: 2,
      fineStep: 1,
      pxPerStep: 12,
      min: 1,
      max: 32,
      decimals: 0,
      onChange: () => applyDim(false),
      onEnd: () => applyDim(true),
    });
  }

  document.getElementById("bp-undo-btn").addEventListener("click", () => { bpState.undo(); syncToolbarButtons(); });
  document.getElementById("bp-redo-btn").addEventListener("click", () => { bpState.redo(); syncToolbarButtons(); });
  document.getElementById("bp-mode-build").addEventListener("click", () => setToolMode("build"));
  document.getElementById("bp-mode-select").addEventListener("click", () => setToolMode("select"));
  document.getElementById("bp-mode-paint").addEventListener("click", () => setToolMode("paint"));
  document.getElementById("bp-mode-spline").addEventListener("click", () => setToolMode("spline"));

  document.getElementById("bp-snap-toggle").addEventListener("click", () => { snapEnabled = !snapEnabled; syncToolbarButtons(); renderMobileContextBar(); });
  document.getElementById("bp-zoop-toggle").addEventListener("click", () => { zoopEnabled = !zoopEnabled; zoopStart = null; zoopLastResult = null; viewport.setAlignGuides([]); syncToolbarButtons(); updateStatusHud(); renderMobileContextBar(); });
  document.getElementById("bp-hlock-toggle").addEventListener("click", () => { hLocked = !hLocked; syncToolbarButtons(); updateStatusHud(); renderMobileContextBar(); });
  document.getElementById("bp-nudge-step").addEventListener("change", (e) => {
    const v = parseInt(e.target.value, 10);
    if (VALID_NUDGE_STEPS.includes(v)) {
      nudgeStepCm = v;
      saveBuilderPrefs();
      syncToolbarButtons();
      renderMobileContextBar();
      updateStatusHud();
    }
  });
  document.getElementById("bp-small-nudge-step")?.addEventListener("change", (e) => {
    const v = parseInt(e.target.value, 10);
    if (VALID_NUDGE_STEPS.includes(v)) {
      smallNudgeStepCm = v;
      saveBuilderPrefs();
      syncToolbarButtons();
      updateStatusHud();
      renderMobileContextBar();
    }
  });
  document.getElementById("bp-fine-toggle")?.addEventListener("click", () => {
    smallNudgeLocked = !smallNudgeLocked;
    saveBuilderPrefs();
    syncToolbarButtons();
    updateStatusHud();
    renderMobileContextBar();
  });
  document.getElementById("bp-left-tab-pieces")?.addEventListener("click", () => setLeftPaneMode("pieces"));
  document.getElementById("bp-left-tab-quickbps")?.addEventListener("click", () => setLeftPaneMode("quickbps"));
  document.getElementById("bp-left-collapse-btn")?.addEventListener("click", () => setLeftPaneCollapsed(true));
  document.getElementById("bp-left-expand-tab")?.addEventListener("click", () => setLeftPaneCollapsed(false));

  const biomeSel = document.getElementById("bp-biome-select");
  if (biomeSel) {
    biomeSel.innerHTML = BIOME_BACKGROUNDS.map((b) => `<option value="${esc(b.id)}">${esc(b.label)}</option>`).join("");
    biomeSel.value = biomeBg;
    biomeSel.addEventListener("change", (e) => {
      biomeBg = e.target.value;
      viewport.setBiomeBackground(biomeBg);
      saveBuilderPrefs();
      const label = BIOME_BACKGROUNDS.find((b) => b.id === biomeBg)?.label || biomeBg;
      showToast(`Background: ${label}`);
    });
  }

  document.querySelectorAll(".bp-dropdown").forEach((dd) => {
    const trig = dd.querySelector(".bp-menu-trigger");
    trig?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const willOpen = !dd.classList.contains("open");
      closeToolbarDropdowns();
      if (willOpen) {
        dd.classList.add("open");
        trig.setAttribute("aria-expanded", "true");
      }
    });
    dd.querySelector(".bp-dropdown-panel")?.addEventListener("click", (ev) => {
      if (ev.target.closest(".bp-dropdown-item")) closeToolbarDropdowns();
      ev.stopPropagation();
    });
  });
  window.addEventListener("click", () => closeToolbarDropdowns());
  document.getElementById("bp-rot-step").addEventListener("change", (e) => { rotStepDeg = parseInt(e.target.value, 10) || 90; renderMobileContextBar(); });
  document.getElementById("bp-spline-mode").addEventListener("change", (e) => { splineMode = e.target.value; renderMobileContextBar(); });

  document.getElementById("bp-cam-toggle").addEventListener("click", () => { viewport.setFlyMode(!viewport.flyMode); syncToolbarButtons(); });
  document.getElementById("bp-bounds-toggle").addEventListener("click", () => { enforceBounds = !enforceBounds; syncToolbarButtons(); });
  document.getElementById("bp-hud-toggle")?.addEventListener("click", () => setHudHidden(!hudHidden));
  document.getElementById("bp-hud-restore-pill")?.addEventListener("click", () => setHudHidden(false));

  document.getElementById("bp-search-input").addEventListener("input", (e) => { searchQuery = e.target.value.trim(); renderPalette(); });
  document.querySelectorAll(".bp-insp-tab").forEach((btn) => {
    btn.addEventListener("click", () => { activeInspectorTab = btn.dataset.tab; renderRightPane(); });
  });

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => viewport.setPresetView(btn.dataset.view));
  });
  document.getElementById("bp-fit-btn").addEventListener("click", () => {
    viewport.frameActors(bpState.actors);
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
  const zMobileBtn = document.getElementById("bp-zslice-toggle-btn");
  zMobileBtn?.addEventListener("click", () => {
    const box = document.querySelector(".bp-slice-box");
    const open = box?.classList.toggle("mobile-open");
    zMobileBtn.classList.toggle("active", Boolean(open));
  });
  zSlider.addEventListener("input", () => {
    const v = parseInt(zSlider.value, 10);
    viewport.setZSlice(v);
    const label = v >= 5900 ? "ALL" : `${(v / 100).toFixed(0)}m`;
    zVal.textContent = label;
    if (zMobileBtn) zMobileBtn.textContent = `Z: ${label}`;
  });

  document.getElementById("bp-new-btn")?.addEventListener("click", () => {
    if (isMobileLayout()) setMobileDrawer(null);
    requestNewBlueprint();
  });
  document.getElementById("bp-new-save-btn")?.addEventListener("click", async () => {
    const ok = linkedDirHandle
      ? await saveDirectlyToFolder()
      : gdriveConnected && gdriveCurFolderId
        ? await saveToGDriveFolder(gdriveCurFolderId)
        : await exportBlueprintDownload();
    if (ok) {
      closeNewBlueprintModal();
      startFreshBlueprint();
    }
  });
  document.getElementById("bp-new-discard-btn")?.addEventListener("click", () => {
    closeNewBlueprintModal();
    startFreshBlueprint();
  });
  document.getElementById("bp-new-cancel-btn")?.addEventListener("click", closeNewBlueprintModal);
  document.getElementById("bp-new-close")?.addEventListener("click", closeNewBlueprintModal);
  document.getElementById("bp-new-modal")?.addEventListener("click", (e) => {
    if (e.target?.id === "bp-new-modal") closeNewBlueprintModal();
  });

  const saveQuickBpFromModal = () => {
    const sel = bpState.actors.filter((a) => bpState.selectedIds.has(a.id));
    if (sel.length === 0) {
      closeQuickBpSaveModal();
      return;
    }
    const nm = document.getElementById("bp-qbp-name")?.value?.trim() || "Quick Blueprint";
    const fid = document.getElementById("bp-qbp-folder")?.value || null;
    const created = quickBpLib.createFromActors(sel, { name: nm, folderId: fid, catalogByClass });
    closeQuickBpSaveModal();
    if (created) {
      updateQuickBpCountBadge();
      if (leftPaneMode === "quickbps") renderQuickBpPane();
      showToast(`Saved Quick BP "${created.name}" (${created.actorCount} pcs)`);
    }
  };
  document.getElementById("bp-qbp-save-btn")?.addEventListener("click", saveQuickBpFromModal);
  document.getElementById("bp-qbp-name")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveQuickBpFromModal();
    }
  });
  document.getElementById("bp-qbp-newfolder-btn")?.addEventListener("click", () => {
    const parentId = document.getElementById("bp-qbp-folder")?.value || null;
    const nm = prompt(parentId ? "New Subfolder name:" : "New Folder name:");
    if (nm && nm.trim()) {
      const created = quickBpLib.createFolder(nm, parentId);
      populateQuickBpFolderSelect(created?.id || "");
      if (leftPaneMode === "quickbps") renderQuickBpPane();
    }
  });
  document.getElementById("bp-qbp-cancel-btn")?.addEventListener("click", closeQuickBpSaveModal);
  document.getElementById("bp-qbp-close")?.addEventListener("click", closeQuickBpSaveModal);
  document.getElementById("bp-quickbp-modal")?.addEventListener("click", (e) => {
    if (e.target?.id === "bp-quickbp-modal") closeQuickBpSaveModal();
  });

  const qsInput = document.getElementById("bp-qs-input");
  qsInput?.addEventListener("input", () => {
    quickSearchActiveIdx = 0;
    renderQuickSearchResults();
  });
  qsInput?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (quickSearchItems.length > 0) {
        quickSearchActiveIdx = (quickSearchActiveIdx + 1) % quickSearchItems.length;
        renderQuickSearchResults();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (quickSearchItems.length > 0) {
        quickSearchActiveIdx = (quickSearchActiveIdx - 1 + quickSearchItems.length) % quickSearchItems.length;
        renderQuickSearchResults();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = quickSearchItems[quickSearchActiveIdx];
      if (entry) {
        if (entry.type === "qbp") {
          selectQuickBp(entry.item);
          closeQuickSearch();
          showToast(`Quick BP: ${entry.item.name}`);
        } else {
          selectPaletteBuildable(entry.item);
          closeQuickSearch();
          showToast(`Selected: ${entry.item.displayName}`);
        }
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeQuickSearch();
    }
  });
  document.getElementById("bp-qs-close")?.addEventListener("click", closeQuickSearch);
  document.getElementById("bp-quicksearch-modal")?.addEventListener("click", (e) => {
    if (e.target?.id === "bp-quicksearch-modal") closeQuickSearch();
  });

  document.getElementById("bp-gdrive-btn")?.addEventListener("click", () => {
    if (isMobileLayout()) setMobileDrawer(null);
    openGDriveModal();
  });
  document.getElementById("bp-gd-close")?.addEventListener("click", closeGDriveModal);
  document.getElementById("bp-gd-cancel-btn")?.addEventListener("click", closeGDriveModal);
  document.getElementById("bp-gh-cancel-btn")?.addEventListener("click", closeGDriveModal);
  document.getElementById("bp-gdrive-modal")?.addEventListener("click", (e) => {
    if (e.target?.id === "bp-gdrive-modal") closeGDriveModal();
  });
  document.querySelectorAll("[data-cloud-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setModalCloudTab(btn.dataset.cloudTab);
      syncGDriveModalState();
    });
  });
  document.getElementById("bp-gh-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawRepo = document.getElementById("bp-gh-repo")?.value?.trim() || "";
    const repo = normalizeRepoInput(rawRepo);
    const branch = document.getElementById("bp-gh-branch")?.value?.trim() || "";
    const basePath = document.getElementById("bp-gh-path")?.value?.trim() || "";
    const token = document.getElementById("bp-gh-token")?.value?.trim() || "";
    const autoSyncQbp = document.getElementById("bp-gh-autosync")?.checked ?? true;
    if (!repo) {
      setModalCloudTab("github");
      syncGDriveModalState("Please enter a valid repository as owner/repo (or GitHub URL).", true);
      return;
    }
    if (!token) {
      setModalCloudTab("github");
      syncGDriveModalState("Please enter your Fine-Grained Personal Access Token.", true);
      return;
    }
    githubCloud.configure({ repo, token, branch, basePath, autoSyncQbp });
    setCloudProvider("github");
    gdriveCurFolderId = null;
    const ok = await connectAndRefreshGDrive({ silent: false });
    if (ok) {
      await githubCloud.saveBrowserCredential();
      syncGDriveModalState();
      activeInspectorTab = "bom";
      renderRightPane();
    }
  });
  document.getElementById("bp-gh-share-native-btn")?.addEventListener("click", async () => {
    const fullUrl = githubCloud.buildPairingUrl();
    if (!fullUrl || typeof navigator.share !== "function") return;
    try {
      await navigator.share({ title: "Blueprint Builder Vault Pairing", url: fullUrl });
    } catch (err) {
      if (err?.name !== "AbortError") showToast("Could not share link");
    }
  });
  document.getElementById("bp-gh-sharelink-btn")?.addEventListener("click", async () => {
    const fullUrl = githubCloud.buildPairingUrl();
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast("Copied private 1-tap setup link (contains your token — keep it private!)");
    } catch {
      prompt("Copy this private 1-tap setup link:", fullUrl);
    }
  });
  document.getElementById("bp-gh-disconnect-btn")?.addEventListener("click", () => {
    githubCloud.disconnect();
    if (cloudProvider === "github") {
      gdriveConnected = false;
      gdriveTree = null;
      gdriveCurFolderId = null;
      gdriveSyncStatus = "";
      syncToolbarButtons();
      if (leftPaneMode === "quickbps") renderQuickBpPane();
      renderRightPane();
    }
    syncGDriveModalState("Disconnected from GitHub repo.", false);
    showToast("Disconnected GitHub Cloud");
  });
  document.getElementById("bp-gd-setup-fid")?.addEventListener("input", updateGDriveScriptPreview);
  document.getElementById("bp-gd-pin")?.addEventListener("input", updateGDriveScriptPreview);
  document.getElementById("bp-gd-copy-script")?.addEventListener("click", async () => {
    updateGDriveScriptPreview();
    const txt = document.getElementById("bp-gd-script-preview")?.value || "";
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Copied Apps Script bridge code!");
    } catch {
      document.getElementById("bp-gd-script-preview")?.select();
      showToast("Selected script — press Ctrl+C to copy");
    }
  });
  document.getElementById("bp-gd-connect-btn")?.addEventListener("click", async () => {
    const url = document.getElementById("bp-gd-url")?.value?.trim() || "";
    const pin = document.getElementById("bp-gd-pin")?.value ?? "";
    const autoSyncQbp = document.getElementById("bp-gd-autosync")?.checked ?? true;
    if (!url) {
      setModalCloudTab("gdrive");
      syncGDriveModalState("Please enter your Apps Script Web App URL.", true);
      return;
    }
    gdrive.configure({ url, pin, autoSyncQbp });
    setCloudProvider("gdrive");
    gdriveCurFolderId = null;
    const ok = await connectAndRefreshGDrive({ silent: false });
    if (ok) {
      activeInspectorTab = "bom";
      renderRightPane();
    }
  });
  document.getElementById("bp-gd-sharelink-btn")?.addEventListener("click", async () => {
    const hash = encodeSetupHash({ url: gdrive.url, pin: gdrive.pin });
    if (!hash) return;
    const fullUrl = `${location.origin}${location.pathname}${location.search}${hash}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast("Copied 1-tap device setup link!");
    } catch {
      prompt("Copy this 1-tap setup link:", fullUrl);
    }
  });
  document.getElementById("bp-gd-disconnect-btn")?.addEventListener("click", () => {
    gdrive.disconnect();
    if (cloudProvider === "gdrive") {
      gdriveConnected = false;
      gdriveTree = null;
      gdriveCurFolderId = null;
      gdriveSyncStatus = "";
      syncToolbarButtons();
      if (leftPaneMode === "quickbps") renderQuickBpPane();
      renderRightPane();
    }
    syncGDriveModalState("Disconnected from Google Drive.", false);
    showToast("Disconnected Google Drive");
  });

  const folderLinkBtn = document.getElementById("bp-folder-link-btn");
  if (folderLinkBtn) {
    if (!window.showDirectoryPicker) folderLinkBtn.classList.add("hidden");
    folderLinkBtn.addEventListener("click", linkBlueprintsFolder);
  }
  document.getElementById("bp-export-btn").addEventListener("click", () => {
    if (isMobileLayout()) setMobileDrawer(null);
    if (linkedDirHandle) saveDirectlyToFolder();
    else exportBlueprintDownload();
  });

  const impInput = document.getElementById("bp-import-file");
  document.getElementById("bp-import-btn").addEventListener("click", () => {
    if (isMobileLayout()) setMobileDrawer(null);
    impInput.click();
  });

  // Mobile Topbar, Bottom Dock & Sheet Drawers
  document.getElementById("bp-m-undo")?.addEventListener("click", () => { bpState.undo(); syncToolbarButtons(); });
  document.getElementById("bp-m-redo")?.addEventListener("click", () => { bpState.redo(); syncToolbarButtons(); });
  document.getElementById("bp-m-active-chip")?.addEventListener("click", () => {
    setMobileDrawer(activeMobileDrawer === "left" ? null : "left");
  });
  document.getElementById("bp-m-ref-btn")?.addEventListener("click", () => {
    setMobileDrawer(null);
    document.getElementById("bp-refimg-btn")?.click();
  });
  document.getElementById("bp-m-proto-btn")?.addEventListener("click", () => {
    setMobileDrawer(null);
    document.getElementById("bp-proto-open")?.click();
  });
  document.getElementById("bp-m-tools-btn")?.addEventListener("click", () => {
    setMobileDrawer(activeMobileDrawer === "tools" ? null : "tools");
  });
  document.getElementById("bp-tools-close-btn")?.addEventListener("click", () => setMobileDrawer(null));
  document.getElementById("bp-left-close-btn")?.addEventListener("click", () => setMobileDrawer(null));
  document.getElementById("bp-right-close-btn")?.addEventListener("click", () => setMobileDrawer(null));
  document.getElementById("bp-drawer-backdrop")?.addEventListener("click", () => setMobileDrawer(null));

  document.getElementById("bp-dock-pieces")?.addEventListener("click", () => {
    setMobileDrawer(activeMobileDrawer === "left" ? null : "left");
  });
  document.getElementById("bp-dock-build")?.addEventListener("click", () => {
    setMobileDrawer(null);
    setToolMode(activeBuildable?.isSpline ? "spline" : "build");
  });
  document.getElementById("bp-dock-select")?.addEventListener("click", () => {
    setMobileDrawer(null);
    setToolMode("select");
  });
  document.getElementById("bp-dock-paint")?.addEventListener("click", () => {
    if (toolMode === "paint" && activeMobileDrawer !== "right") {
      activeInspectorTab = "paint";
      renderRightPane();
      setMobileDrawer("right");
    } else {
      setMobileDrawer(null);
      setToolMode("paint");
    }
  });
  document.getElementById("bp-dock-inspect")?.addEventListener("click", () => {
    setMobileDrawer(activeMobileDrawer === "right" ? null : "right");
  });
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
      viewport.frameActors(bpState.actors);
      showToast(`Imported ${sbpFile.name} (${decoded.actors.length} actors)`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
    impInput.value = "";
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (quickSearchOpen) closeQuickSearch();
      else openQuickSearch();
      return;
    }
    if (e.key === "Escape") {
      if (document.querySelector(".bp-dropdown.open")) { e.preventDefault(); closeToolbarDropdowns(); return; }
      if (quickSearchOpen) { e.preventDefault(); closeQuickSearch(); return; }
      const newModal = document.getElementById("bp-new-modal");
      if (newModal && !newModal.classList.contains("hidden")) { e.preventDefault(); closeNewBlueprintModal(); return; }
      const qbpModal = document.getElementById("bp-quickbp-modal");
      if (qbpModal && !qbpModal.classList.contains("hidden")) { e.preventDefault(); closeQuickBpSaveModal(); return; }
      const gdModal = document.getElementById("bp-gdrive-modal");
      if (gdModal && !gdModal.classList.contains("hidden")) { e.preventDefault(); closeGDriveModal(); return; }
    }
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
    if (isAnyModalOpen()) return;

    if (e.key === "Tab") {
      e.preventDefault();
      setHudHidden(!hudHidden);
      return;
    }

    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (linkedDirHandle) saveDirectlyToFolder();
      else if (gdriveConnected && gdriveCurFolderId) saveToGDriveFolder(gdriveCurFolderId);
      else exportBlueprintDownload();
      return;
    }
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); bpState.undo(); syncToolbarButtons(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); bpState.redo(); syncToolbarButtons(); return; }
    if (mod && e.key.toLowerCase() === "c") { e.preventDefault(); const n = bpState.copySelected(); showToast(`Copied ${n} piece(s)`); return; }
    if (mod && e.key.toLowerCase() === "v") { e.preventDefault(); const n = bpState.pasteClipboard(); showToast(`Pasted ${n} piece(s)`); return; }
    if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); bpState.copySelected(); bpState.pasteClipboard(); return; }
    if (mod && e.key === "0") {
      e.preventDefault();
      activeYawDeg = 0;
      if (activeQuickBp && quickBpAnchor) {
        updateQuickBpGhosts();
      } else if (ghostPlacement && !beamStart) {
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
    if (!mod && (e.key === "/" || k === "n")) {
      e.preventDefault();
      openQuickSearch();
      return;
    }
    if (k === "c" && !mod && beamStart) {
      cycleBeamAxisLock(e);
      return;
    }
    if (k === "b") setToolMode("build");
    else if (k === "v") setToolMode("select");
    else if (k === "x") setToolMode("paint");
    else if (k === "l") setToolMode("spline");
    else if (k === "g") { snapEnabled = !snapEnabled; syncToolbarButtons(); renderMobileContextBar(); }
    else if (k === "z") { zoopEnabled = !zoopEnabled; zoopStart = null; zoopLastResult = null; viewport.setAlignGuides([]); syncToolbarButtons(); updateStatusHud(); renderMobileContextBar(); }
    else if (k === "h") { hLocked = !hLocked; syncToolbarButtons(); updateStatusHud(); renderMobileContextBar(); }
    else if (k === "f") { viewport.setFlyMode(!viewport.flyMode); syncToolbarButtons(); }
    else if (k === "r") {
      const delta = e.shiftKey ? -rotStepDeg : rotStepDeg;
      rotateActiveOrSelected(delta);
    } else if (e.key === "Escape") {
      cancelActiveBuildOp();
    } else if (e.key === "Enter" && hLocked && ((activeQuickBp && quickBpAnchor) || (ghostPlacement && ghostPlacement.valid))) {
      commitLockedGhost();
    } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"].includes(e.key)) {
      const isVerticalKey = e.key === "PageUp" || e.key === "PageDown";
      const useSmall = smallNudgeLocked || e.altKey || (isVerticalKey ? (e.shiftKey || mod) : mod);
      const step = useSmall ? smallNudgeStepCm : nudgeStepCm;
      let dx = 0, dy = 0, dz = 0;
      if (e.key === "ArrowUp") dx = step;
      else if (e.key === "ArrowDown") dx = -step;
      else if (e.key === "ArrowRight") dy = step;
      else if (e.key === "ArrowLeft") dy = -step;
      else if (e.key === "PageUp") dz = step;
      else if (e.key === "PageDown") dz = -step;

      if (nudgeActiveOrSelected(dx, dy, dz)) {
        e.preventDefault();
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
  loadBuilderPrefs();
  let consumedHash = false;
  const toastMsgs = [];
  const ghSetupCfg = parseGitHubSetupHash(location.hash);
  if (ghSetupCfg) {
    githubCloud.configure({ ...ghSetupCfg, autoSyncQbp: true });
    setCloudProvider("github");
    consumedHash = true;
    toastMsgs.push("Saved GitHub Cloud connection from setup link!");
  } else {
    const setupCfg = parseSetupHash(location.hash);
    if (setupCfg) {
      gdrive.configure({ ...setupCfg, autoSyncQbp: true });
      setCloudProvider("gdrive");
      consumedHash = true;
      toastMsgs.push("Saved Google Drive connection from setup link!");
    }
  }
  const aiSetupCfg = parseGeminiSetupHash(location.hash);
  if (aiSetupCfg) {
    saveGeminiSetupConfig(aiSetupCfg);
    consumedHash = true;
    toastMsgs.push("Saved Gemini API key from setup link!");
  }
  if (consumedHash) {
    try {
      history.replaceState(null, "", location.pathname + location.search);
    } catch { }
    showToast(toastMsgs.join(" "));
  }
  quickBpLib.setOnChange(() => scheduleQuickBpCloudPush());
  const nudgeSel = document.getElementById("bp-nudge-step");
  const smallNudgeSel = document.getElementById("bp-small-nudge-step");
  const biomeSelInit = document.getElementById("bp-biome-select");
  if (nudgeSel) nudgeSel.value = String(nudgeStepCm);
  if (smallNudgeSel) smallNudgeSel.value = String(smallNudgeStepCm);
  if (biomeSelInit) biomeSelInit.value = biomeBg;
  viewport.setBiomeBackground(biomeBg);
  setLeftPaneCollapsed(leftPaneCollapsed, false);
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
  document.getElementById("bp-pixelart-open").addEventListener("click", () => {
    if (isMobileLayout()) setMobileDrawer(null);
    pixelArt.open();
  });
  document.getElementById("bp-pixelart-close").addEventListener("click", () => paModal.classList.add("hidden"));

  // Setup Reference Image Overlay & Drawer
  const refOverlay = mountRefImageOverlay({
    stageEl: document.getElementById("bp-ref-stage"),
    drawerEl: document.getElementById("bp-ref-drawer"),
    centerPaneEl: document.querySelector(".bp-center-pane"),
    toggleBtnEl: document.getElementById("bp-refimg-btn"),
    pixelArtModalEl: paModal,
    onDrawerToggle: (open) => {
      if (open && isMobileLayout()) setMobileDrawer(null);
      syncMobileTopAndDock();
    },
    onSampleColor: (hex) => {
      activePaint = {
        colorSlot: 255,
        swatchId: "SwatchDesc_Custom",
        swatchPath: "",
        primaryColor: hex,
        secondaryColor: activePaint.secondaryColor || "#5F668C",
        explicitPaint: true,
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(hex).catch(() => {});
      }
      if (activeInspectorTab === "paint") renderRightPane();
      renderMobileContextBar();
      showToast(`Sampled color ${hex} → set as Active Custom Primary`);
    },
    onNotify: (msg) => showToast(msg),
  });
  refOverlayApi = refOverlay;
  document.getElementById("bp-refimg-btn")?.addEventListener("click", () => {
    if (isMobileLayout() && activeMobileDrawer === "tools") setMobileDrawer(null);
  });

  // Setup Full-Catalog Image-to-Prototype Studio
  const protoModal = document.getElementById("bp-proto-modal");
  const protoBody = document.getElementById("bp-proto-body");
  const protoStudio = mountProtoStudioModal({
    modalEl: protoModal,
    bodyEl: protoBody,
    catalog,
    getViewportSnapshot: () => viewport.captureSnapshotDataUrl(),
    getMultiAngleSnapshots: () => viewport.captureMultiAngleSnapshots(bpState.actors),
    onPinReferenceFile: (file) => refOverlay.addImageFiles([file]),
    onStampPrototype: ({ actors, dims, name, replace, summary }) => {
      if (replace) {
        bpState.replaceBlueprintActors(actors, dims, name);
        document.getElementById("bp-name-input").value = bpState.name;
        syncDesignerSelectFromDims();
      } else {
        setToolMode("select");
        bpState.addActors(actors, true);
      }
      viewport.frameActors(bpState.actors);
      syncToolbarButtons();
      showToast(`Built "${name}" (${summary.actorCount} pcs, ${summary.uniqueTypes} catalog classes)`);
    },
    onNotify: (msg) => showToast(msg),
  });
  document.getElementById("bp-proto-open").addEventListener("click", () => {
    if (isMobileLayout()) setMobileDrawer(null);
    protoStudio.open();
  });
  document.getElementById("bp-proto-close").addEventListener("click", () => protoModal.classList.add("hidden"));

  updateQuickBpCountBadge();
  renderPalette();
  renderRightPane();
  syncToolbarButtons();
  renderMobileContextBar();
  updateStatusHud();
  if (!githubCloud.isConfigured() && cloudProvider === "github") {
    const autoOk = await githubCloud.tryAutoLoginFromCredential();
    if (autoOk) {
      showToast(`Auto-connected to GitHub (${githubCloud.repo})`);
    }
  }
  if (getActiveCloud().isConfigured()) {
    connectAndRefreshGDrive({ silent: true });
  }
}

init();
