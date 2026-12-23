// Private GitHub Repo Cloud Sync Client (public/bp_github.js)

import { bytesToBase64, base64ToUint8Array } from "./bp_gdrive.js?v=20261223_1128";

export const GITHUB_CFG_KEY = "bp_github_cfg_v1";

export function normalizeRepoInput(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/^https?:\/\/(?:www\.)?github\.com\//i, "");
  s = s.replace(/^github\.com\//i, "");
  s = s.replace(/\/(?:tree|blob)\/.*$/i, "");
  s = s.replace(/^\/+|\/+$/g, "");
  s = s.replace(/\.git$/i, "");
  s = s.replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s)) return "";
  return s;
}

export function normalizeBasePath(raw) {
  let s = String(raw || "").trim().replace(/\\/g, "/");
  s = s.replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
  if (!s) return "";
  const parts = s.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) return "";
  return parts.join("/");
}

export function encodeGitPath(path) {
  return String(path || "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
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

export function encodeGitHubSetupHash({ repo, token, branch = "", basePath = "" }) {
  const cleanRepo = normalizeRepoInput(repo);
  const cleanToken = String(token || "").trim();
  if (!cleanRepo || !cleanToken) return "";
  const obj = { r: cleanRepo, t: cleanToken };
  const cleanBranch = String(branch || "").trim();
  const cleanBase = normalizeBasePath(basePath);
  if (cleanBranch) obj.b = cleanBranch;
  if (cleanBase) obj.p = cleanBase;
  return `#ghsync=${toBase64UrlUtf8(JSON.stringify(obj))}`;
}

export function consumeGitHubSetupHash() {
  if (typeof window === "undefined") return null;
  const parsed = parseGitHubSetupHash(window.location.hash);
  if (!parsed) return null;
  try {
    const client = new GitHubSyncClient();
    client.configure({ ...parsed, autoSyncQbp: true });
    window.history?.replaceState(null, "", window.location.pathname + window.location.search);
  } catch { }
  return parsed;
}

export function parseGitHubSetupHash(hashStr) {
  const raw = String(hashStr || "");
  const idx = raw.indexOf("ghsync=");
  if (idx < 0) return null;
  let tokenStr = raw.slice(idx + 7);
  const ampIdx = tokenStr.indexOf("&");
  if (ampIdx >= 0) tokenStr = tokenStr.slice(0, ampIdx);
  tokenStr = tokenStr.trim();
  if (!tokenStr) return null;
  try {
    const json = JSON.parse(fromBase64UrlUtf8(tokenStr));
    const repo = normalizeRepoInput(json?.r);
    const token = typeof json?.t === "string" ? json.t.trim() : "";
    if (!repo || !token) return null;
    const branch = typeof json?.b === "string" ? json.b.trim() : "";
    const basePath = normalizeBasePath(json?.p);
    return { repo, token, branch, basePath };
  } catch {
    return null;
  }
}

function joinPath(...parts) {
  return parts.map((p) => String(p || "").replace(/^\/+|\/+$/g, "")).filter(Boolean).join("/");
}

function sanitizeSegment(name, fallback = "New Blueprint") {
  const cleaned = String(name || "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();
  return cleaned || fallback;
}

function buildSectionTree(sectionPath, sectionName, entries, maxDepth = 5) {
  const prefix = sectionPath ? `${sectionPath}/` : "";
  const rootNode = {
    id: sectionPath,
    name: sectionName,
    folders: [],
    files: [],
    _folderMap: new Map(),
    _cfgMap: new Map(),
  };

  function ensureFolderChain(relParts) {
    let cur = rootNode;
    const limit = Math.min(relParts.length, maxDepth);
    for (let i = 0; i < limit; i++) {
      const seg = relParts[i];
      if (!cur._folderMap.has(seg)) {
        const subId = joinPath(cur.id, seg);
        const node = {
          id: subId,
          name: seg,
          folders: [],
          files: [],
          _folderMap: new Map(),
          _cfgMap: new Map(),
        };
        cur._folderMap.set(seg, node);
        cur.folders.push(node);
      }
      cur = cur._folderMap.get(seg);
    }
    return { node: cur, truncated: relParts.length > maxDepth };
  }

  for (const entry of entries || []) {
    const p = String(entry?.path || "");
    if (!p) continue;
    if (prefix) {
      if (!p.startsWith(prefix)) continue;
    }
    const rel = prefix ? p.slice(prefix.length) : p;
    if (!rel) continue;
    const parts = rel.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    if (entry.type === "tree") {
      ensureFolderChain(parts);
      continue;
    }

    if (entry.type !== "blob") continue;
    const fileName = parts[parts.length - 1];
    const dirParts = parts.slice(0, -1);
    const { node: targetFolder, truncated } = ensureFolderChain(dirParts);
    if (truncated) continue;

    if (/\.sbpcfg$/i.test(fileName)) {
      const baseKey = fileName.replace(/\.sbpcfg$/i, "").toLowerCase();
      targetFolder._cfgMap.set(baseKey, p);
    } else if (/\.sbp$/i.test(fileName)) {
      const baseName = fileName.replace(/\.sbp$/i, "");
      targetFolder.files.push({
        name: fileName,
        baseName,
        sbpId: p,
        cfgId: null,
        size: entry.size || 0,
        updated: null,
      });
    }
  }

  function finalize(node) {
    for (const f of node.files) {
      const cfgPath = node._cfgMap.get(f.baseName.toLowerCase());
      if (cfgPath) f.cfgId = cfgPath;
    }
    node.files.sort((a, b) => a.name.localeCompare(b.name));
    node.folders.sort((a, b) => a.name.localeCompare(b.name));
    for (const sub of node.folders) {
      finalize(sub);
    }
    delete node._folderMap;
    delete node._cfgMap;
    return node;
  }

  return finalize(rootNode);
}

export class GitHubSyncClient {
  constructor() {
    this.repo = "";
    this.token = "";
    this.branch = "";
    this.resolvedBranch = "main";
    this.basePath = "";
    this.autoSyncQbp = true;
    this.isPrivate = null;
    this.shaCache = new Map();
    this.loadConfig();
  }

  loadConfig() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(GITHUB_CFG_KEY) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed?.repo === "string") this.repo = normalizeRepoInput(parsed.repo);
      if (typeof parsed?.token === "string") this.token = parsed.token.trim();
      if (typeof parsed?.branch === "string") this.branch = parsed.branch.trim();
      if (typeof parsed?.basePath === "string") this.basePath = normalizeBasePath(parsed.basePath);
      if (typeof parsed?.autoSyncQbp === "boolean") this.autoSyncQbp = parsed.autoSyncQbp;
      if (this.branch) this.resolvedBranch = this.branch;
    } catch { }
  }

  saveConfig() {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(
        GITHUB_CFG_KEY,
        JSON.stringify({
          repo: this.repo,
          token: this.token,
          branch: this.branch,
          basePath: this.basePath,
          autoSyncQbp: this.autoSyncQbp,
        }),
      );
    } catch { }
  }

  isConfigured() {
    return Boolean(normalizeRepoInput(this.repo) && this.token.trim());
  }

  configure({ repo, token, branch, basePath, autoSyncQbp } = {}) {
    if (repo !== undefined) this.repo = normalizeRepoInput(repo);
    if (token !== undefined) this.token = String(token ?? "").trim();
    if (branch !== undefined) {
      this.branch = String(branch ?? "").trim();
      this.resolvedBranch = this.branch || "main";
    }
    if (basePath !== undefined) this.basePath = normalizeBasePath(basePath);
    if (autoSyncQbp !== undefined) this.autoSyncQbp = Boolean(autoSyncQbp);
    this.shaCache.clear();
    this.saveConfig();
  }

  disconnect() {
    this.repo = "";
    this.token = "";
    this.branch = "";
    this.resolvedBranch = "main";
    this.basePath = "";
    this.isPrivate = null;
    this.shaCache.clear();
    this.saveConfig();
    try {
      navigator.credentials?.preventSilentAccess?.().catch(() => {});
    } catch { }
  }

  buildPairingUrl(pathname = typeof window !== "undefined" ? window.location.pathname : "/") {
    if (!this.isConfigured() || typeof window === "undefined") return "";
    const hash = encodeGitHubSetupHash({
      repo: this.repo,
      token: this.token,
      branch: this.branch,
      basePath: this.basePath,
    });
    return hash ? `${window.location.origin}${pathname}${hash}` : "";
  }

  async saveBrowserCredential() {
    if (
      !this.isConfigured() ||
      typeof window === "undefined" ||
      !("PasswordCredential" in window) ||
      !navigator.credentials?.store
    ) {
      return false;
    }
    try {
      const cred = new window.PasswordCredential({
        id: this.repo,
        name: "FactorySim Vault",
        password: this.token,
      });
      await navigator.credentials.store(cred);
      return true;
    } catch {
      return false;
    }
  }

  async tryAutoLoginFromCredential() {
    if (this.isConfigured()) return false;
    if (typeof navigator === "undefined" || !navigator.credentials?.get) return false;
    try {
      const cred = await navigator.credentials.get({ password: true, mediation: "silent" });
      if (cred && cred.type === "password") {
        const repo = normalizeRepoInput(cred.id);
        const token = typeof cred.password === "string" ? cred.password.trim() : "";
        if (repo && token) {
          this.configure({ repo, token });
          return true;
        }
      }
    } catch { }
    return false;
  }

  getSectionPaths() {
    return {
      rootId: this.basePath || "",
      protoPath: joinPath(this.basePath, "Prototypes"),
      univPath: joinPath(this.basePath, "Universal Blueprints"),
      qbpPath: joinPath(this.basePath, "quick_blueprints.json"),
    };
  }

  _getOwnerAndRepo() {
    const norm = normalizeRepoInput(this.repo);
    if (!norm) throw new Error("GitHub repository is not configured (expected owner/repo)");
    const [owner, repoName] = norm.split("/");
    return { owner, repoName };
  }

  async apiFetch(endpoint, { method = "GET", body = null, allow404 = false, allow409 = false } = {}) {
    if (!this.isConfigured()) {
      throw new Error("GitHub Cloud Sync is not configured");
    }
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.token.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const init = {
      method,
      headers,
      cache: "no-store",
    };
    if (body !== null && body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    const res = await fetch(`https://api.github.com${endpoint}`, init);
    if (allow404 && res.status === 404) return { _notFound: true, status: 404 };
    if (allow409 && res.status === 409) return { _conflict: true, status: 409 };

    const text = await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error(
          "GitHub authentication failed (401) — check that your Fine-Grained Token is valid and not expired.",
        );
      }
      if (res.status === 403) {
        throw new Error(
          "GitHub permission denied (403) — ensure your Fine-Grained Token has 'Contents: Read and write' on this repository.",
        );
      }
      if (res.status === 404) {
        throw new Error(
          "Repository or path not found (404) — check owner/repo spelling and that your token is granted access to this repo.",
        );
      }
      const msg = json?.message ? `: ${json.message}` : "";
      const err = new Error(`GitHub API HTTP ${res.status}${msg}`);
      err.status = res.status;
      throw err;
    }

    return json;
  }

  async ping() {
    const { owner, repoName } = this._getOwnerAndRepo();
    const data = await this.apiFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`);
    this.resolvedBranch = this.branch.trim() || data.default_branch || "main";
    this.isPrivate = Boolean(data.private);
    const { protoPath, univPath } = this.getSectionPaths();
    return {
      ok: true,
      rootId: this.basePath || "",
      rootName: data.full_name || `${owner}/${repoName}`,
      branch: this.resolvedBranch,
      isPrivate: this.isPrivate,
      prototypesId: protoPath,
      universalId: univPath,
    };
  }

  async fetchTree() {
    const { owner, repoName } = this._getOwnerAndRepo();
    const { rootId, protoPath, univPath, qbpPath } = this.getSectionPaths();
    const branchRes = await this.apiFetch(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/branches/${encodeURIComponent(this.resolvedBranch)}`,
      { allow404: true, allow409: true },
    );

    if (branchRes?._notFound || branchRes?._conflict) {
      this.shaCache.clear();
      return {
        ok: true,
        rootId,
        prototypes: { id: protoPath, name: "Prototypes", folders: [], files: [] },
        universal: { id: univPath, name: "Universal Blueprints", folders: [], files: [] },
        qbpFile: null,
        emptyRepo: true,
      };
    }

    const treeSha = branchRes?.commit?.commit?.tree?.sha || branchRes?.commit?.sha;
    if (!treeSha) {
      this.shaCache.clear();
      return {
        ok: true,
        rootId,
        prototypes: { id: protoPath, name: "Prototypes", folders: [], files: [] },
        universal: { id: univPath, name: "Universal Blueprints", folders: [], files: [] },
        qbpFile: null,
        emptyRepo: true,
      };
    }

    const treeData = await this.apiFetch(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
      { allow404: true, allow409: true },
    );

    if (treeData?._notFound || treeData?._conflict) {
      this.shaCache.clear();
      return {
        ok: true,
        rootId,
        prototypes: { id: protoPath, name: "Prototypes", folders: [], files: [] },
        universal: { id: univPath, name: "Universal Blueprints", folders: [], files: [] },
        qbpFile: null,
        emptyRepo: true,
      };
    }

    const entries = Array.isArray(treeData?.tree) ? treeData.tree : [];
    this.shaCache.clear();
    for (const e of entries) {
      if (e?.type === "blob" && e?.path && e?.sha) {
        this.shaCache.set(e.path, e.sha);
      }
    }

    const qbpSha = this.shaCache.get(qbpPath) || null;
    return {
      ok: true,
      rootId,
      prototypes: buildSectionTree(protoPath, "Prototypes", entries, 5),
      universal: buildSectionTree(univPath, "Universal Blueprints", entries, 5),
      qbpFile: qbpSha ? { id: qbpPath, sha: qbpSha } : null,
    };
  }

  async readBlobBytes(repoPath) {
    const { owner, repoName } = this._getOwnerAndRepo();
    let sha = this.shaCache.get(repoPath) || null;
    if (!sha) {
      const meta = await this.apiFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/${encodeGitPath(repoPath)}?ref=${encodeURIComponent(this.resolvedBranch)}`,
        { allow404: true },
      );
      if (!meta || meta._notFound) return null;
      if (meta.sha) this.shaCache.set(repoPath, meta.sha);
      if (typeof meta.content === "string" && meta.encoding === "base64") {
        return base64ToUint8Array(meta.content);
      }
      sha = meta.sha || null;
    }
    if (!sha) return null;
    const blob = await this.apiFetch(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/blobs/${encodeURIComponent(sha)}`,
    );
    return base64ToUint8Array(blob?.content || "");
  }

  async loadBlueprint(sbpPath, cfgPath = null) {
    if (!sbpPath) throw new Error("Missing blueprint path");
    const sbpBytes = await this.readBlobBytes(sbpPath);
    if (!sbpBytes) throw new Error("Blueprint file not found in repository");
    const cfgBytes = cfgPath ? await this.readBlobBytes(cfgPath) : null;
    const fileName = String(sbpPath).split("/").pop() || "Blueprint";
    return {
      name: fileName.replace(/\.sbp$/i, ""),
      sbpBytes,
      cfgBytes,
    };
  }

  async getFileSha(repoPath) {
    const { owner, repoName } = this._getOwnerAndRepo();
    const res = await this.apiFetch(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/${encodeGitPath(repoPath)}?ref=${encodeURIComponent(this.resolvedBranch)}`,
      { allow404: true },
    );
    if (!res || res._notFound) {
      this.shaCache.delete(repoPath);
      return null;
    }
    if (res.sha) this.shaCache.set(repoPath, res.sha);
    return res.sha || null;
  }

  async putFile(repoPath, bytes, message) {
    const { owner, repoName } = this._getOwnerAndRepo();
    const content = bytesToBase64(bytes);
    const endpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/${encodeGitPath(repoPath)}`;

    const attempt = async (sha) => {
      const body = {
        message: message || `Update ${repoPath}`,
        content,
        branch: this.resolvedBranch,
      };
      if (sha) body.sha = sha;
      return this.apiFetch(endpoint, { method: "PUT", body });
    };

    let sha = this.shaCache.has(repoPath) ? this.shaCache.get(repoPath) : await this.getFileSha(repoPath);
    let res;
    try {
      res = await attempt(sha);
    } catch (err) {
      if (err?.status === 409 || err?.status === 422) {
        sha = await this.getFileSha(repoPath);
        res = await attempt(sha);
      } else {
        throw err;
      }
    }

    if (res?.content?.sha) {
      this.shaCache.set(repoPath, res.content.sha);
    }
    return res;
  }

  async deleteFile(repoPath, message) {
    const { owner, repoName } = this._getOwnerAndRepo();
    const endpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/${encodeGitPath(repoPath)}`;

    let sha = this.shaCache.get(repoPath) || (await this.getFileSha(repoPath));
    if (!sha) return { ok: true };

    const attempt = async (curSha) =>
      this.apiFetch(endpoint, {
        method: "DELETE",
        body: {
          message: message || `Delete ${repoPath}`,
          sha: curSha,
          branch: this.resolvedBranch,
        },
      });

    try {
      await attempt(sha);
    } catch (err) {
      if (err?.status === 409 || err?.status === 422) {
        sha = await this.getFileSha(repoPath);
        if (!sha) {
          this.shaCache.delete(repoPath);
          return { ok: true };
        }
        await attempt(sha);
      } else {
        throw err;
      }
    }

    this.shaCache.delete(repoPath);
    return { ok: true };
  }

  async saveBlueprint(folderPath, name, sbpBytes, cfgBytes = null) {
    const { protoPath } = this.getSectionPaths();
    const targetDir = String(folderPath || protoPath).replace(/^\/+|\/+$/g, "");
    const safeName = sanitizeSegment(name, "New Blueprint");
    if (!sbpBytes) throw new Error("Missing blueprint bytes payload");

    const sbpId = joinPath(targetDir, `${safeName}.sbp`);
    await this.putFile(sbpId, sbpBytes, `Save blueprint ${safeName}.sbp`);

    let cfgId = null;
    if (cfgBytes) {
      cfgId = joinPath(targetDir, `${safeName}.sbpcfg`);
      await this.putFile(cfgId, cfgBytes, `Save blueprint config ${safeName}.sbpcfg`);
    }

    return {
      ok: true,
      name: safeName,
      sbpId,
      cfgId,
    };
  }

  async createFolder(parentPath, name) {
    const { protoPath } = this.getSectionPaths();
    const parent = String(parentPath || protoPath).replace(/^\/+|\/+$/g, "");
    const cleanName = String(name || "").replace(/[\\/:*?"<>|]/g, "_").trim();
    if (!cleanName) throw new Error("Folder name cannot be empty");

    const folderPath = joinPath(parent, cleanName);
    const keepPath = joinPath(folderPath, ".gitkeep");
    await this.putFile(keepPath, new Uint8Array(0), `Create folder ${folderPath}`);

    return {
      ok: true,
      folder: { id: folderPath, name: cleanName },
    };
  }

  async deleteBlueprint(sbpPath, cfgPath = null) {
    if (!sbpPath) throw new Error("Missing blueprint path");
    await this.deleteFile(sbpPath, `Delete ${sbpPath}`);
    if (cfgPath) {
      await this.deleteFile(cfgPath, `Delete ${cfgPath}`);
    }
    return { ok: true };
  }

  async deleteFolder(folderPath) {
    const clean = String(folderPath || "").replace(/^\/+|\/+$/g, "");
    const { rootId, protoPath, univPath } = this.getSectionPaths();
    if (!clean || clean === rootId || clean === protoPath || clean === univPath) {
      throw new Error("Cannot delete protected root sections");
    }

    await this.fetchTree();
    const prefix = `${clean}/`;
    const targets = [...this.shaCache.keys()].filter((p) => p.startsWith(prefix)).sort();
    for (const p of targets) {
      await this.deleteFile(p, `Delete ${p}`);
    }
    return { ok: true };
  }

  async loadQuickBps() {
    const { qbpPath } = this.getSectionPaths();
    const bytes = await this.readBlobBytes(qbpPath);
    if (!bytes) return { ok: true, data: null, updated: null };
    const txt = new TextDecoder().decode(bytes);
    const data = txt ? JSON.parse(txt) : null;
    return { ok: true, data, updated: null };
  }

  async saveQuickBps(payload) {
    const { qbpPath } = this.getSectionPaths();
    const jsonStr = JSON.stringify(payload || { version: 1, folders: [], items: [] }, null, 2);
    const bytes = new TextEncoder().encode(jsonStr);
    await this.putFile(qbpPath, bytes, "Sync Quick Blueprints");
    return { ok: true, updated: new Date().toISOString() };
  }
}
