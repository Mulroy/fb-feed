// Blueprint Document State: Undo/Redo history, Multi-Select, Copy/Paste/Mirror, Material Finishes, Draft Auto-Save.

import { quatToEulerDeg, yawDegToQuat } from "./bp_snapping.js?v=20261204_1046";
import { decodeAssetToken } from "./bp_sbp_codec.js?v=20261204_1046";

const DRAFT_STORAGE_KEY = "bp_builder_draft_v1";

export const DESIGNER_PRESETS = {
  mk1: [4, 4, 4],
  mk2: [5, 5, 5],
  mk3: [6, 6, 6],
};

export const MATERIAL_FINISHES = [
  { id: "default", label: "Pioneer (Default)", token: "" },
  { id: "concrete", label: "Concrete", token: "Concrete_" },
  { id: "coated", label: "Coated Concrete", token: "ConcretePolished_" },
  { id: "asphalt", label: "Asphalt", token: "Asphalt_" },
  { id: "grip", label: "Grip Metal", token: "GripMetal_" },
  { id: "steel", label: "Steel", token: "Steel" },
];

let uidCounter = 1;
export function nextActorId() {
  return `bp_${Date.now().toString(36)}_${uidCounter++}`;
}

export function parseShapeAndFinish(className, kind) {
  let shape = String(className || "").replace(/^Build_/, "").replace(/_C$/, "");
  let finish = "default";

  // Check tokens in strict specificity order (ConcretePolished before Concrete; SteelWall_ before generic)
  const rules = [
    ["coated", [/_ConcretePolished_/, /_Polished_/]],
    ["asphalt", [/_Asphalt_/]],
    ["concrete", [/_Concrete_/, /_Concrete$/]],
    ["grip", [/_GripMetal_/, /_Grip_/, /_Metal_/]],
    ["steel", [/^SteelWall_/, /^WallSet_Steel_/, /_Steel_/, /_Steel$/]],
    ["default", [/_Orange_/]],
  ];

  for (const [finId, patterns] of rules) {
    let matched = false;
    for (const rx of patterns) {
      if (rx.test(shape)) {
        finish = finId;
        if (rx.source === "^SteelWall_" || rx.source === "^WallSet_Steel_") {
          shape = shape.replace(rx, "Wall_");
        } else if (rx.source.endsWith("$")) {
          shape = shape.replace(rx, "");
        } else {
          shape = shape.replace(rx, "_");
        }
        matched = true;
        break;
      }
    }
    if (matched) break;
  }

  shape = shape.replace(/__+/g, "_").replace(/^_+|_+$/g, "");
  shape = shape.replace(/^(Foundation|Ramp|RampInverted|Wall)_(\d+x\d+)_(?:01|2)$/i, "$1_$2");
  shape = shape.replace(/^Wall_(\d+x\d+)_01$/i, "Wall_$1");
  shape = shape.replace(/^Roof_A_/i, "Roof_");
  return { shape, finish };
}

export class BlueprintState {
  constructor(onChange) {
    this.onChange = onChange || (() => {});
    this.name = "New Blueprint";
    this.description = "";
    this.iconID = 1;
    this.iconColor = [0.107, 0.434, 0.558, 1.0];
    this.dims = [6, 6, 6]; // Mk.3 default
    this.saveVersion = 60;
    this.versionDataBytes = null;
    this.actors = [];
    this.selectedIds = new Set();
    this.clipboard = [];
    this.undoStack = [];
    this.redoStack = [];
  }

  _snapshot() {
    return {
      name: this.name,
      description: this.description,
      iconID: this.iconID,
      iconColor: [...this.iconColor],
      dims: [...this.dims],
      actors: this.actors.map((a) => ({
        ...a,
        pos: [...a.pos],
        quat: [...a.quat],
        scale: [...(a.scale || [1, 1, 1])],
        customization: a.customization ? { ...a.customization } : { colorSlot: 0 },
        sign: a.sign ? { ...a.sign, texts: a.sign.texts ? a.sign.texts.map((t) => ({ ...t })) : [] } : undefined,
        light: a.light ? { ...a.light } : undefined,
        splinePoints: a.splinePoints ? a.splinePoints.map((p) => ({ pos: [...p.pos], arriveTangent: [...p.arriveTangent], leaveTangent: [...p.leaveTangent] })) : undefined,
        topTransform: a.topTransform ? { pos: [...a.topTransform.pos], quat: [...a.topTransform.quat] } : undefined,
        wire: a.wire ? { ...a.wire, startPos: [...(a.wire.startPos || [0,0,0])], endPos: [...(a.wire.endPos || [0,0,0])] } : undefined,
        connections: a.connections ? a.connections.map((c) => ({ ...c })) : undefined,
      })),
    };
  }

  pushUndo() {
    this.undoStack.push(this._snapshot());
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  _restore(snap) {
    this.name = snap.name;
    this.description = snap.description;
    this.iconID = snap.iconID;
    this.iconColor = [...snap.iconColor];
    this.dims = [...snap.dims];
    this.actors = snap.actors;
    // Prune dead selectedIds
    const live = new Set(this.actors.map((a) => a.id));
    for (const id of [...this.selectedIds]) {
      if (!live.has(id)) this.selectedIds.delete(id);
    }
    this.saveDraft();
    this.onChange();
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this._snapshot());
    this._restore(this.undoStack.pop());
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this._snapshot());
    this._restore(this.redoStack.pop());
    return true;
  }

  addActors(newActors, selectNew = false) {
    if (!newActors.length) return;
    this.pushUndo();
    for (const a of newActors) {
      if (!a.id) a.id = nextActorId();
      a.dirty = true;
      this.actors.push(a);
    }
    if (selectNew) {
      this.selectedIds.clear();
      for (const a of newActors) this.selectedIds.add(a.id);
    }
    this.saveDraft();
    this.onChange();
  }

  deleteSelected() {
    if (this.selectedIds.size === 0) return 0;
    this.pushUndo();
    const before = this.actors.length;
    this.actors = this.actors.filter((a) => !this.selectedIds.has(a.id));
    this.selectedIds.clear();
    this.saveDraft();
    this.onChange();
    return before - this.actors.length;
  }

  copySelected() {
    if (this.selectedIds.size === 0) return 0;
    this.clipboard = this.actors
      .filter((a) => this.selectedIds.has(a.id))
      .map((a) => ({
        ...a,
        pos: [...a.pos],
        quat: [...a.quat],
        scale: [...(a.scale || [1, 1, 1])],
        customization: a.customization ? { ...a.customization } : { colorSlot: 0 },
        sign: a.sign ? { ...a.sign, texts: a.sign.texts ? a.sign.texts.map((t) => ({ ...t })) : [] } : undefined,
        light: a.light ? { ...a.light } : undefined,
        splinePoints: a.splinePoints ? a.splinePoints.map((p) => ({ pos: [...p.pos], arriveTangent: [...p.arriveTangent], leaveTangent: [...p.leaveTangent] })) : undefined,
        topTransform: a.topTransform ? { pos: [...a.topTransform.pos], quat: [...a.topTransform.quat] } : undefined,
        wire: a.wire ? { ...a.wire, startPos: [...(a.wire.startPos || [0,0,0])], endPos: [...(a.wire.endPos || [0,0,0])] } : undefined,
      }));
    return this.clipboard.length;
  }

  pasteClipboard(offset = [200, 200, 0]) {
    if (this.clipboard.length === 0) return 0;
    const spawned = this.clipboard.map((a) => ({
      ...a,
      id: nextActorId(),
      pathName: "",
      rawBlob: null,
      dirty: true,
      pos: [a.pos[0] + offset[0], a.pos[1] + offset[1], Math.max(0, a.pos[2] + offset[2])],
      wire: a.wire ? {
        startPos: [a.wire.startPos[0] + offset[0], a.wire.startPos[1] + offset[1], a.wire.startPos[2] + offset[2]],
        endPos: [a.wire.endPos[0] + offset[0], a.wire.endPos[1] + offset[1], a.wire.endPos[2] + offset[2]],
      } : undefined,
    }));
    this.addActors(spawned, true);
    return spawned.length;
  }

  nudgeSelected(dx, dy, dz, pushHistory = true) {
    if (this.selectedIds.size === 0) return;
    if (pushHistory) this.pushUndo();
    for (const a of this.actors) {
      if (!this.selectedIds.has(a.id)) continue;
      a.pos = [a.pos[0] + dx, a.pos[1] + dy, Math.max(0, a.pos[2] + dz)];
      if (a.wire) {
        a.wire.startPos = [a.wire.startPos[0] + dx, a.wire.startPos[1] + dy, a.wire.startPos[2] + dz];
        a.wire.endPos = [a.wire.endPos[0] + dx, a.wire.endPos[1] + dy, a.wire.endPos[2] + dz];
      }
      a.dirty = true;
    }
    this.saveDraft();
    this.onChange();
  }

  setSelectedPositionsFromSnapshot(startMap, axisIdx, deltaCm, minZById = null) {
    if (!startMap || startMap.size === 0) return;
    for (const a of this.actors) {
      const snap = startMap.get(a.id);
      if (!snap) continue;
      const minZ = minZById?.get(a.id) ?? 0;
      const next = [...snap.pos];
      next[axisIdx] += deltaCm;
      if (axisIdx === 2) next[2] = Math.max(minZ, next[2]);
      a.pos = [Math.round(next[0] * 10) / 10, Math.round(next[1] * 10) / 10, Math.round(next[2] * 10) / 10];
      if (a.wire) {
        if (snap.wireStart) {
          const ws = [...snap.wireStart];
          ws[axisIdx] += deltaCm;
          if (axisIdx === 2) ws[2] = Math.max(0, ws[2]);
          a.wire.startPos = ws;
        }
        if (snap.wireEnd) {
          const we = [...snap.wireEnd];
          we[axisIdx] += deltaCm;
          if (axisIdx === 2) we[2] = Math.max(0, we[2]);
          a.wire.endPos = we;
        }
      }
      a.dirty = true;
    }
    this.onChange();
  }

  rotateSelected(deltaYawDeg) {
    const sel = this.actors.filter((a) => this.selectedIds.has(a.id));
    if (sel.length === 0) return;
    this.pushUndo();
    const cx = sel.reduce((s, a) => s + a.pos[0], 0) / sel.length;
    const cy = sel.reduce((s, a) => s + a.pos[1], 0) / sel.length;
    const rad = (deltaYawDeg * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);

    for (const a of sel) {
      const rx = a.pos[0] - cx, ry = a.pos[1] - cy;
      a.pos = [Math.round((cx + rx * c - ry * s) * 10) / 10, Math.round((cy + rx * s + ry * c) * 10) / 10, a.pos[2]];
      const [p, y, r] = quatToEulerDeg(a.quat);
      a.quat = yawDegToQuat(y + deltaYawDeg, p, r);
      a.dirty = true;
    }
    this.saveDraft();
    this.onChange();
  }

  mirrorSelected(axis = "x") {
    const sel = this.actors.filter((a) => this.selectedIds.has(a.id));
    if (sel.length === 0) return;
    this.pushUndo();
    const cx = sel.reduce((s, a) => s + a.pos[0], 0) / sel.length;
    const cy = sel.reduce((s, a) => s + a.pos[1], 0) / sel.length;

    for (const a of sel) {
      if (axis === "x") {
        a.pos[0] = Math.round((2 * cx - a.pos[0]) * 10) / 10;
        const [p, y, r] = quatToEulerDeg(a.quat);
        a.quat = yawDegToQuat(180 - y, p, -r);
      } else {
        a.pos[1] = Math.round((2 * cy - a.pos[1]) * 10) / 10;
        const [p, y, r] = quatToEulerDeg(a.quat);
        a.quat = yawDegToQuat(-y, p, -r);
      }
      if (a.splinePoints) {
        for (const pt of a.splinePoints) {
          if (axis === "x") {
            pt.pos[0] = -pt.pos[0];
            pt.arriveTangent[0] = -pt.arriveTangent[0];
            pt.leaveTangent[0] = -pt.leaveTangent[0];
          } else {
            pt.pos[1] = -pt.pos[1];
            pt.arriveTangent[1] = -pt.arriveTangent[1];
            pt.leaveTangent[1] = -pt.leaveTangent[1];
          }
        }
      }
      a.dirty = true;
    }
    this.saveDraft();
    this.onChange();
  }

  paintSelected(customizationPatch) {
    if (this.selectedIds.size === 0) return 0;
    this.pushUndo();
    let count = 0;
    for (const a of this.actors) {
      if (!this.selectedIds.has(a.id)) continue;
      a.customization = { ...(a.customization || {}), ...customizationPatch };
      a.dirty = true;
      count++;
    }
    this.saveDraft();
    this.onChange();
    return count;
  }

  applyFinishToSelected(finishId, catalog) {
    if (this.selectedIds.size === 0 || !catalog?.buildables) return 0;
    const fin = MATERIAL_FINISHES.find((f) => f.id === finishId);
    if (!fin) return 0;
    this.pushUndo();
    let swapped = 0;

    for (const a of this.actors) {
      if (!this.selectedIds.has(a.id)) continue;
      const cls = (a.classPath || "").split(".").pop() || "";
      const curBld = a.buildable || catalog.buildables.find((b) => b.className === cls);
      if (!curBld) continue;

      const { shape: curShape, finish: curFin } = parseShapeAndFinish(curBld.className, curBld.kind);
      if (curFin === finishId) continue;

      const curSz = curBld.bounds?.size;
      const match = catalog.buildables.find((b) => {
        if (b.kind !== curBld.kind) return false;
        const parsed = parseShapeAndFinish(b.className, b.kind);
        if (parsed.shape !== curShape || parsed.finish !== finishId) return false;
        if (curSz && b.bounds?.size) {
          for (let k = 0; k < 3; k++) {
            if (Math.abs(b.bounds.size[k] - curSz[k]) > 25) return false;
          }
        }
        return true;
      });

      if (match && match.className !== curBld.className) {
        a.classPath = decodeAssetToken(match.classPath);
        a.recipePath = decodeAssetToken(match.recipePath);
        a.buildable = match;
        a.rawBlob = null;
        a.dirty = true;
        swapped++;
      }
    }
    this.saveDraft();
    this.onChange();
    return swapped;
  }

  loadDecodedBlueprint(name, decoded, cfg, catalogByClass) {
    this.pushUndo();
    this.name = name || "Imported Blueprint";
    this.description = cfg?.description || "";
    this.iconID = cfg?.iconID ?? 1;
    this.iconColor = cfg?.color || [0.107, 0.434, 0.558, 1.0];
    this.dims = decoded.dims?.length === 3 ? [...decoded.dims] : [6, 6, 6];
    this.saveVersion = decoded.saveVersion || 60;
    this.versionDataBytes = decoded.versionDataBytes || null;
    this.actors = (decoded.actors || []).map((a) => {
      const shortCls = (a.classPath || "").split(".").pop() || "";
      return {
        ...a,
        id: nextActorId(),
        buildable: catalogByClass.get(shortCls) || null,
      };
    });
    this.selectedIds.clear();
    this.saveDraft();
    this.onChange();
  }

  clearCanvas() {
    this.pushUndo();
    this.actors = [];
    this.selectedIds.clear();
    this.saveDraft();
    this.onChange();
  }

  saveDraft() {
    try {
      const compact = {
        name: this.name,
        description: this.description,
        iconID: this.iconID,
        iconColor: this.iconColor,
        dims: this.dims,
        actors: this.actors.map((a) => ({
          id: a.id,
          classPath: a.classPath,
          recipePath: a.recipePath,
          pos: a.pos,
          quat: a.quat,
          scale: a.scale,
          customization: a.customization,
          sign: a.sign,
          light: a.light,
          splinePoints: a.splinePoints,
          topTransform: a.topTransform,
          wire: a.wire,
          beamLength: a.beamLength,
          supportHeight: a.supportHeight,
        })),
      };
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(compact));
    } catch { }
  }

  tryLoadDraft(catalogByClass) {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.actors) || parsed.actors.length === 0) return false;
      this.name = parsed.name || "Restored Draft";
      this.description = parsed.description || "";
      this.iconID = parsed.iconID ?? 1;
      this.iconColor = parsed.iconColor || [0.107, 0.434, 0.558, 1.0];
      this.dims = parsed.dims || [6, 6, 6];
      this.actors = parsed.actors.map((a) => ({
        ...a,
        dirty: true,
        buildable: catalogByClass.get((a.classPath || "").split(".").pop() || "") || null,
      }));
      return true;
    } catch {
      return false;
    }
  }
}

// =========================================================================
// Game-Menu Palette Organization, Material Filtering & Size Sorting
// =========================================================================

export const PALETTE_CATEGORIES = [
  "Foundations",
  "Walls",
  "Architecture",
  "Production",
  "Logistics",
  "Pipes",
  "Power",
  "Signs & Lights",
  "Special",
  "ALL",
];

export const MATERIAL_FILTERS_BY_CAT = {
  Foundations: [
    { id: "default", label: "Pioneer" },
    { id: "concrete", label: "Concrete" },
    { id: "coated", label: "Coated" },
    { id: "asphalt", label: "Asphalt" },
    { id: "grip", label: "Grip Metal" },
    { id: "all", label: "All" },
  ],
  Walls: [
    { id: "default", label: "Pioneer" },
    { id: "concrete", label: "Concrete" },
    { id: "steel", label: "Steel" },
    { id: "all", label: "All" },
  ],
  Architecture: [
    { id: "metal", label: "Metal" },
    { id: "default", label: "Pioneer" },
    { id: "tar", label: "Tar" },
    { id: "glass", label: "Glass" },
    { id: "all", label: "All" },
  ],
};

export const DEFAULT_COLLAPSED_GROUPS = new Set([
  "Foundations::Inverted Ramps",
  "Foundations::Quarter Pipes",
  "Foundations::Frames & Floor Holes",
  "Walls::Tilted Walls",
  "Walls::Inverted Ramp Walls",
  "Walls::Ramp Walls",
  "Walls::Walkways & Catwalks",
]);

const NEUTRAL_ARCH_RX = /(?:FoundationPassthrough|Flat_Frame|Foundation_Frame|FoundationGlass|Catwalk|Walkway|Stairs_Left|Stairs_Right|Railing|FenceRamp|Gate_Automated|DoorMiddle|ConveyorWallHole|Wall_Frame)/i;

export function getBuildableMaterialId(b) {
  if (!b) return "neutral";
  const cn = b.className || "";
  if (b.kind === "roof") {
    if (/_Tar_/i.test(cn)) return "tar";
    if (/_Window_/i.test(cn)) return "glass";
    if (/_Orange_/i.test(cn)) return "default";
    return "metal";
  }
  if (b.kind === "foundation" || b.kind === "ramp" || b.kind === "wall") {
    if (NEUTRAL_ARCH_RX.test(cn)) return "neutral";
    return parseShapeAndFinish(cn, b.kind).finish;
  }
  return "neutral";
}

export function getPaletteGroupName(b, activeCat) {
  if (!b) return "Other";
  if (activeCat === "ALL") return b.category || "Other";
  const sub = b.subCategory || b.category || "Other";
  if (activeCat === "Foundations" || b.category === "Foundations") {
    if (sub === "Foundations" || sub === "Ramps" || sub === "Inverted Ramps" || sub === "Quarter Pipes") {
      return sub;
    }
    return "Frames & Floor Holes";
  }
  if (activeCat === "Walls" || b.category === "Walls") {
    if (sub === "Basic Walls" || sub === "Ramp Walls" || sub === "Inverted Ramp Walls" || sub === "Tilted Walls") {
      return sub;
    }
    if (sub === "Doors") return "Doors & Gates";
    if (sub === "Window Walls" || sub === "Framed Windows") return "Window Walls";
    if (sub === "Conveyor Connections" || sub === "Conveyor Supports") return "Conveyor Walls";
    return "Walkways & Catwalks";
  }
  if (activeCat === "Architecture" || b.category === "Architecture") {
    if (b.kind === "pillar") return "Pillars";
    if (b.kind === "beam") return "Beams";
    return "Roofs";
  }
  return sub;
}

const FOUNDATIONS_GROUP_ORDER = {
  Foundations: 0,
  Ramps: 1,
  "Inverted Ramps": 2,
  "Quarter Pipes": 3,
  "Frames & Floor Holes": 4,
};

const WALLS_GROUP_ORDER = {
  "Basic Walls": 0,
  "Doors & Gates": 1,
  "Window Walls": 2,
  "Conveyor Walls": 3,
  "Ramp Walls": 4,
  "Inverted Ramp Walls": 5,
  "Tilted Walls": 6,
  "Walkways & Catwalks": 7,
};

const ARCH_GROUP_ORDER = {
  Pillars: 0,
  Beams: 1,
  Roofs: 2,
};

function getGroupOrder(groupName, activeCat) {
  if (activeCat === "Foundations") return FOUNDATIONS_GROUP_ORDER[groupName] ?? 99;
  if (activeCat === "Walls") return WALLS_GROUP_ORDER[groupName] ?? 99;
  if (activeCat === "Architecture") return ARCH_GROUP_ORDER[groupName] ?? 99;
  return 0;
}

export function extractSizeSortTuple(b) {
  const dn = b.displayName || "";
  let familyRank = 5;
  if (/^Foundation \(\d/i.test(dn)) familyRank = 0;
  else if (/^Half Foundation/i.test(dn)) familyRank = 1;
  else if (/^Foundation Stairs/i.test(dn)) familyRank = 2;
  else if (/^Ramp \(\d/i.test(dn) || /^Inverted Ramp \(\d/i.test(dn)) familyRank = 0;
  else if (/^Double Ramp/i.test(dn)) familyRank = 1;
  else if (/^Up Corner|^Inverted Up Corner/i.test(dn)) familyRank = 2;
  else if (/^Down Corner|^Inverted Down Corner/i.test(dn)) familyRank = 3;
  else if (/^Quarter Pipe$/i.test(dn) || /^Quarter Pipe \(/i.test(dn)) familyRank = 0;
  else if (/Corner Quarter/i.test(dn)) familyRank = 1;
  else if (/Extension/i.test(dn)) familyRank = 2;
  else if (/^Flat Roof/i.test(dn)) familyRank = 0;
  else if (/^Roof \(/i.test(dn)) familyRank = 1;

  const sizeMatch = /\((\d+(?:\.\d+)?)\s*m\)/i.exec(dn) || /(\d+(?:\.\d+)?)\s*m/i.exec(dn);
  const sizeNum = sizeMatch ? parseFloat(sizeMatch[1]) : (b.bounds?.size?.[2] || 0) / 100;
  const mkMatch = /Mk\.?\s*(\d+)/i.exec(b.className || dn);
  const mkNum = mkMatch ? parseInt(mkMatch[1], 10) : 0;

  const baseClean = dn
    .replace(/\(\d+(?:\.\d+)?\s*m\)/gi, "")
    .replace(/\((Pioneer|Concrete|Coated Concrete|Asphalt|Grip Metal|Steel|Metal|Tar|Glass)\)/gi, "")
    .replace(/Mk\.?\s*\d+/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  return [familyRank, baseClean, sizeNum, mkNum, dn];
}

export function compareBuildablesBySize(a, b) {
  const ta = extractSizeSortTuple(a);
  const tb = extractSizeSortTuple(b);
  if (ta[0] !== tb[0]) return ta[0] - tb[0];
  const cBase = ta[1].localeCompare(tb[1]);
  if (cBase !== 0) return cBase;
  if (ta[2] !== tb[2]) return ta[2] - tb[2];
  if (ta[3] !== tb[3]) return ta[3] - tb[3];
  return ta[4].localeCompare(tb[4]);
}

export function formatTileLabel(b, activeCat, matFilter) {
  let label = b.displayName || b.className || "";
  if (activeCat && matFilter && matFilter !== "all" && MATERIAL_FILTERS_BY_CAT[activeCat]) {
    label = label
      .replace(/\s*\((Pioneer|Concrete|Coated Concrete|Asphalt|Grip Metal|Steel|Metal|Tar|Glass)\)/gi, "")
      .trim();
  }
  return label;
}

export function formatTileSizeBadge(b) {
  if (!b) return "";
  if (b.isSpline) return "Spline";
  if (b.kind === "beam" && !/Connector/i.test(b.className || "")) return "1-40m";
  if (b.kind === "sign" && Array.isArray(b.snap?.signSizeCm)) {
    const [w, h] = b.snap.signSizeCm;
    const wm = +(w / 100).toFixed(1);
    const hm = +(h / 100).toFixed(1);
    return wm === hm ? `${wm}m` : `${wm}×${hm}m`;
  }
  const sz = b.bounds?.size || [0, 0, 0];
  if (b.kind === "foundation" || b.kind === "ramp" || b.kind === "wall" || b.kind === "roof") {
    const hm = +(Math.max(100, Math.round((sz[2] || 200) / 100) * 100) / 100).toFixed(1);
    return `${hm}m`;
  }
  return `${Math.max(1, Math.round(sz[0] / 100))}×${Math.max(1, Math.round(sz[1] / 100))}m`;
}

export function filterAndGroupPalette(buildables, { activeCat, matFilter, searchQuery = "" } = {}) {
  const list = buildables || [];
  const q = String(searchQuery || "").trim().toLowerCase();

  let filtered;
  if (q) {
    filtered = list.filter((b) =>
      `${b.displayName} ${b.className} ${b.subCategory} ${b.category}`.toLowerCase().includes(q),
    );
  } else {
    filtered = list.filter((b) => {
      if (activeCat && activeCat !== "ALL" && b.category !== activeCat) return false;
      if (matFilter && matFilter !== "all" && MATERIAL_FILTERS_BY_CAT[activeCat]) {
        if (activeCat === "Architecture") {
          if (b.kind === "roof") return getBuildableMaterialId(b) === matFilter;
          return true;
        }
        const mat = getBuildableMaterialId(b);
        if (matFilter === "default") return mat === "default" || mat === "neutral";
        return mat === matFilter;
      }
      return true;
    });
  }

  const groupMap = new Map();
  const groupScope = q ? "ALL" : activeCat;
  for (const b of filtered) {
    const gName = getPaletteGroupName(b, groupScope);
    if (!groupMap.has(gName)) groupMap.set(gName, []);
    groupMap.get(gName).push(b);
  }

  const groups = [...groupMap.entries()].map(([name, items]) => {
    items.sort(compareBuildablesBySize);
    return { name, items };
  });

  if (!q) {
    groups.sort((a, b) => {
      const oa = getGroupOrder(a.name, activeCat);
      const ob = getGroupOrder(b.name, activeCat);
      if (oa !== ob) return oa - ob;
      return a.name.localeCompare(b.name);
    });
  } else {
    groups.sort((a, b) => a.name.localeCompare(b.name));
  }

  return { totalCount: filtered.length, groups, isSearch: Boolean(q) };
}
