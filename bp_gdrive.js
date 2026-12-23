// Google Drive Cloud Sync Client & Apps Script Bridge Template (public/bp_gdrive.js)

export const GDRIVE_CFG_KEY = "bp_gdrive_cfg_v1";

export function bytesToBase64(bytes) {
  const u8 =
    bytes instanceof Uint8Array
      ? bytes
      : bytes instanceof ArrayBuffer
        ? new Uint8Array(bytes)
        : new Uint8Array(bytes || []);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToUint8Array(b64) {
  if (!b64) return new Uint8Array(0);
  const bin = atob(String(b64).replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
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

export function encodeSetupHash({ url, pin = "" }) {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl) return "";
  const payload = JSON.stringify({ u: cleanUrl, p: String(pin || "") });
  return `#gdrive=${toBase64UrlUtf8(payload)}`;
}

export function parseSetupHash(hashStr) {
  const raw = String(hashStr || "");
  const idx = raw.indexOf("gdrive=");
  if (idx < 0) return null;
  let token = raw.slice(idx + 7);
  const ampIdx = token.indexOf("&");
  if (ampIdx >= 0) token = token.slice(0, ampIdx);
  token = token.trim();
  if (!token) return null;
  try {
    const json = JSON.parse(fromBase64UrlUtf8(token));
    const url = typeof json?.u === "string" ? json.u.trim() : "";
    if (!/^https:\/\/[^\s]+/i.test(url)) return null;
    const pin = typeof json?.p === "string" ? json.p : "";
    return { url, pin };
  } catch {
    return null;
  }
}

export function findFolderInTree(node, folderId) {
  if (!node || !folderId) return null;
  if (node.id === folderId) return node;
  for (const sub of node.folders || []) {
    const hit = findFolderInTree(sub, folderId);
    if (hit) return hit;
  }
  return null;
}

export function getFolderBreadcrumb(node, folderId) {
  if (!node) return [];
  if (node.id === folderId) return [{ id: node.id, name: node.name }];
  for (const sub of node.folders || []) {
    const tail = getFolderBreadcrumb(sub, folderId);
    if (tail.length > 0) return [{ id: node.id, name: node.name }, ...tail];
  }
  return [];
}

export function generateAppsScriptTemplate(
  rootFolderId = "PASTE_YOUR_FOLDER_ID_HERE",
  pin = "CHANGE_ME_PIN",
) {
  const folderLiteral = JSON.stringify(String(rootFolderId || "PASTE_YOUR_FOLDER_ID_HERE").trim());
  const pinLiteral = JSON.stringify(String(pin ?? ""));

  return `// Google Apps Script Bridge for 3D Blueprint Studio
// Paste into https://script.google.com -> Deploy -> Web app
// Execute as: Me | Who has access: Anyone

const ROOT_FOLDER_ID = ${folderLiteral};
const ACCESS_PIN = ${pinLiteral};
const QBP_FILENAME = "quick_blueprints.json";

function doGet() {
  return jsonOut({ ok: true, service: "Blueprint Studio Drive Bridge", version: 1 });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const req = JSON.parse(raw);

    if (ACCESS_PIN && String(req.pin || "") !== ACCESS_PIN) {
      return jsonOut({ ok: false, error: "Invalid Access PIN" });
    }
    if (!ROOT_FOLDER_ID || ROOT_FOLDER_ID === "PASTE_YOUR_FOLDER_ID_HERE") {
      return jsonOut({ ok: false, error: "ROOT_FOLDER_ID is not set in Apps Script" });
    }

    const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
    const protoFolder = getOrCreateSubfolder(root, "Prototypes");
    const univFolder = getOrCreateSubfolder(root, "Universal Blueprints");
    const action = String(req.action || "");

    if (action === "ping") {
      return jsonOut({
        ok: true,
        rootId: root.getId(),
        rootName: root.getName(),
        prototypesId: protoFolder.getId(),
        universalId: univFolder.getId(),
      });
    }

    if (action === "tree") {
      const qbpFiles = findFilesByName(root, QBP_FILENAME);
      const qbpFile = qbpFiles.length
        ? { id: qbpFiles[0].getId(), updated: qbpFiles[0].getLastUpdated().toISOString() }
        : null;
      return jsonOut({
        ok: true,
        rootId: root.getId(),
        prototypes: buildFolderNode(protoFolder, 0, 5),
        universal: buildFolderNode(univFolder, 0, 5),
        qbpFile,
      });
    }

    if (action === "load_bp") {
      const sbpId = String(req.sbpId || "");
      if (!sbpId) throw new Error("Missing sbpId");
      const sbpFile = DriveApp.getFileById(sbpId);
      if (!isFileInsideRoot(sbpFile, ROOT_FOLDER_ID)) {
        throw new Error("File is outside Blueprint Studio folder");
      }
      const sbpB64 = Utilities.base64Encode(sbpFile.getBlob().getBytes());
      let cfgB64 = "";
      if (req.cfgId) {
        const cfgFile = DriveApp.getFileById(String(req.cfgId));
        if (isFileInsideRoot(cfgFile, ROOT_FOLDER_ID)) {
          cfgB64 = Utilities.base64Encode(cfgFile.getBlob().getBytes());
        }
      }
      return jsonOut({
        ok: true,
        name: sbpFile.getName().replace(/\\.sbp$/i, ""),
        sbpB64,
        cfgB64,
      });
    }

    if (action === "save_bp") {
      const folderId = String(req.folderId || protoFolder.getId());
      const targetFolder = DriveApp.getFolderById(folderId);
      if (!isFolderInsideRoot(targetFolder, ROOT_FOLDER_ID)) {
        throw new Error("Target folder is outside Blueprint Studio folder");
      }
      const safeName =
        String(req.name || "New Blueprint")
          .replace(/[\\\\/:*?"<>|]/g, "_")
          .trim() || "New Blueprint";
      if (!req.sbpB64) throw new Error("Missing sbpB64 payload");

      const sbpFile = writeBinaryFile(targetFolder, safeName + ".sbp", String(req.sbpB64));
      let cfgFile = null;
      if (req.cfgB64) {
        cfgFile = writeBinaryFile(targetFolder, safeName + ".sbpcfg", String(req.cfgB64));
      }
      return jsonOut({
        ok: true,
        name: safeName,
        sbpId: sbpFile.getId(),
        cfgId: cfgFile ? cfgFile.getId() : null,
      });
    }

    if (action === "mkdir") {
      const parentId = String(req.parentId || protoFolder.getId());
      const parent = DriveApp.getFolderById(parentId);
      if (!isFolderInsideRoot(parent, ROOT_FOLDER_ID)) {
        throw new Error("Parent folder is outside Blueprint Studio folder");
      }
      const cleanName = String(req.name || "").replace(/[\\\\/:*?"<>|]/g, "_").trim();
      if (!cleanName) throw new Error("Folder name cannot be empty");
      const sub = getOrCreateSubfolder(parent, cleanName);
      return jsonOut({ ok: true, folder: { id: sub.getId(), name: sub.getName() } });
    }

    if (action === "delete_bp") {
      const sbpId = String(req.sbpId || "");
      if (!sbpId) throw new Error("Missing sbpId");
      const sbpFile = DriveApp.getFileById(sbpId);
      if (!isFileInsideRoot(sbpFile, ROOT_FOLDER_ID)) {
        throw new Error("File is outside Blueprint Studio folder");
      }
      sbpFile.setTrashed(true);
      if (req.cfgId) {
        const cfgFile = DriveApp.getFileById(String(req.cfgId));
        if (isFileInsideRoot(cfgFile, ROOT_FOLDER_ID)) {
          cfgFile.setTrashed(true);
        }
      }
      return jsonOut({ ok: true });
    }

    if (action === "delete_folder") {
      const folderId = String(req.folderId || "");
      if (
        !folderId ||
        folderId === ROOT_FOLDER_ID ||
        folderId === protoFolder.getId() ||
        folderId === univFolder.getId()
      ) {
        throw new Error("Cannot delete protected root sections");
      }
      const folder = DriveApp.getFolderById(folderId);
      if (!isFolderInsideRoot(folder, ROOT_FOLDER_ID)) {
        throw new Error("Folder is outside Blueprint Studio folder");
      }
      folder.setTrashed(true);
      return jsonOut({ ok: true });
    }

    if (action === "load_quick_bps") {
      const existing = findFilesByName(root, QBP_FILENAME);
      if (!existing.length) {
        return jsonOut({ ok: true, data: null, updated: null });
      }
      const f = existing[0];
      const txt = f.getBlob().getDataAsString("UTF-8");
      const data = txt ? JSON.parse(txt) : null;
      return jsonOut({ ok: true, data, updated: f.getLastUpdated().toISOString() });
    }

    if (action === "save_quick_bps") {
      const jsonStr = JSON.stringify(req.data || { version: 1, folders: [], items: [] }, null, 2);
      const blob = Utilities.newBlob(jsonStr, "application/json", QBP_FILENAME);
      const oldFiles = findFilesByName(root, QBP_FILENAME);
      const created = root.createFile(blob);
      for (let i = 0; i < oldFiles.length; i++) {
        oldFiles[i].setTrashed(true);
      }
      return jsonOut({ ok: true, updated: created.getLastUpdated().toISOString() });
    }

    return jsonOut({ ok: false, error: "Unknown action: " + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function getOrCreateSubfolder(parent, name) {
  const it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) return f;
  }
  return parent.createFolder(name);
}

function findFilesByName(folder, fileName) {
  const out = [];
  const it = folder.getFilesByName(fileName);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) out.push(f);
  }
  return out;
}

function writeBinaryFile(folder, fileName, b64) {
  const bytes = Utilities.base64Decode(b64);
  const blob = Utilities.newBlob(bytes, "application/octet-stream", fileName);
  const prev = findFilesByName(folder, fileName);
  const created = folder.createFile(blob);
  for (let i = 0; i < prev.length; i++) {
    prev[i].setTrashed(true);
  }
  return created;
}

function isFolderInsideRoot(folder, rootId) {
  const seen = {};
  const queue = [folder];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) continue;
    const cid = cur.getId();
    if (cid === rootId) return true;
    if (seen[cid]) continue;
    seen[cid] = true;
    const parents = cur.getParents();
    while (parents.hasNext()) {
      queue.push(parents.next());
    }
  }
  return false;
}

function isFileInsideRoot(file, rootId) {
  const parents = file.getParents();
  while (parents.hasNext()) {
    if (isFolderInsideRoot(parents.next(), rootId)) return true;
  }
  return false;
}

function buildFolderNode(folder, depth, maxDepth) {
  const sbpList = [];
  const cfgMap = {};
  const fit = folder.getFiles();
  while (fit.hasNext()) {
    const f = fit.next();
    if (f.isTrashed()) continue;
    const nm = f.getName();
    if (/\\.sbpcfg$/i.test(nm)) {
      const base = nm.replace(/\\.sbpcfg$/i, "").toLowerCase();
      cfgMap[base] = f.getId();
    } else if (/\\.sbp$/i.test(nm)) {
      const base = nm.replace(/\\.sbp$/i, "");
      sbpList.push({
        name: nm,
        baseName: base,
        sbpId: f.getId(),
        cfgId: null,
        size: f.getSize(),
        updated: f.getLastUpdated().toISOString(),
      });
    }
  }
  for (let i = 0; i < sbpList.length; i++) {
    const k = sbpList[i].baseName.toLowerCase();
    if (cfgMap[k]) sbpList[i].cfgId = cfgMap[k];
  }
  sbpList.sort(function (a, b) {
    return a.name.localeCompare(b.name);
  });

  const subFolders = [];
  if (depth < maxDepth) {
    const sit = folder.getFolders();
    while (sit.hasNext()) {
      const sf = sit.next();
      if (!sf.isTrashed()) {
        subFolders.push(buildFolderNode(sf, depth + 1, maxDepth));
      }
    }
    subFolders.sort(function (a, b) {
      return a.name.localeCompare(b.name);
    });
  }

  return {
    id: folder.getId(),
    name: folder.getName(),
    folders: subFolders,
    files: sbpList,
  };
}`;
}

export class GDriveClient {
  constructor() {
    this.url = "";
    this.pin = "";
    this.autoSyncQbp = true;
    this.loadConfig();
  }

  loadConfig() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(GDRIVE_CFG_KEY) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed?.url === "string") this.url = parsed.url.trim();
      if (typeof parsed?.pin === "string") this.pin = parsed.pin;
      if (typeof parsed?.autoSyncQbp === "boolean") this.autoSyncQbp = parsed.autoSyncQbp;
    } catch { }
  }

  saveConfig() {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(
        GDRIVE_CFG_KEY,
        JSON.stringify({
          url: this.url,
          pin: this.pin,
          autoSyncQbp: this.autoSyncQbp,
        }),
      );
    } catch { }
  }

  isConfigured() {
    return Boolean(this.url && /^https?:\/\/[^\s]+/i.test(this.url));
  }

  configure({ url, pin, autoSyncQbp } = {}) {
    if (url !== undefined) this.url = String(url || "").trim();
    if (pin !== undefined) this.pin = String(pin ?? "");
    if (autoSyncQbp !== undefined) this.autoSyncQbp = Boolean(autoSyncQbp);
    this.saveConfig();
  }

  disconnect() {
    this.url = "";
    this.pin = "";
    this.saveConfig();
  }

  async call(action, payload = {}) {
    if (!this.isConfigured()) {
      throw new Error("Google Drive bridge is not configured");
    }
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ pin: this.pin || "", action, ...payload }),
      redirect: "follow",
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Drive bridge HTTP ${res.status}`);
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      if (/<!doctype|<html/i.test(text)) {
        throw new Error(
          "Bridge returned HTML instead of JSON — check Apps Script Web App 'Who has access: Anyone'",
        );
      }
      throw new Error("Bridge returned invalid JSON response");
    }
    if (!json || json.ok === false) {
      throw new Error(json?.error || "Drive bridge returned an error");
    }
    return json;
  }

  ping() {
    return this.call("ping");
  }

  fetchTree() {
    return this.call("tree");
  }

  async loadBlueprint(sbpId, cfgId = null) {
    const res = await this.call("load_bp", { sbpId, cfgId: cfgId || null });
    return {
      name: res.name || "Blueprint",
      sbpBytes: base64ToUint8Array(res.sbpB64),
      cfgBytes: res.cfgB64 ? base64ToUint8Array(res.cfgB64) : null,
    };
  }

  saveBlueprint(folderId, name, sbpBytes, cfgBytes = null) {
    return this.call("save_bp", {
      folderId,
      name,
      sbpB64: bytesToBase64(sbpBytes),
      cfgB64: cfgBytes ? bytesToBase64(cfgBytes) : null,
    });
  }

  createFolder(parentId, name) {
    return this.call("mkdir", { parentId, name });
  }

  deleteBlueprint(sbpId, cfgId = null) {
    return this.call("delete_bp", { sbpId, cfgId: cfgId || null });
  }

  deleteFolder(folderId) {
    return this.call("delete_folder", { folderId });
  }

  loadQuickBps() {
    return this.call("load_quick_bps");
  }

  saveQuickBps(payload) {
    return this.call("save_quick_bps", { data: payload });
  }
}
