// Lazy-loaded .bmsh multi-material binary mesh loader & WebGL2 buffer cache.

export class BpMeshLoader {
  constructor(gl, onMeshReady = null, versionParam = "") {
    this.gl = gl;
    this.onMeshReady = onMeshReady;
    this.versionParam = versionParam || "";
    this.cache = new Map(); // meshFile -> gpuMesh
    this.pending = new Map(); // meshFile -> Promise
    this.splineCache = new Map(); // catId -> gpuMesh
    this.lowSplineCache = new Map(); // catId -> gpuMesh
    this.fallbackCache = new Map(); // key -> gpuMesh
    this.queue = [];
    this.activeFetches = 0;
    this.maxConcurrent = 8;
    this._readyTimer = null;
    this._readyBatch = false;
  }

  getMesh(buildable) {
    if (!buildable) return this.getFallbackBox([-50, -50, 0], [50, 50, 100], [160, 175, 195, 255], 1);
    const mf = buildable.meshFile ? String(buildable.meshFile).toLowerCase() : "";
    if (mf) {
      const hit = this.cache.get(mf);
      if (hit) return hit;
      if (!this.pending.has(mf)) {
        this._enqueue(mf);
      } else {
        this.promote(mf);
      }
    }
    const bmin = buildable.bounds?.min || [-100, -100, 0];
    const bmax = buildable.bounds?.max || [100, 100, 200];
    const col = this._categoryColor(buildable.kind);
    return this.getFallbackBox(bmin, bmax, col, buildable.kind === "sign" ? 5 : 1);
  }

  promote(meshFile) {
    const mf = String(meshFile || "").toLowerCase();
    if (!mf || this.queue.length <= 1) return;
    const idx = this.queue.findIndex((j) => j.meshFile === mf);
    if (idx > 0) {
      const [job] = this.queue.splice(idx, 1);
      this.queue.unshift(job);
    }
  }

  getSplineMesh(catId) {
    const id = String(catId || "").toLowerCase();
    if (!id.startsWith("spline_")) return null;
    if (this.splineCache.has(id)) return this.splineCache.get(id);
    let gpu = null;
    if (id === "spline_pipeline_c" || id === "spline_pipehyper_c") {
      gpu = this._buildCylinderSpline(6, 50.0, 1);
    } else if (id === "spline_conveyorbelt_c") {
      gpu = this._buildConveyorBeltSpline();
    } else if (id === "spline_railroadtrack_c") {
      gpu = this._buildRailroadTrackSpline();
    } else if (id === "spline_conveyorlift_c") {
      gpu = this._buildConveyorLiftSpline();
    }
    if (gpu) {
      this.splineCache.set(id, gpu);
    }
    return gpu;
  }

  getLowSplineMesh(catId) {
    const id = String(catId || "").toLowerCase();
    if (!id.startsWith("spline_")) return null;
    if (this.lowSplineCache.has(id)) return this.lowSplineCache.get(id);
    let gpu = null;
    if (id === "spline_pipeline_c" || id === "spline_pipehyper_c") {
      gpu = this._buildCylinderSpline(4, 50.0, 1);
    } else {
      gpu = this.getFallbackBox([0, -50, -45], [100, 50, 45], [218, 136, 62, 255], 1);
    }
    if (gpu) {
      this.lowSplineCache.set(id, gpu);
    }
    return gpu;
  }

  _buildCylinderSpline(sides, radius, role) {
    const verts = [];
    const tris = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const y = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      verts.push(0, y, z, 100, y, z);
    }
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      const a0 = i * 2;
      const a1 = i * 2 + 1;
      const b0 = n * 2;
      const b1 = n * 2 + 1;
      tris.push(a0, a1, b1, a0, b1, b0);
    }
    const sections = [{
      color: [0.82, 0.85, 0.90, 1.0],
      role,
      firstIndex: 0,
      indexCount: tris.length,
    }];
    return this._createGpuMesh(
      new Float32Array(verts),
      new Uint16Array(tris),
      null,
      sections,
      [0, -radius, -radius],
      [100, radius, radius],
      false,
    );
  }

  _buildMultiBoxSpline(boxes) {
    const verts = [];
    const tris = [];
    const secMap = new Map(); // group consecutive or same-role boxes into a single draw section
    const bmin = [Infinity, Infinity, Infinity];
    const bmax = [-Infinity, -Infinity, -Infinity];
    // Sort by role so matching roles share a single contiguous index range (fewer draw calls)
    const sorted = [...boxes].sort((a, b) => a.role - b.role);
    for (const bx of sorted) {
      const [x0, y0, z0] = bx.min;
      const [x1, y1, z1] = bx.max;
      bmin[0] = Math.min(bmin[0], x0); bmin[1] = Math.min(bmin[1], y0); bmin[2] = Math.min(bmin[2], z0);
      bmax[0] = Math.max(bmax[0], x1); bmax[1] = Math.max(bmax[1], y1); bmax[2] = Math.max(bmax[2], z1);
      const baseV = verts.length / 3;
      const firstIndex = tris.length;
      verts.push(
        x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
        x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
      );
      const idx = [
        0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
        0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6,
        0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
      ];
      for (const i of idx) tris.push(baseV + i);
      const existing = secMap.get(bx.role);
      if (existing) {
        existing.indexCount += idx.length;
      } else {
        secMap.set(bx.role, {
          color: bx.color,
          role: bx.role,
          firstIndex,
          indexCount: idx.length,
        });
      }
    }
    return this._createGpuMesh(
      new Float32Array(verts),
      new Uint16Array(tris),
      null,
      Array.from(secMap.values()),
      bmin,
      bmax,
      false,
    );
  }

  _buildConveyorBeltSpline() {
    // Sleek dark deck + two raised tinted side rails within [0..100, -50..50, -50..50]
    return this._buildMultiBoxSpline([
      { min: [0, -42, -15], max: [100, 42, 12], role: 3, color: [0.14, 0.16, 0.20, 1.0] },
      { min: [0, -50, -25], max: [100, -40, 45], role: 1, color: [0.92, 0.62, 0.18, 1.0] },
      { min: [0, 40, -25], max: [100, 50, 45], role: 1, color: [0.92, 0.62, 0.18, 1.0] },
    ]);
  }

  _buildRailroadTrackSpline() {
    // Low dark ballast bed + two raised steel rails
    return this._buildMultiBoxSpline([
      { min: [0, -50, -42], max: [100, 50, 0], role: 3, color: [0.22, 0.24, 0.28, 1.0] },
      { min: [0, -34, 0], max: [100, -22, 42], role: 1, color: [0.68, 0.72, 0.78, 1.0] },
      { min: [0, 22, 0], max: [100, 34, 42], role: 1, color: [0.68, 0.72, 0.78, 1.0] },
    ]);
  }

  _buildConveyorLiftSpline() {
    // Outer tinted structural frame + inner dark belt core
    return this._buildMultiBoxSpline([
      { min: [0, -48, -48], max: [100, 48, 48], role: 1, color: [0.92, 0.62, 0.18, 1.0] },
      { min: [0, -36, -50], max: [100, 36, 50], role: 3, color: [0.16, 0.18, 0.22, 1.0] },
    ]);
  }

  preload(buildables) {
    for (const b of buildables) {
      const mf = b?.meshFile ? String(b.meshFile).toLowerCase() : "";
      if (mf && !this.cache.has(mf) && !this.pending.has(mf)) {
        this._enqueue(mf);
      }
    }
  }

  clearCache() {
    this.cache.clear();
    this.splineCache.clear();
    this.lowSplineCache.clear();
    this.fallbackCache.clear();
    this.pending.clear();
    this.queue.length = 0;
    this.activeFetches = 0;
    if (this._readyTimer) {
      clearTimeout(this._readyTimer);
      this._readyTimer = null;
    }
    this._readyBatch = false;
  }

  _notifyReady(meshFile) {
    if (!this.onMeshReady) return;
    if (this.activeFetches === 0 && this.queue.length === 0) {
      if (this._readyTimer) {
        clearTimeout(this._readyTimer);
        this._readyTimer = null;
      }
      this._readyBatch = false;
      this.onMeshReady(meshFile);
      return;
    }
    this._readyBatch = true;
    if (!this._readyTimer) {
      this._readyTimer = setTimeout(() => {
        this._readyTimer = null;
        if (this._readyBatch) {
          this._readyBatch = false;
          this.onMeshReady(meshFile);
        }
      }, 180);
    }
  }

  _enqueue(meshFile) {
    const mf = String(meshFile || "").toLowerCase();
    const p = new Promise((resolve) => {
      this.queue.push({ meshFile: mf, resolve });
      this._pump();
    });
    this.pending.set(mf, p);
  }

  _pump() {
    while (this.activeFetches < this.maxConcurrent && this.queue.length > 0) {
      const job = this.queue.shift();
      this.activeFetches++;
      const qs = this.versionParam ? `?v=${encodeURIComponent(this.versionParam)}` : "";
      fetch(`./${job.meshFile}${qs}`)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => {
          if (buf && buf.byteLength >= 44) {
            const gpu = this._uploadBmsh(buf);
            if (gpu) {
              this.cache.set(job.meshFile, gpu);
              this._notifyReady(job.meshFile);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          this.activeFetches--;
          this.pending.delete(job.meshFile);
          job.resolve();
          this._pump();
        });
    }
  }

  _categoryColor(kind) {
    if (kind === "foundation" || kind === "ramp") return [145, 152, 162, 255];
    if (kind === "wall" || kind === "roof") return [195, 130, 72, 255];
    if (kind === "sign") return [40, 175, 225, 255];
    if (kind === "light") return [250, 230, 140, 255];
    return [218, 136, 62, 255];
  }

  _uploadBmsh(buf) {
    const dv = new DataView(buf);
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== "BMSH") return null;

    const flags = dv.getUint16(6, true);
    const useU32 = (flags & 1) !== 0;
    const min = [dv.getFloat32(8, true), dv.getFloat32(12, true), dv.getFloat32(16, true)];
    const max = [dv.getFloat32(20, true), dv.getFloat32(24, true), dv.getFloat32(28, true)];
    const vertCount = dv.getUint32(32, true);
    const secCount = dv.getUint16(36, true);
    const edgeIdxCount = dv.getUint32(38, true);

    let off = 44;
    const spanX = Math.max(1e-3, max[0] - min[0]);
    const spanY = Math.max(1e-3, max[1] - min[1]);
    const spanZ = Math.max(1e-3, max[2] - min[2]);

    const verts = new Float32Array(vertCount * 3);
    for (let i = 0; i < vertCount; i++) {
      const qx = dv.getInt16(off, true);
      const qy = dv.getInt16(off + 2, true);
      const qz = dv.getInt16(off + 4, true);
      off += 6;
      verts[i * 3] = min[0] + ((qx / 32767 + 1) * 0.5) * spanX;
      verts[i * 3 + 1] = min[1] + ((qy / 32767 + 1) * 0.5) * spanY;
      verts[i * 3 + 2] = min[2] + ((qz / 32767 + 1) * 0.5) * spanZ;
    }

    const sections = [];
    let totalTriIdx = 0;
    for (let s = 0; s < secCount; s++) {
      const r = dv.getUint8(off);
      const g = dv.getUint8(off + 1);
      const b = dv.getUint8(off + 2);
      const a = dv.getUint8(off + 3);
      const role = dv.getUint8(off + 4);
      const firstIndex = dv.getUint32(off + 8, true);
      const indexCount = dv.getUint32(off + 12, true);
      off += 16;
      sections.push({
        color: [r / 255, g / 255, b / 255, a / 255],
        role,
        firstIndex,
        indexCount,
      });
      totalTriIdx = Math.max(totalTriIdx, firstIndex + indexCount);
    }

    const idxElemBytes = useU32 ? 4 : 2;
    const triRaw = new Uint8Array(buf, off, totalTriIdx * idxElemBytes);
    const triData = useU32
      ? new Uint32Array(triRaw.slice().buffer)
      : new Uint16Array(triRaw.slice().buffer);
    off += totalTriIdx * idxElemBytes;

    let edgeData = null;
    if (edgeIdxCount > 0 && off + edgeIdxCount * idxElemBytes <= buf.byteLength) {
      const edgeRaw = new Uint8Array(buf, off, edgeIdxCount * idxElemBytes);
      edgeData = useU32
        ? new Uint32Array(edgeRaw.slice().buffer)
        : new Uint16Array(edgeRaw.slice().buffer);
    }

    return this._createGpuMesh(verts, triData, edgeData, sections, min, max, useU32);
  }

  getFallbackBox(min, max, rgba, role = 1) {
    const key = `${min.join(",")}|${max.join(",")}|${rgba.join(",")}|${role}`;
    if (this.fallbackCache.has(key)) return this.fallbackCache.get(key);
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const dx = Math.abs(x1 - x0) < 1 ? 10 : 0;
    const dy = Math.abs(y1 - y0) < 1 ? 10 : 0;
    const dz = Math.abs(z1 - z0) < 1 ? 10 : 0;
    const ax0 = x0 - dx, ax1 = x1 + dx;
    const ay0 = y0 - dy, ay1 = y1 + dy;
    const az0 = z0 - dz, az1 = z1 + dz;
    const verts = new Float32Array([
      ax0, ay0, az0, ax1, ay0, az0, ax1, ay1, az0, ax0, ay1, az0,
      ax0, ay0, az1, ax1, ay0, az1, ax1, ay1, az1, ax0, ay1, az1,
    ]);
    const tris = new Uint16Array([
      0,2,1, 0,3,2, 4,5,6, 4,6,7,
      0,1,5, 0,5,4, 2,3,7, 2,7,6,
      0,4,7, 0,7,3, 1,2,6, 1,6,5,
    ]);
    const edges = new Uint16Array([0,1, 1,2, 2,3, 3,0, 4,5, 5,6, 6,7, 7,4, 0,4, 1,5, 2,6, 3,7]);
    const sections = [{
      color: [rgba[0] / 255, rgba[1] / 255, rgba[2] / 255, (rgba[3] ?? 255) / 255],
      role,
      firstIndex: 0,
      indexCount: tris.length,
    }];
    const gpu = this._createGpuMesh(verts, tris, edges, sections, [ax0, ay0, az0], [ax1, ay1, az1], false);
    this.fallbackCache.set(key, gpu);
    return gpu;
  }

  _createGpuMesh(verts, triData, edgeData, sections, min, max, useU32) {
    const gl = this.gl;
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triData, gl.STATIC_DRAW);

    let ebo = null;
    if (edgeData && edgeData.length > 0) {
      ebo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, edgeData, gl.STATIC_DRAW);
    }

    return {
      vbo,
      ibo,
      ebo,
      indexType: useU32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      indexBytes: useU32 ? 4 : 2,
      triCount: Math.floor(triData.length / 3),
      edgeCount: edgeData ? edgeData.length : 0,
      sections,
      boundsMin: min,
      boundsMax: max,
    };
  }
}
