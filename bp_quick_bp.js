// Quick Blueprints Library: Save selected sub-assemblies, organize into folders/subfolders, and stamp with live yaw rotation.

import { groundOffsetZ, rotateQuatWorldZ, snapNum } from "./bp_snapping.js?v=20261212_1109";

const QBP_STORAGE_KEY = "bp_quick_blueprints_v1";

function qbpUid(prefix = "qbp") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function round1(v) {
  return Math.round((Number(v) || 0) * 10) / 10;
}

function rotateXY(x, y, c, s) {
  return [x * c - y * s, x * s + y * c];
}

function cloneJson(v) {
  return v == null ? undefined : JSON.parse(JSON.stringify(v));
}

export class QuickBpLibrary {
  constructor() {
    this.folders = [];
    this.items = [];
    this.updatedAt = 0;
    this._onChange = null;
    this.load();
  }

  setOnChange(fn) {
    this._onChange = typeof fn === "function" ? fn : null;
  }

  load() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(QBP_STORAGE_KEY) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Number.isFinite(Number(parsed?.updatedAt))) {
        this.updatedAt = Number(parsed.updatedAt) || 0;
      }
      if (Array.isArray(parsed?.folders)) {
        this.folders = parsed.folders
          .filter((f) => f && f.id && f.name)
          .map((f) => ({
            id: String(f.id),
            name: String(f.name),
            parentId: f.parentId ? String(f.parentId) : null,
            ...(Number(f.updatedAt) > 0 ? { updatedAt: Number(f.updatedAt) } : {}),
          }));
      }
      if (Array.isArray(parsed?.items)) {
        this.items = parsed.items
          .filter((it) => it && it.id && Array.isArray(it.actors))
          .map((it) => ({ ...it, folderId: it.folderId ? String(it.folderId) : null }));
      }
    } catch { }
  }

  save({ silent = false } = {}) {
    if (!silent || !this.updatedAt) {
      this.updatedAt = Date.now();
    }
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(
          QBP_STORAGE_KEY,
          JSON.stringify({
            version: 1,
            updatedAt: this.updatedAt,
            folders: this.folders,
            items: this.items,
          }),
        );
      }
    } catch { }
    if (!silent) {
      this._onChange?.(this);
    }
  }

  getItem(id) {
    return this.items.find((it) => it.id === id) || null;
  }

  createFromActors(actors, { name = "Quick Blueprint", folderId = null, catalogByClass = null } = {}) {
    if (!Array.isArray(actors) || actors.length === 0) return null;
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let pivotZ = Infinity;

    for (const a of actors) {
      const p = a.pos || [0, 0, 0];
      const shortCls = (a.classPath || "").split(".").pop() || "";
      const bld = a.buildable || catalogByClass?.get(shortCls) || null;
      const gOff = groundOffsetZ(bld);
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
      pivotZ = Math.min(pivotZ, p[2] - gOff);
    }

    const cx = round1((minX + maxX) * 0.5);
    const cy = round1((minY + maxY) * 0.5);
    const baseZ = Math.max(0, round1(pivotZ));

    const templates = actors.map((a) => {
      const p = a.pos || [0, 0, 0];
      const t = {
        classPath: a.classPath,
        recipePath: a.recipePath,
        relPos: [round1(p[0] - cx), round1(p[1] - cy), round1(p[2] - baseZ)],
        quat: [...(a.quat || [0, 0, 0, 1])],
        scale: [...(a.scale || [1, 1, 1])],
        customization: a.customization ? cloneJson(a.customization) : { colorSlot: 0 },
      };
      if (a.sign) t.sign = cloneJson(a.sign);
      if (a.light) t.light = cloneJson(a.light);
      if (a.beamLength != null) t.beamLength = a.beamLength;
      if (a.supportHeight != null) t.supportHeight = a.supportHeight;
      if (a.topTransform) t.topTransform = cloneJson(a.topTransform);
      if (a.splinePoints) t.splinePoints = cloneJson(a.splinePoints);
      if (a.wire) {
        t.wire = {
          startPos: a.wire.startPos
            ? [round1(a.wire.startPos[0] - cx), round1(a.wire.startPos[1] - cy), round1(a.wire.startPos[2] - baseZ)]
            : [0, 0, 0],
          endPos: a.wire.endPos
            ? [round1(a.wire.endPos[0] - cx), round1(a.wire.endPos[1] - cy), round1(a.wire.endPos[2] - baseZ)]
            : [0, 0, 0],
        };
      }
      return t;
    });

    const cleanFolder = folderId && this.folders.some((f) => f.id === folderId) ? folderId : null;
    const now = Date.now();
    const item = {
      id: qbpUid("qbp"),
      name: String(name || "Quick Blueprint").trim() || "Quick Blueprint",
      folderId: cleanFolder,
      createdAt: now,
      updatedAt: now,
      actorCount: templates.length,
      sizeCm: [Math.round(maxX - minX), Math.round(maxY - minY), Math.round(maxZ - minZ)],
      actors: templates,
    };
    this.items.unshift(item);
    this.save();
    return item;
  }

  instantiateAt(qbp, anchorPos, yawDeg = 0, catalogByClass = null, nextIdFn = () => qbpUid("act"), posStep = 5) {
    if (!qbp || !Array.isArray(qbp.actors)) return [];
    const step = posStep > 0 ? posStep : 5;
    const ax = anchorPos?.[0] || 0;
    const ay = anchorPos?.[1] || 0;
    const az = Math.max(0, anchorPos?.[2] || 0);
    const rad = ((yawDeg || 0) * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);

    return qbp.actors.map((t) => {
      const [rx, ry] = rotateXY(t.relPos[0], t.relPos[1], c, s);
      const shortCls = (t.classPath || "").split(".").pop() || "";
      const bld = catalogByClass?.get(shortCls) || null;
      const act = {
        id: nextIdFn(),
        classPath: t.classPath,
        recipePath: t.recipePath,
        buildable: bld,
        pos: [snapNum(ax + rx, step), snapNum(ay + ry, step), Math.max(0, snapNum(az + t.relPos[2], step))],
        quat: yawDeg ? rotateQuatWorldZ(t.quat, yawDeg) : [...(t.quat || [0, 0, 0, 1])],
        scale: [...(t.scale || [1, 1, 1])],
        customization: t.customization ? cloneJson(t.customization) : { colorSlot: 0 },
        dirty: true,
      };
      if (t.sign) act.sign = cloneJson(t.sign);
      if (t.light) act.light = cloneJson(t.light);
      if (t.beamLength != null) act.beamLength = t.beamLength;
      if (t.supportHeight != null) act.supportHeight = t.supportHeight;
      if (t.topTransform) act.topTransform = cloneJson(t.topTransform);
      if (t.splinePoints) {
        act.splinePoints = t.splinePoints.map((pt) => {
          const [px, py] = rotateXY(pt.pos[0], pt.pos[1], c, s);
          const [axT, ayT] = rotateXY(pt.arriveTangent[0], pt.arriveTangent[1], c, s);
          const [lxT, lyT] = rotateXY(pt.leaveTangent[0], pt.leaveTangent[1], c, s);
          return {
            pos: [snapNum(px, step), snapNum(py, step), snapNum(pt.pos[2], step)],
            arriveTangent: [snapNum(axT, step), snapNum(ayT, step), snapNum(pt.arriveTangent[2], step)],
            leaveTangent: [snapNum(lxT, step), snapNum(lyT, step), snapNum(pt.leaveTangent[2], step)],
          };
        });
      }
      if (t.wire) {
        const [sx0, sy0] = rotateXY(t.wire.startPos[0], t.wire.startPos[1], c, s);
        const [ex0, ey0] = rotateXY(t.wire.endPos[0], t.wire.endPos[1], c, s);
        act.wire = {
          startPos: [snapNum(ax + sx0, step), snapNum(ay + sy0, step), Math.max(0, snapNum(az + t.wire.startPos[2], step))],
          endPos: [snapNum(ax + ex0, step), snapNum(ay + ey0, step), Math.max(0, snapNum(az + t.wire.endPos[2], step))],
        };
      }
      return act;
    });
  }

  createFolder(name, parentId = null) {
    const cleanName = String(name || "").trim();
    if (!cleanName) return null;
    const validParent = parentId && this.folders.some((f) => f.id === parentId) ? parentId : null;
    const folder = { id: qbpUid("fld"), name: cleanName, parentId: validParent, updatedAt: Date.now() };
    this.folders.push(folder);
    this.save();
    return folder;
  }

  renameFolder(folderId, newName) {
    const f = this.folders.find((x) => x.id === folderId);
    const clean = String(newName || "").trim();
    if (!f || !clean) return false;
    f.name = clean;
    f.updatedAt = Date.now();
    this.save();
    return true;
  }

  deleteFolder(folderId) {
    const idx = this.folders.findIndex((x) => x.id === folderId);
    if (idx < 0) return false;
    const target = this.folders[idx];
    const nextParent = target.parentId || null;
    for (const f of this.folders) {
      if (f.parentId === folderId) f.parentId = nextParent;
    }
    for (const it of this.items) {
      if (it.folderId === folderId) it.folderId = nextParent;
    }
    this.folders.splice(idx, 1);
    this.save();
    return true;
  }

  renameItem(id, newName) {
    const it = this.getItem(id);
    const clean = String(newName || "").trim();
    if (!it || !clean) return false;
    it.name = clean;
    it.updatedAt = Date.now();
    this.save();
    return true;
  }

  moveItem(id, folderId = null) {
    const it = this.getItem(id);
    if (!it) return false;
    it.folderId = folderId && this.folders.some((f) => f.id === folderId) ? folderId : null;
    it.updatedAt = Date.now();
    this.save();
    return true;
  }

  deleteItem(id) {
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  getFolderOptions() {
    const folderIds = new Set(this.folders.map((f) => f.id));
    const byParent = new Map();
    for (const f of this.folders) {
      const pid = f.parentId && folderIds.has(f.parentId) && f.parentId !== f.id ? f.parentId : null;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(f);
    }
    for (const arr of byParent.values()) arr.sort((a, b) => a.name.localeCompare(b.name));

    const out = [];
    const seen = new Set();
    const walk = (pid, depth) => {
      for (const f of byParent.get(pid) || []) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        out.push({ id: f.id, name: f.name, depth, label: `${"— ".repeat(depth)}${f.name}` });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }

  getTree() {
    const folderIds = new Set(this.folders.map((f) => f.id));
    const foldersByParent = new Map();
    for (const f of this.folders) {
      const pid = f.parentId && folderIds.has(f.parentId) && f.parentId !== f.id ? f.parentId : null;
      if (!foldersByParent.has(pid)) foldersByParent.set(pid, []);
      foldersByParent.get(pid).push(f);
    }
    for (const arr of foldersByParent.values()) arr.sort((a, b) => a.name.localeCompare(b.name));

    const itemsByFolder = new Map();
    for (const it of this.items) {
      const fid = it.folderId && folderIds.has(it.folderId) ? it.folderId : null;
      if (!itemsByFolder.has(fid)) itemsByFolder.set(fid, []);
      itemsByFolder.get(fid).push(it);
    }

    const seen = new Set();
    const buildNode = (f) => {
      seen.add(f.id);
      const children = (foldersByParent.get(f.id) || []).filter((c) => !seen.has(c.id)).map(buildNode);
      const items = itemsByFolder.get(f.id) || [];
      const totalItems = items.length + children.reduce((s, c) => s + c.totalItems, 0);
      return { folder: f, children, items, totalItems };
    };

    return {
      rootItems: itemsByFolder.get(null) || [],
      folders: (foldersByParent.get(null) || []).map(buildNode),
    };
  }

  exportSyncPayload() {
    return {
      version: 1,
      updatedAt: this.updatedAt || Date.now(),
      folders: cloneJson(this.folders) || [],
      items: cloneJson(this.items) || [],
    };
  }

  mergeFromRemote(remotePayload) {
    const remoteFolders = Array.isArray(remotePayload?.folders) ? remotePayload.folders : [];
    const remoteItems = Array.isArray(remotePayload?.items) ? remotePayload.items : [];
    const localFolderMap = new Map(this.folders.map((f) => [f.id, f]));
    const localItemMap = new Map(this.items.map((it) => [it.id, it]));
    const remoteFolderMap = new Map();
    const remoteItemMap = new Map();

    let addedFolders = 0;
    let addedItems = 0;
    let updatedItems = 0;
    let changed = false;

    for (const rf of remoteFolders) {
      if (!rf || !rf.id || !rf.name) continue;
      const fid = String(rf.id);
      const norm = {
        id: fid,
        name: String(rf.name).trim() || "Folder",
        parentId: rf.parentId ? String(rf.parentId) : null,
        updatedAt: Number(rf.updatedAt) || 0,
      };
      remoteFolderMap.set(fid, norm);
      const lf = localFolderMap.get(fid);
      if (!lf) {
        this.folders.push(norm);
        localFolderMap.set(fid, norm);
        addedFolders++;
        changed = true;
      } else {
        const rTs = Number(rf.updatedAt) || Number(remotePayload?.updatedAt) || 0;
        const lTs = Number(lf.updatedAt) || 0;
        if (rTs > lTs && (lf.name !== norm.name || (lf.parentId || null) !== (norm.parentId || null))) {
          lf.name = norm.name;
          lf.parentId = norm.parentId;
          lf.updatedAt = rTs;
          changed = true;
        }
      }
    }

    for (const rit of remoteItems) {
      if (!rit || !rit.id || !Array.isArray(rit.actors)) continue;
      const iid = String(rit.id);
      remoteItemMap.set(iid, rit);
      const lit = localItemMap.get(iid);
      const rTs = Number(rit.updatedAt) || Number(rit.createdAt) || Number(remotePayload?.updatedAt) || 0;
      if (!lit) {
        const cloned = cloneJson(rit);
        cloned.id = iid;
        cloned.folderId = cloned.folderId ? String(cloned.folderId) : null;
        this.items.push(cloned);
        localItemMap.set(iid, cloned);
        addedItems++;
        changed = true;
      } else {
        const lTs = Number(lit.updatedAt) || Number(lit.createdAt) || 0;
        if (rTs > lTs) {
          const idx = this.items.findIndex((x) => x.id === iid);
          if (idx >= 0) {
            const cloned = cloneJson(rit);
            cloned.id = iid;
            cloned.folderId = cloned.folderId ? String(cloned.folderId) : null;
            this.items[idx] = cloned;
            localItemMap.set(iid, cloned);
            updatedItems++;
            changed = true;
          }
        }
      }
    }

    let needsPush = !remotePayload;
    if (!needsPush) {
      for (const lf of this.folders) {
        const rf = remoteFolderMap.get(lf.id);
        if (!rf || (Number(lf.updatedAt) || 0) > (Number(rf.updatedAt) || 0)) {
          needsPush = true;
          break;
        }
      }
    }
    if (!needsPush) {
      for (const lit of this.items) {
        const rit = remoteItemMap.get(lit.id);
        const lTs = Number(lit.updatedAt) || Number(lit.createdAt) || 0;
        const rTs = rit ? (Number(rit.updatedAt) || Number(rit.createdAt) || 0) : -1;
        if (!rit || lTs > rTs) {
          needsPush = true;
          break;
        }
      }
    }

    if (changed) {
      this.updatedAt = Math.max(this.updatedAt || 0, Number(remotePayload?.updatedAt) || 0, Date.now());
      this.save({ silent: true });
    }
    return { addedFolders, addedItems, updatedItems, changed, needsPush };
  }

  exportJson() {
    return JSON.stringify(
      { version: 1, updatedAt: this.updatedAt, folders: this.folders, items: this.items },
      null,
      2,
    );
  }

  importJson(rawStr) {
    const parsed = JSON.parse(rawStr);
    if (!parsed || !Array.isArray(parsed.items)) throw new Error("Invalid Quick Blueprint JSON");
    const folderIdMap = new Map();
    const rawFolders = Array.isArray(parsed.folders) ? parsed.folders : [];
    for (const f of rawFolders) {
      if (!f || !f.id || !f.name) continue;
      folderIdMap.set(String(f.id), qbpUid("fld"));
    }
    let addedFolders = 0;
    for (const f of rawFolders) {
      const newId = folderIdMap.get(String(f.id));
      if (!newId) continue;
      const newPid = f.parentId ? (folderIdMap.get(String(f.parentId)) || null) : null;
      this.folders.push({ id: newId, name: String(f.name).trim() || "Folder", parentId: newPid });
      addedFolders++;
    }
    let addedItems = 0;
    for (const it of parsed.items) {
      if (!it || !Array.isArray(it.actors) || it.actors.length === 0) continue;
      const mappedFid = it.folderId ? (folderIdMap.get(String(it.folderId)) || null) : null;
      this.items.unshift({
        ...it,
        id: qbpUid("qbp"),
        folderId: mappedFid,
        name: String(it.name || "Quick Blueprint").trim() || "Quick Blueprint",
        actorCount: it.actors.length,
      });
      addedItems++;
    }
    this.save();
    return { addedFolders, addedItems };
  }
}
