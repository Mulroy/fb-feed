// Blueprint Document State: Undo/Redo history, Multi-Select, Copy/Paste/Mirror, Material Finishes, Draft Auto-Save.

import { quatToEulerDeg, yawDegToQuat, rotateQuatWorldZ, normalizeDeg, snapNum, quantizePos } from "./bp_snapping.js?v=20261212_1109";
import { decodeAssetToken } from "./bp_sbp_codec.js?v=20261212_1109";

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

export function cloneActor(srcActor, { pos = null, quat = null, buildable = null } = {}) {
  const srcPos = srcActor?.pos || [0, 0, 0];
  const newPos = pos ? [...pos] : [...srcPos];
  const newQuat = quat ? [...quat] : [...(srcActor?.quat || [0, 0, 0, 1])];
  const cloned = {
    id: nextActorId(),
    pathName: "",
    classPath: srcActor?.classPath,
    recipePath: srcActor?.recipePath,
    buildable: buildable || srcActor?.buildable || null,
    pos: newPos,
    quat: newQuat,
    scale: [...(srcActor?.scale || [1, 1, 1])],
    customization: srcActor?.customization ? JSON.parse(JSON.stringify(srcActor.customization)) : { colorSlot: 0 },
    rawBlob: null,
    dirty: true,
  };
  if (srcActor?.sign) cloned.sign = JSON.parse(JSON.stringify(srcActor.sign));
  if (srcActor?.light) cloned.light = JSON.parse(JSON.stringify(srcActor.light));
  if (srcActor?.beamLength != null) cloned.beamLength = srcActor.beamLength;
  if (srcActor?.supportHeight != null) cloned.supportHeight = srcActor.supportHeight;
  if (srcActor?.topTransform) {
    cloned.topTransform = {
      pos: [...(srcActor.topTransform.pos || [0, 0, 0])],
      quat: [...(srcActor.topTransform.quat || [0, 0, 0, 1])],
    };
  }
  if (srcActor?.splinePoints) {
    cloned.splinePoints = srcActor.splinePoints.map((p) => ({
      pos: [...p.pos],
      arriveTangent: [...p.arriveTangent],
      leaveTangent: [...p.leaveTangent],
    }));
  }
  if (srcActor?.wire) {
    const dx = newPos[0] - srcPos[0];
    const dy = newPos[1] - srcPos[1];
    const dz = newPos[2] - srcPos[2];
    const sp = srcActor.wire.startPos || [0, 0, 0];
    const ep = srcActor.wire.endPos || [0, 0, 0];
    cloned.wire = {
      startPos: [sp[0] + dx, sp[1] + dy, sp[2] + dz],
      endPos: [ep[0] + dx, ep[1] + dy, ep[2] + dz],
    };
  }
  return cloned;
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
    this.isDirty = false;
  }

  markDirty() {
    this.isDirty = true;
  }

  markSaved() {
    this.isDirty = false;
  }

  hasUnsavedChanges() {
    return Boolean(
      this.isDirty &&
      (this.actors.length > 0 || (this.name && this.name !== "New Blueprint") || Boolean(this.description)),
    );
  }

  resetNewBlueprint() {
    this.name = "New Blueprint";
    this.description = "";
    this.iconID = 1;
    this.iconColor = [0.107, 0.434, 0.558, 1.0];
    this.dims = [6, 6, 6];
    this.saveVersion = 60;
    this.versionDataBytes = null;
    this.actors = [];
    this.selectedIds.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.isDirty = false;
    this.saveDraft(false);
    this.onChange();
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
    this.isDirty = false;
    this.saveDraft(false);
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

  nudgeSelected(dx, dy, dz, pushHistory = true, posStep = 5) {
    if (this.selectedIds.size === 0) return;
    if (pushHistory) this.pushUndo();
    const s = posStep > 0 ? posStep : 5;
    for (const a of this.actors) {
      if (!this.selectedIds.has(a.id)) continue;
      a.pos = quantizePos([a.pos[0] + dx, a.pos[1] + dy, Math.max(0, a.pos[2] + dz)], s, 0);
      if (a.wire) {
        a.wire.startPos = quantizePos([a.wire.startPos[0] + dx, a.wire.startPos[1] + dy, a.wire.startPos[2] + dz], s, 0);
        a.wire.endPos = quantizePos([a.wire.endPos[0] + dx, a.wire.endPos[1] + dy, a.wire.endPos[2] + dz], s, 0);
      }
      a.dirty = true;
    }
    this.saveDraft();
    this.onChange();
  }

  setSelectedPositionsFromSnapshot(startMap, axisIdx, deltaCm, minZById = null, posStep = 5) {
    if (!startMap || startMap.size === 0) return;
    const step = posStep > 0 ? posStep : 5;
    for (const a of this.actors) {
      const snap = startMap.get(a.id);
      if (!snap) continue;
      const rawMinZ = minZById?.get(a.id) ?? 0;
      const minZ = rawMinZ > 0 ? Math.max(0, snapNum(rawMinZ, step)) : 0;
      const next = [...snap.pos];
      next[axisIdx] += deltaCm;
      if (axisIdx === 2) next[2] = Math.max(minZ, next[2]);
      a.pos = quantizePos(next, step, minZ);
      if (a.wire) {
        if (snap.wireStart) {
          const ws = [...snap.wireStart];
          ws[axisIdx] += deltaCm;
          if (axisIdx === 2) ws[2] = Math.max(0, ws[2]);
          a.wire.startPos = quantizePos(ws, step, 0);
        }
        if (snap.wireEnd) {
          const we = [...snap.wireEnd];
          we[axisIdx] += deltaCm;
          if (axisIdx === 2) we[2] = Math.max(0, we[2]);
          a.wire.endPos = quantizePos(we, step, 0);
        }
      }
      a.dirty = true;
    }
    this.onChange();
  }

  rotateSelected(deltaYawDeg, posStep = 5) {
    const sel = this.actors.filter((a) => this.selectedIds.has(a.id));
    if (sel.length === 0) return;
    this.pushUndo();
    const step = posStep > 0 ? posStep : 5;
    const cx = sel.reduce((s, a) => s + a.pos[0], 0) / sel.length;
    const cy = sel.reduce((s, a) => s + a.pos[1], 0) / sel.length;
    const rad = (deltaYawDeg * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);

    for (const a of sel) {
      const rx = a.pos[0] - cx, ry = a.pos[1] - cy;
      a.pos = [snapNum(cx + rx * c - ry * s, step), snapNum(cy + rx * s + ry * c, step), snapNum(a.pos[2], step)];
      a.quat = rotateQuatWorldZ(a.quat, deltaYawDeg);
      if (a.wire) {
        if (a.wire.startPos) {
          const sx0 = a.wire.startPos[0] - cx, sy0 = a.wire.startPos[1] - cy;
          a.wire.startPos = [snapNum(cx + sx0 * c - sy0 * s, step), snapNum(cy + sx0 * s + sy0 * c, step), snapNum(a.wire.startPos[2], step)];
        }
        if (a.wire.endPos) {
          const ex0 = a.wire.endPos[0] - cx, ey0 = a.wire.endPos[1] - cy;
          a.wire.endPos = [snapNum(cx + ex0 * c - ey0 * s, step), snapNum(cy + ex0 * s + ey0 * c, step), snapNum(a.wire.endPos[2], step)];
        }
      }
      if (a.splinePoints) {
        for (const pt of a.splinePoints) {
          const px = pt.pos[0], py = pt.pos[1];
          const ax = pt.arriveTangent[0], ay = pt.arriveTangent[1];
          const lx = pt.leaveTangent[0], ly = pt.leaveTangent[1];
          pt.pos = [snapNum(px * c - py * s, step), snapNum(px * s + py * c, step), snapNum(pt.pos[2], step)];
          pt.arriveTangent = [snapNum(ax * c - ay * s, step), snapNum(ax * s + ay * c, step), snapNum(pt.arriveTangent[2], step)];
          pt.leaveTangent = [snapNum(lx * c - ly * s, step), snapNum(lx * s + ly * c, step), snapNum(pt.leaveTangent[2], step)];
        }
      }
      a.dirty = true;
    }
    this.saveDraft();
    this.onChange();
  }

  getSelectedGroupInfo() {
    const sel = this.actors.filter((a) => this.selectedIds.has(a.id));
    if (sel.length === 0) return null;
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const a of sel) {
      const p = a.pos || [0, 0, 0];
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
    }
    return {
      count: sel.length,
      cx: Math.round(((minX + maxX) * 0.5) * 10) / 10,
      cy: Math.round(((minY + maxY) * 0.5) * 10) / 10,
      minZ: Math.round(minZ * 10) / 10,
      maxZ: Math.round(maxZ * 10) / 10,
    };
  }

  captureSelectedTransformSnapshot() {
    const info = this.getSelectedGroupInfo();
    if (!info) return null;
    const map = new Map();
    for (const a of this.actors) {
      if (!this.selectedIds.has(a.id)) continue;
      map.set(a.id, {
        pos: [...a.pos],
        quat: [...(a.quat || [0, 0, 0, 1])],
        wireStart: a.wire?.startPos ? [...a.wire.startPos] : null,
        wireEnd: a.wire?.endPos ? [...a.wire.endPos] : null,
        splinePoints: a.splinePoints
          ? a.splinePoints.map((pt) => ({
              pos: [...pt.pos],
              arriveTangent: [...pt.arriveTangent],
              leaveTangent: [...pt.leaveTangent],
            }))
          : null,
      });
    }
    return { origin: [info.cx, info.cy, info.minZ], map };
  }

  transformSelectedGroupFromSnapshot(snap, dx = 0, dy = 0, dz = 0, deltaYawDeg = 0, notify = false, posStep = 5) {
    if (!snap || !snap.map || snap.map.size === 0) return;
    const step = posStep > 0 ? posStep : 5;
    const [ox, oy] = snap.origin;
    const rad = ((deltaYawDeg || 0) * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);

    for (const a of this.actors) {
      const st = snap.map.get(a.id);
      if (!st) continue;
      const rx = st.pos[0] - ox, ry = st.pos[1] - oy;
      const nx = ox + (rx * c - ry * s) + dx;
      const ny = oy + (rx * s + ry * c) + dy;
      const nz = Math.max(0, st.pos[2] + dz);
      a.pos = [snapNum(nx, step), snapNum(ny, step), Math.max(0, snapNum(nz, step))];
      a.quat = deltaYawDeg ? rotateQuatWorldZ(st.quat, deltaYawDeg) : [...st.quat];

      if (a.wire) {
        if (st.wireStart) {
          const sx0 = st.wireStart[0] - ox, sy0 = st.wireStart[1] - oy;
          a.wire.startPos = [
            snapNum(ox + sx0 * c - sy0 * s + dx, step),
            snapNum(oy + sx0 * s + sy0 * c + dy, step),
            Math.max(0, snapNum(st.wireStart[2] + dz, step)),
          ];
        }
        if (st.wireEnd) {
          const ex0 = st.wireEnd[0] - ox, ey0 = st.wireEnd[1] - oy;
          a.wire.endPos = [
            snapNum(ox + ex0 * c - ey0 * s + dx, step),
            snapNum(oy + ex0 * s + ey0 * c + dy, step),
            Math.max(0, snapNum(st.wireEnd[2] + dz, step)),
          ];
        }
      }

      if (st.splinePoints && a.splinePoints) {
        a.splinePoints = st.splinePoints.map((pt) => ({
          pos: [snapNum(pt.pos[0] * c - pt.pos[1] * s, step), snapNum(pt.pos[0] * s + pt.pos[1] * c, step), snapNum(pt.pos[2], step)],
          arriveTangent: [snapNum(pt.arriveTangent[0] * c - pt.arriveTangent[1] * s, step), snapNum(pt.arriveTangent[0] * s + pt.arriveTangent[1] * c, step), snapNum(pt.arriveTangent[2], step)],
          leaveTangent: [snapNum(pt.leaveTangent[0] * c - pt.leaveTangent[1] * s, step), snapNum(pt.leaveTangent[0] * s + pt.leaveTangent[1] * c, step), snapNum(pt.leaveTangent[2], step)],
        }));
      }
      a.dirty = true;
    }
    if (notify) this.onChange();
  }

  roundSelected({ posStep = null, rotStep = null, axes = ["x", "y", "z", "pitch", "yaw", "roll"], groupMode = false } = {}) {
    const sel = this.actors.filter((a) => this.selectedIds.has(a.id));
    if (sel.length === 0) return 0;
    this.pushUndo();

    if (groupMode && sel.length > 1) {
      const grp = this.getSelectedGroupInfo();
      const snap = this.captureSelectedTransformSnapshot();
      const dx = axes.includes("x") && posStep ? Math.round(grp.cx / posStep) * posStep - grp.cx : 0;
      const dy = axes.includes("y") && posStep ? Math.round(grp.cy / posStep) * posStep - grp.cy : 0;
      const dz = axes.includes("z") && posStep ? Math.max(0, Math.round(grp.minZ / posStep) * posStep) - grp.minZ : 0;
      let deltaYaw = 0;
      if (axes.includes("yaw") && rotStep) {
        const [, y0] = quatToEulerDeg(sel[0].quat);
        deltaYaw = normalizeDeg(Math.round(y0 / rotStep) * rotStep - y0);
      }
      this.transformSelectedGroupFromSnapshot(snap, dx, dy, dz, deltaYaw, false);
    } else {
      const rNum = (v, step) => Math.round((Math.round(v / step) * step) * 10) / 10;
      for (const a of sel) {
        const oldPos = [...a.pos];
        if (posStep) {
          if (axes.includes("x")) a.pos[0] = rNum(a.pos[0], posStep);
          if (axes.includes("y")) a.pos[1] = rNum(a.pos[1], posStep);
          if (axes.includes("z")) a.pos[2] = Math.max(0, rNum(a.pos[2], posStep));
        }
        const ddx = a.pos[0] - oldPos[0];
        const ddy = a.pos[1] - oldPos[1];
        const ddz = a.pos[2] - oldPos[2];
        if (a.wire && (ddx || ddy || ddz)) {
          if (a.wire.startPos) {
            a.wire.startPos = [a.wire.startPos[0] + ddx, a.wire.startPos[1] + ddy, Math.max(0, a.wire.startPos[2] + ddz)];
          }
          if (a.wire.endPos) {
            a.wire.endPos = [a.wire.endPos[0] + ddx, a.wire.endPos[1] + ddy, Math.max(0, a.wire.endPos[2] + ddz)];
          }
        }
        if (rotStep && (axes.includes("pitch") || axes.includes("yaw") || axes.includes("roll"))) {
          let [p, y, r] = quatToEulerDeg(a.quat);
          if (axes.includes("pitch")) p = normalizeDeg(Math.round(p / rotStep) * rotStep);
          if (axes.includes("yaw")) y = normalizeDeg(Math.round(y / rotStep) * rotStep);
          if (axes.includes("roll")) r = normalizeDeg(Math.round(r / rotStep) * rotStep);
          a.quat = yawDegToQuat(y, p, r);
        }
        a.dirty = true;
      }
    }

    this.saveDraft();
    this.onChange();
    return sel.length;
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
    this.isDirty = false;
    this.saveDraft(false);
    this.onChange();
  }

  clearCanvas() {
    this.pushUndo();
    this.actors = [];
    this.selectedIds.clear();
    this.isDirty = false;
    this.saveDraft(false);
    this.onChange();
  }

  replaceBlueprintActors(newActors, newDims = null, newName = null) {
    this.pushUndo();
    if (Array.isArray(newDims) && newDims.length === 3) this.dims = [...newDims];
    if (newName) this.name = String(newName);
    this.actors = (newActors || []).map((a) => ({
      ...a,
      id: a.id || nextActorId(),
      dirty: true,
    }));
    this.selectedIds.clear();
    this.isDirty = false;
    this.saveDraft(false);
    this.onChange();
  }

  centerBlueprintOnOrigin() {
    if (this.actors.length === 0) return false;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const a of this.actors) {
      const p = a.pos || [0, 0, 0];
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    }
    const cx = Math.round(((minX + maxX) * 0.5) * 10) / 10;
    const cy = Math.round(((minY + maxY) * 0.5) * 10) / 10;
    if (Math.abs(cx) < 0.5 && Math.abs(cy) < 0.5) return false;
    this.pushUndo();
    for (const a of this.actors) {
      a.pos = [
        Math.round((a.pos[0] - cx) * 10) / 10,
        Math.round((a.pos[1] - cy) * 10) / 10,
        a.pos[2],
      ];
      if (a.wire) {
        if (a.wire.startPos) {
          a.wire.startPos = [a.wire.startPos[0] - cx, a.wire.startPos[1] - cy, a.wire.startPos[2]];
        }
        if (a.wire.endPos) {
          a.wire.endPos = [a.wire.endPos[0] - cx, a.wire.endPos[1] - cy, a.wire.endPos[2]];
        }
      }
      a.dirty = true;
    }
    this.saveDraft();
    this.onChange();
    return true;
  }

  saveDraft(markAsDirty = true) {
    if (markAsDirty) this.isDirty = true;
    try {
      const compact = {
        coordOrigin: "centered",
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
      const shiftX = parsed.coordOrigin === "centered" ? 0 : this.dims[0] * 400;
      const shiftY = parsed.coordOrigin === "centered" ? 0 : this.dims[1] * 400;
      this.actors = parsed.actors.map((a) => ({
        ...a,
        pos: shiftX || shiftY ? [a.pos[0] - shiftX, a.pos[1] - shiftY, a.pos[2]] : a.pos,
        wire: a.wire && (shiftX || shiftY) ? {
          ...a.wire,
          startPos: a.wire.startPos ? [a.wire.startPos[0] - shiftX, a.wire.startPos[1] - shiftY, a.wire.startPos[2]] : a.wire.startPos,
          endPos: a.wire.endPos ? [a.wire.endPos[0] - shiftX, a.wire.endPos[1] - shiftY, a.wire.endPos[2]] : a.wire.endPos,
        } : a.wire,
        dirty: true,
        buildable: catalogByClass.get((a.classPath || "").split(".").pop() || "") || null,
      }));
      this.isDirty = true;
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
