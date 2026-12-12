// Zero-dependency 60+ FPS WebGL2 + 2D Gizmo CAD viewport for Alpha Model Studio (public/alpha_studio_3d.js).
// Coordinates match UE space (X=forward, Y=right, Z=up, units=cm).

const PORT_COLORS = {
  conveyor_input: "#fb923c",
  conveyor_output: "#34d399",
  conveyor_any: "#fbbf24",
  pipe_input: "#22d3ee",
  pipe_output: "#60a5fa",
  pipe_any: "#38bdf8",
  power: "#facc15",
  other: "#c084fc",
  retrofitted: "#f472b6",
};

function portColor(port) {
  if (port.isRetrofitted) return PORT_COLORS.retrofitted;
  if (port.type === "power") return PORT_COLORS.power;
  if (port.type === "conveyor" || port.type === "pipe") {
    return PORT_COLORS[`${port.type}_${port.dir || "any"}`] || PORT_COLORS.other;
  }
  return PORT_COLORS.other;
}

export function snapValue(val, step) {
  if (!step || step <= 0) return Math.round(val * 10) / 10;
  return Math.round(val / step) * step;
}

export function friendlyPortLabel(port, idx, allPorts) {
  if (!port) return "";
  const sameKind = (allPorts || []).filter((p) => p.type === port.type && p.dir === port.dir);
  const rank = sameKind.indexOf(port) + 1;
  const numSuffix = sameKind.length > 1 && rank > 0 ? ` #${rank}` : "";
  if (port.isRetrofitted && port.type === "pipe") {
    return `Retrofitted Pipe${port.dir === "output" ? " Out" : " In"}${numSuffix}`;
  }
  if (port.type === "conveyor") {
    if (port.dir === "input") return `Conveyor In${numSuffix}`;
    if (port.dir === "output") return `Conveyor Out${numSuffix}`;
    return `Conveyor${numSuffix}`;
  }
  if (port.type === "pipe") {
    if (port.dir === "input") return `Pipe In${numSuffix}`;
    if (port.dir === "output") return `Pipe Out${numSuffix}`;
    return `Pipe${numSuffix}`;
  }
  if (port.type === "power") return `Power${numSuffix}`;
  return port.name || `Snap Point ${idx + 1}`;
}

function degToRad(d) {
  return (d * Math.PI) / 180;
}

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform vec3 uCamPos;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform vec3 uMeshOffset;
uniform float uMeshYaw;
uniform float uMeshScale;
uniform vec2 uViewport;
uniform float uFocal;
uniform float uDist;
uniform float uOrtho;
out vec3 vWorldPos;
out vec3 vCamSpacePos;

void main() {
  float c = cos(uMeshYaw);
  float s = sin(uMeshYaw);
  vec3 sp = aPos * uMeshScale;
  vec3 wp = vec3(
    sp.x * c - sp.y * s + uMeshOffset.x,
    sp.x * s + sp.y * c + uMeshOffset.y,
    sp.z + uMeshOffset.z
  );
  vWorldPos = wp;

  vec3 rel = wp - uCamPos;
  float xCam = dot(rel, uRight);
  float yCam = dot(rel, uUp);
  float zCam = dot(rel, uFwd);
  vCamSpacePos = vec3(xCam, yCam, zCam);

  if (uOrtho > 0.5) {
    float orthoScale = uDist / uFocal;
    float nx = xCam / (orthoScale * uViewport.x * 0.5);
    float ny = yCam / (orthoScale * uViewport.y * 0.5);
    float farHalf = max(40000.0, uDist * 10.0);
    float nz = (zCam - uDist) / farHalf;
    gl_Position = vec4(nx, ny, nz, 1.0);
  } else {
    float nearP = max(8.0, uDist * 0.015);
    float farP = max(50000.0, uDist * 14.0);
    float nx = xCam * (2.0 * uFocal / uViewport.x);
    float ny = yCam * (2.0 * uFocal / uViewport.y);
    float a = (farP + nearP) / (farP - nearP);
    float b = (-2.0 * farP * nearP) / (farP - nearP);
    float nz = a * zCam + b;
    gl_Position = vec4(nx, ny, nz, zCam);
  }
}`;

const FS_MESH_SRC = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vCamSpacePos;
uniform vec4 uColor;
uniform vec3 uCamPos;
uniform float uMode; // 0=lit solid, 1=flat occlusion, 2=xray fresnel
out vec4 outColor;

void main() {
  if (uMode > 0.5 && uMode < 1.5) {
    outColor = uColor;
    return;
  }
  vec3 dx = dFdx(vWorldPos);
  vec3 dy = dFdy(vWorldPos);
  vec3 n = cross(dx, dy);
  float nLen = length(n);
  n = nLen > 1e-5 ? n / nLen : vec3(0.0, 0.0, 1.0);
  // Make sure normal faces camera regardless of triangle winding
  vec3 viewDir = normalize(uCamPos - vWorldPos);
  if (dot(n, viewDir) < 0.0) n = -n;

  if (uMode >= 1.5) {
    float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 1.6);
    float alpha = clamp(uColor.a * (0.42 + 0.95 * fresnel), 0.06, 0.72);
    outColor = vec4(uColor.rgb * (0.65 + 0.55 * fresnel), alpha);
    return;
  }

  vec3 keyDir = normalize(vec3(0.55, -0.45, 0.70));
  vec3 fillDir = normalize(vec3(-0.6, 0.5, 0.25));
  float key = max(dot(n, keyDir), 0.0);
  float fill = max(dot(n, fillDir), 0.0);
  float hemi = 0.5 + 0.5 * n.z;
  float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 2.2) * 0.22;
  float shade = 0.26 + 0.56 * key + 0.18 * fill + 0.14 * hemi + rim;
  outColor = vec4(uColor.rgb * shade, uColor.a);
}`;

const FS_LINE_SRC = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
  outColor = uColor;
}`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(sh) || "Shader compile error");
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const prog = gl.createProgram();
  gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "Program link error");
  }
  return prog;
}

export class AlphaViewport3D {
  constructor(canvas, opts = {}) {
    this.canvas = canvas; // Top interactive 2D overlay canvas
    this.ctx = canvas.getContext("2d");
    this.onSelectPort = opts.onSelectPort || (() => {});
    this.onPortMoved = opts.onPortMoved || (() => {});

    // Create WebGL2 canvas cleanly behind overlay canvas inside .as-canvas-wrap
    this.glCanvas = document.createElement("canvas");
    this.glCanvas.className = "as-canvas-gl";
    if (canvas.parentElement) {
      canvas.parentElement.insertBefore(this.glCanvas, canvas);
    }
    this.gl = this.glCanvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: false });
    this._initGL();

    this.yaw = -0.68;
    this.pitch = 0.48;
    this.dist = 1500;
    this.target = [0, 0, 220];

    this.gridStepCm = 25;
    this.renderMode = "creases"; // solid | creases | blueprint | xray
    this.focusModel = "alpha";   // alpha | modern
    this.projection = "persp";   // persp | ortho
    this.simpleMode = true;

    this.showAlpha = true;
    this.showModern = true;
    this.showBounds = true;
    this.showModernPorts = true;

    this.meshData = null;
    this.machine = null;
    this.override = null;
    this.selectedPortIdx = -1;

    this.gpuMeshes = { alpha: null, modern: null };

    this.dragMode = null; // orbit | pan | axis_x | axis_y | axis_z | yaw
    this.dragStart = { x: 0, y: 0 };
    this.dragOriginPort = null;
    this.gizmoHandles = [];
    this.portScreenHits = [];
    this.rafId = 0;
    this.dirty = true;

    this._bindEvents();
    this._resizeObserver = new ResizeObserver(() => {
      this.dirty = true;
    });
    this._resizeObserver.observe(this.canvas);
    this._startLoop();
  }

  _initGL() {
    const gl = this.gl;
    if (!gl) return;
    this.meshProg = createProgram(gl, VS_SRC, FS_MESH_SRC);
    this.lineProg = createProgram(gl, VS_SRC, FS_LINE_SRC);
    this.uMesh = this._uniformLocs(gl, this.meshProg, [
      "uCamPos", "uRight", "uUp", "uFwd", "uMeshOffset", "uMeshYaw", "uMeshScale",
      "uViewport", "uFocal", "uDist", "uOrtho", "uColor", "uMode",
    ]);
    this.uLine = this._uniformLocs(gl, this.lineProg, [
      "uCamPos", "uRight", "uUp", "uFwd", "uMeshOffset", "uMeshYaw", "uMeshScale",
      "uViewport", "uFocal", "uDist", "uOrtho", "uColor",
    ]);
  }

  _uniformLocs(gl, prog, names) {
    const out = {};
    for (const n of names) out[n] = gl.getUniformLocation(prog, n);
    return out;
  }

  _uploadMeshToGpu(wire) {
    const gl = this.gl;
    if (!gl || !wire || !wire.verts?.length) return null;

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wire.verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    let triIbo = null;
    const triCount = wire.tris?.length || 0;
    if (triCount >= 3) {
      triIbo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(wire.tris), gl.STATIC_DRAW);
    }

    let edgeIbo = null;
    const edgeCount = wire.edges?.length || 0;
    if (edgeCount >= 2) {
      edgeIbo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, edgeIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(wire.edges), gl.STATIC_DRAW);
    }

    gl.bindVertexArray(null);
    return { vao, vbo, triIbo, triCount, edgeIbo, edgeCount };
  }

  _freeGpuMesh(gpu) {
    const gl = this.gl;
    if (!gl || !gpu) return;
    if (gpu.vao) gl.deleteVertexArray(gpu.vao);
    if (gpu.vbo) gl.deleteBuffer(gpu.vbo);
    if (gpu.triIbo) gl.deleteBuffer(gpu.triIbo);
    if (gpu.edgeIbo) gl.deleteBuffer(gpu.edgeIbo);
  }

  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this._resizeObserver.disconnect();
    this._freeGpuMesh(this.gpuMeshes.alpha);
    this._freeGpuMesh(this.gpuMeshes.modern);
    if (this.glCanvas?.parentElement) this.glCanvas.remove();
  }

  setScene({ machine, meshData, override, selectedPortIdx, simpleMode }) {
    const machineChanged = this.machine?.id !== machine?.id;
    const meshChanged = this.meshData !== meshData;
    this.machine = machine || null;
    this.meshData = meshData || null;
    this.override = override || null;
    this.selectedPortIdx = typeof selectedPortIdx === "number" ? selectedPortIdx : -1;
    if (typeof simpleMode === "boolean") this.simpleMode = simpleMode;

    if (meshChanged) {
      this._freeGpuMesh(this.gpuMeshes.alpha);
      this._freeGpuMesh(this.gpuMeshes.modern);
      this.gpuMeshes.alpha = this._uploadMeshToGpu(meshData?.alpha);
      this.gpuMeshes.modern = this._uploadMeshToGpu(meshData?.modern);
    }
    if (machineChanged) {
      this.fitView();
    }
    this.dirty = true;
  }

  setGridStep(stepCm) {
    this.gridStepCm = Number(stepCm) || 0;
    this.dirty = true;
  }

  setRenderMode(mode) {
    this.renderMode = mode || "creases";
    this.dirty = true;
  }

  setFocusModel(focus) {
    this.focusModel = focus === "modern" ? "modern" : "alpha";
    this.dirty = true;
  }

  setProjection(proj) {
    this.projection = proj === "ortho" ? "ortho" : "persp";
    this.dirty = true;
  }

  setSimpleMode(flag) {
    this.simpleMode = !!flag;
    this.dirty = true;
  }

  setOverlays({ showAlpha, showModern, showBounds, showModernPorts }) {
    if (typeof showAlpha === "boolean") this.showAlpha = showAlpha;
    if (typeof showModern === "boolean") this.showModern = showModern;
    if (typeof showBounds === "boolean") this.showBounds = showBounds;
    if (typeof showModernPorts === "boolean") this.showModernPorts = showModernPorts;
    this.dirty = true;
  }

  setPresetView(preset) {
    if (preset === "iso") {
      this.yaw = -0.68;
      this.pitch = 0.48;
      this.projection = "persp";
    } else if (preset === "top") {
      this.yaw = -Math.PI / 2;
      this.pitch = 1.56;
      this.projection = "ortho";
    } else if (preset === "front") {
      this.yaw = 0;
      this.pitch = 0.001;
      this.projection = "ortho";
    } else if (preset === "side") {
      this.yaw = Math.PI / 2;
      this.pitch = 0.001;
      this.projection = "ortho";
    } else if (preset === "fit") {
      this.fitView();
      return;
    }
    this.dirty = true;
  }

  fitView() {
    const b = this.machine?.bounds;
    const min = b?.min || [-300, -300, 0];
    const max = b?.max || [300, 300, 500];
    const cx = (min[0] + max[0]) * 0.5;
    const cy = (min[1] + max[1]) * 0.5;
    const cz = Math.max(80, (min[2] + max[2]) * 0.5);
    const dx = Math.max(300, max[0] - min[0]);
    const dy = Math.max(300, max[1] - min[1]);
    const dz = Math.max(300, max[2] - min[2]);
    const radius = Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.55;
    this.target = [cx, cy, cz];
    this.dist = Math.max(450, Math.min(18000, radius * 2.15));
    this.dirty = true;
  }

  _cameraBasis() {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const camPos = [
      this.target[0] + this.dist * cp * cy,
      this.target[1] + this.dist * cp * sy,
      this.target[2] + this.dist * sp,
    ];
    const fLen = Math.hypot(
      this.target[0] - camPos[0],
      this.target[1] - camPos[1],
      this.target[2] - camPos[2]
    ) || 1;
    const fwd = [
      (this.target[0] - camPos[0]) / fLen,
      (this.target[1] - camPos[1]) / fLen,
      (this.target[2] - camPos[2]) / fLen,
    ];
    let rx = fwd[1];
    let ry = -fwd[0];
    let rz = 0;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen; ry /= rLen;
    const ux = ry * fwd[2] - rz * fwd[1];
    const uy = rz * fwd[0] - rx * fwd[2];
    const uz = rx * fwd[1] - ry * fwd[0];
    return { camPos, fwd, right: [rx, ry, rz], up: [ux, uy, uz] };
  }

  _project(pt, basis, w, h) {
    const vx = pt[0] - basis.camPos[0];
    const vy = pt[1] - basis.camPos[1];
    const vz = pt[2] - basis.camPos[2];
    const zCam = vx * basis.fwd[0] + vy * basis.fwd[1] + vz * basis.fwd[2];
    const xCam = vx * basis.right[0] + vy * basis.right[1] + vz * basis.right[2];
    const yCam = vx * basis.up[0] + vy * basis.up[1] + vz * basis.up[2];
    const focal = Math.min(w, h) * 1.15;

    if (this.projection === "ortho") {
      const orthoScale = this.dist / focal;
      return [w * 0.5 + xCam / orthoScale, h * 0.5 - yCam / orthoScale, zCam];
    }
    if (zCam < 10) return null;
    return [w * 0.5 + (xCam / zCam) * focal, h * 0.5 - (yCam / zCam) * focal, zCam];
  }

  _bindEvents() {
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    this.canvas.addEventListener("pointerdown", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      this.dragStart = { x: e.clientX, y: e.clientY };

      if (e.button === 0 && !e.shiftKey) {
        for (const h of this.gizmoHandles) {
          if (Math.hypot(mx - h.sx, my - h.sy) <= 13) {
            this.dragMode = h.mode;
            const ports = this.override?.ports || [];
            const p = ports[this.selectedPortIdx];
            if (p) {
              this.dragOriginPort = {
                pos: [...p.pos],
                rot: [...(p.rot || [0, 0, 0])],
              };
            }
            this.canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
        let bestIdx = -1;
        let bestDist = 15;
        for (const ph of this.portScreenHits) {
          const d = Math.hypot(mx - ph.sx, my - ph.sy);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = ph.idx;
          }
        }
        if (bestIdx >= 0) {
          this.selectedPortIdx = bestIdx;
          this.onSelectPort(bestIdx);
          this.dirty = true;
          return;
        }
        this.dragMode = "orbit";
      } else {
        this.dragMode = "pan";
      }
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.dragMode) return;
      const dx = e.clientX - this.dragStart.x;
      const dy = e.clientY - this.dragStart.y;

      if (this.dragMode === "orbit") {
        this.dragStart = { x: e.clientX, y: e.clientY };
        this.yaw -= dx * 0.007;
        this.pitch = Math.max(-1.45, Math.min(1.56, this.pitch + dy * 0.007));
        this.dirty = true;
        return;
      }

      if (this.dragMode === "pan") {
        this.dragStart = { x: e.clientX, y: e.clientY };
        const basis = this._cameraBasis();
        const scale = this.dist * 0.0014;
        this.target[0] -= (basis.right[0] * dx - basis.up[0] * dy) * scale;
        this.target[1] -= (basis.right[1] * dx - basis.up[1] * dy) * scale;
        this.target[2] -= (basis.right[2] * dx - basis.up[2] * dy) * scale;
        this.dirty = true;
        return;
      }

      const ports = this.override?.ports || [];
      const port = ports[this.selectedPortIdx];
      if (!port || !this.dragOriginPort) return;

      if (this.dragMode === "yaw") {
        const yawStep = this.gridStepCm > 0 ? 15 : 1;
        const rawYaw = (this.dragOriginPort.rot[1] || 0) + dx * 0.6;
        port.rot[1] = Math.round(Math.round(rawYaw / yawStep) * yawStep * 10) / 10;
        this.onPortMoved(this.selectedPortIdx, port);
        this.dirty = true;
        return;
      }

      const axisVec =
        this.dragMode === "axis_x" ? [1, 0, 0] :
        this.dragMode === "axis_y" ? [0, 1, 0] : [0, 0, 1];
      const w = this.canvas.clientWidth || 800;
      const h = this.canvas.clientHeight || 600;
      const basis = this._cameraBasis();
      const o = this.dragOriginPort.pos;
      const p0 = this._project(o, basis, w, h);
      const p1 = this._project([o[0] + axisVec[0] * 100, o[1] + axisVec[1] * 100, o[2] + axisVec[2] * 100], basis, w, h);
      if (p0 && p1) {
        const ax = p1[0] - p0[0];
        const ay = p1[1] - p0[1];
        const pxLen = Math.hypot(ax, ay);
        if (pxLen > 1) {
          const proj = (dx * ax + dy * ay) / pxLen;
          const worldDelta = (proj / pxLen) * 100;
          const axIdx = this.dragMode === "axis_x" ? 0 : this.dragMode === "axis_y" ? 1 : 2;
          port.pos[axIdx] = snapValue(this.dragOriginPort.pos[axIdx] + worldDelta, this.gridStepCm);
          this.onPortMoved(this.selectedPortIdx, port);
          this.dirty = true;
        }
      }
    });

    const endDrag = () => {
      this.dragMode = null;
      this.dragOriginPort = null;
    };
    this.canvas.addEventListener("pointerup", endDrag);
    this.canvas.addEventListener("pointercancel", endDrag);

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        this.dist = Math.max(150, Math.min(25000, this.dist * factor));
        this.dirty = true;
      },
      { passive: false }
    );
  }

  _startLoop() {
    const tick = () => {
      if (this.dirty) {
        this.dirty = false;
        this._render();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _render() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 10 || h < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    if (this.glCanvas.width !== pw || this.glCanvas.height !== ph) {
      this.glCanvas.width = pw;
      this.glCanvas.height = ph;
    }

    const basis = this._cameraBasis();

    // 1. WebGL2 solid/crease/blueprint/xray pass
    this._renderGL(basis, w, h, pw, ph);

    // 2. Transparent 2D overlay pass (grid, bounds, port markers, labels, gizmo)
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    this._drawGrid(ctx, basis, w, h);
    if (this.showBounds && this.machine?.bounds) {
      this._drawBounds(ctx, basis, w, h, this.machine.bounds);
    }
    if (this.showModernPorts && Array.isArray(this.machine?.modernPorts)) {
      this._drawModernPorts(ctx, basis, w, h, this.machine.modernPorts);
    }
    this._drawEditablePorts(ctx, basis, w, h);
    ctx.restore();
  }

  _renderGL(basis, w, h, pw, ph) {
    const gl = this.gl;
    if (!gl) return;

    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0.043, 0.063, 0.098, 1.0);
    gl.clearDepth(1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const focal = Math.min(w, h) * 1.15;
    const isOrtho = this.projection === "ortho" ? 1.0 : 0.0;
    const mOff = this.override?.meshOffset || [0, 0, 0];
    const mYaw = degToRad(this.override?.meshYaw || 0);
    const mScale = this.override?.meshScale || 1;

    const alphaSpec = this.showAlpha && this.gpuMeshes.alpha ? {
      gpu: this.gpuMeshes.alpha,
      offset: mOff,
      yaw: mYaw,
      scale: mScale,
      solidColor: [0.95, 0.64, 0.16, 1.0],
      creaseColor: [0.14, 0.09, 0.02, 0.92],
      bpLineColor: [0.96, 0.68, 0.18, 0.95],
      xrayColor: [0.96, 0.65, 0.14, 0.48],
      isFocus: this.focusModel === "alpha",
    } : null;

    const modernSpec = this.showModern && this.gpuMeshes.modern ? {
      gpu: this.gpuMeshes.modern,
      offset: [0, 0, 0],
      yaw: 0,
      scale: 1,
      solidColor: [0.24, 0.74, 0.96, 1.0],
      creaseColor: [0.04, 0.15, 0.24, 0.92],
      bpLineColor: [0.28, 0.78, 0.98, 0.85],
      xrayColor: [0.22, 0.74, 0.97, 0.35],
      isFocus: this.focusModel === "modern",
    } : null;

    const specs = [alphaSpec, modernSpec].filter(Boolean);
    if (!specs.length) return;

    const bindCamUniforms = (u, spec) => {
      gl.uniform3fv(u.uCamPos, basis.camPos);
      gl.uniform3fv(u.uRight, basis.right);
      gl.uniform3fv(u.uUp, basis.up);
      gl.uniform3fv(u.uFwd, basis.fwd);
      gl.uniform3fv(u.uMeshOffset, spec.offset);
      gl.uniform1f(u.uMeshYaw, spec.yaw);
      gl.uniform1f(u.uMeshScale, spec.scale);
      gl.uniform2f(u.uViewport, w, h);
      gl.uniform1f(u.uFocal, focal);
      gl.uniform1f(u.uDist, this.dist);
      gl.uniform1f(u.uOrtho, isOrtho);
    };

    const drawTriangles = (spec, color, modeVal) => {
      if (!spec.gpu.triIbo || spec.gpu.triCount < 3) return;
      gl.useProgram(this.meshProg);
      bindCamUniforms(this.uMesh, spec);
      gl.uniform4fv(this.uMesh.uColor, color);
      gl.uniform1f(this.uMesh.uMode, modeVal);
      gl.bindVertexArray(spec.gpu.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, spec.gpu.triIbo);
      gl.drawElements(gl.TRIANGLES, spec.gpu.triCount, gl.UNSIGNED_INT, 0);
    };

    const drawLines = (spec, color) => {
      if (!spec.gpu.edgeIbo || spec.gpu.edgeCount < 2) return;
      gl.useProgram(this.lineProg);
      bindCamUniforms(this.uLine, spec);
      gl.uniform4fv(this.uLine.uColor, color);
      gl.bindVertexArray(spec.gpu.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, spec.gpu.edgeIbo);
      gl.drawElements(gl.LINES, spec.gpu.edgeCount, gl.UNSIGNED_INT, 0);
    };

    // Opaque primary passes first
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.0, 1.0);

    for (const s of specs) {
      if (this.renderMode === "xray") continue;
      if (this.renderMode === "blueprint") {
        // Hidden-line occlusion fill for focus or single visible model
        if (s.isFocus || specs.length === 1) {
          drawTriangles(s, [0.043, 0.063, 0.098, 1.0], 1.0);
        }
      } else {
        // solid or creases: focus model (or only visible model) is solid clay
        if (s.isFocus || specs.length === 1) {
          drawTriangles(s, s.solidColor, 0.0);
        }
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // Crisp Z-tested crease lines on opaque/blueprint models
    if (this.renderMode === "creases" || this.renderMode === "blueprint") {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const s of specs) {
        if (this.renderMode === "blueprint") {
          drawLines(s, s.bpLineColor);
        } else if (s.isFocus || specs.length === 1) {
          drawLines(s, s.creaseColor);
        }
      }
    }

    // Translucent overlay pass (comparison ghost in solid/creases, or both models in xray)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const s of specs) {
      const isGhost = specs.length > 1 && !s.isFocus;
      if (this.renderMode === "xray" || (this.renderMode !== "blueprint" && isGhost)) {
        drawTriangles(s, s.xrayColor, 2.0);
        drawLines(s, [s.xrayColor[0], s.xrayColor[1], s.xrayColor[2], 0.55]);
      }
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  _drawGrid(ctx, basis, w, h) {
    const step = this.gridStepCm >= 100 ? this.gridStepCm : 100;
    const extent = Math.max(800, Math.min(4000, Math.ceil((this.dist * 0.8) / step) * step));
    ctx.lineWidth = 1;
    for (let v = -extent; v <= extent; v += step) {
      const isMajor = v === 0 || v % 800 === 0;
      ctx.strokeStyle = v === 0 ? "rgba(239,68,68,0.38)" : isMajor ? "rgba(148,163,184,0.20)" : "rgba(51,65,85,0.22)";
      const a = this._project([-extent, v, 0], basis, w, h);
      const b = this._project([extent, v, 0], basis, w, h);
      if (a && b) {
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
      ctx.strokeStyle = v === 0 ? "rgba(52,211,153,0.38)" : isMajor ? "rgba(148,163,184,0.20)" : "rgba(51,65,85,0.22)";
      const c = this._project([v, -extent, 0], basis, w, h);
      const d = this._project([v, extent, 0], basis, w, h);
      if (c && d) {
        ctx.beginPath();
        ctx.moveTo(c[0], c[1]);
        ctx.lineTo(d[0], d[1]);
        ctx.stroke();
      }
    }

    const z0 = this._project([0, 0, 0], basis, w, h);
    const z1 = this._project([0, 0, Math.max(400, extent * 0.45)], basis, w, h);
    if (z0 && z1) {
      ctx.strokeStyle = "rgba(96, 165, 250, 0.48)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(z0[0], z0[1]);
      ctx.lineTo(z1[0], z1[1]);
      ctx.stroke();
    }

    // Subtle ground-plane Front / Output Flow (+Y) directional arrow
    const bSpan = Math.max(320, Math.min(900, Math.max(this.machine?.bounds?.size?.[0] || 0, this.machine?.bounds?.size?.[1] || 0) * 0.55));
    const fa = this._project([0, -bSpan * 0.35, 2], basis, w, h);
    const fb = this._project([0, bSpan * 0.72, 2], basis, w, h);
    const fl = this._project([-55, bSpan * 0.55, 2], basis, w, h);
    const fr = this._project([55, bSpan * 0.55, 2], basis, w, h);
    if (fa && fb && fl && fr) {
      ctx.save();
      ctx.strokeStyle = "rgba(52, 211, 153, 0.55)";
      ctx.fillStyle = "rgba(52, 211, 153, 0.85)";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(fa[0], fa[1]);
      ctx.lineTo(fb[0], fb[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(fb[0], fb[1]);
      ctx.lineTo(fl[0], fl[1]);
      ctx.lineTo(fr[0], fr[1]);
      ctx.closePath();
      ctx.fill();
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.fillText("FLOW (+Y)", fb[0] + 6, fb[1] + 3);
      ctx.restore();
    }
  }

  _drawBounds(ctx, basis, w, h, b) {
    const mn = b.min || [0, 0, 0];
    const mx = b.max || [0, 0, 0];
    const pts = [
      [mn[0], mn[1], mn[2]], [mx[0], mn[1], mn[2]],
      [mx[0], mx[1], mn[2]], [mn[0], mx[1], mn[2]],
      [mn[0], mn[1], mx[2]], [mx[0], mn[1], mx[2]],
      [mx[0], mx[1], mx[2]], [mn[0], mx[1], mx[2]],
    ].map((p) => this._project(p, basis, w, h));
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [i, j] of edges) {
      if (!pts[i] || !pts[j]) continue;
      ctx.moveTo(pts[i][0], pts[i][1]);
      ctx.lineTo(pts[j][0], pts[j][1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  _drawModernPorts(ctx, basis, w, h, ports) {
    ctx.save();
    ctx.setLineDash([3, 3]);
    for (let i = 0; i < ports.length; i++) {
      const p = ports[i];
      const sp = this._project(p.pos, basis, w, h);
      if (!sp) continue;
      ctx.strokeStyle = p.type === "pipe" ? "rgba(34, 211, 238, 0.85)" : "rgba(125, 211, 252, 0.58)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sp[0], sp[1], 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = "10px system-ui, sans-serif";
      ctx.fillStyle = "rgba(186, 230, 253, 0.78)";
      const lbl = this.simpleMode ? `1.2 ${friendlyPortLabel(p, i, ports)}` : `1.2:${p.type[0].toUpperCase()}`;
      ctx.fillText(lbl, sp[0] + 10, sp[1] + 3);
    }
    ctx.restore();
  }

  _drawEditablePorts(ctx, basis, w, h) {
    this.portScreenHits = [];
    this.gizmoHandles = [];
    const ports = this.override?.ports || [];
    const disableFluids = !!this.override?.disableFluids;

    ports.forEach((p, idx) => {
      const sp = this._project(p.pos, basis, w, h);
      if (!sp) return;
      const disabled = p.enabled === false || (disableFluids && p.type === "pipe");
      const col = disabled ? "#64748b" : portColor(p);
      const isSel = idx === this.selectedPortIdx;

      this.portScreenHits.push({ idx, sx: sp[0], sy: sp[1] });

      const rad = degToRad(p.rot?.[1] || 0);
      const dirPt = [
        p.pos[0] + Math.cos(rad) * 85,
        p.pos[1] + Math.sin(rad) * 85,
        p.pos[2],
      ];
      const sd = this._project(dirPt, basis, w, h);
      if (sd) {
        ctx.strokeStyle = col;
        ctx.lineWidth = isSel ? 2.5 : 1.7;
        ctx.beginPath();
        ctx.moveTo(sp[0], sp[1]);
        ctx.lineTo(sd[0], sd[1]);
        ctx.stroke();
      }

      ctx.fillStyle = col;
      ctx.strokeStyle = isSel ? "#ffffff" : "#090d16";
      ctx.lineWidth = isSel ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.arc(sp[0], sp[1], isSel ? 7.5 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = `${isSel ? "bold " : ""}11px system-ui, sans-serif`;
      ctx.fillStyle = isSel ? "#ffffff" : col;
      const rawName = this.simpleMode ? friendlyPortLabel(p, idx, ports) : (p.name || p.type);
      ctx.fillText(`${rawName}${disabled ? " [OFF]" : ""}`, sp[0] + 10, sp[1] - 6);

      if (isSel) {
        this._drawPortGizmo(ctx, basis, w, h, p, sp);
      }
    });
  }

  _drawPortGizmo(ctx, basis, w, h, port, originScreen) {
    const len = Math.max(85, this.dist * 0.11);
    const axes = [
      { mode: "axis_x", vec: [len, 0, 0], color: "#ef4444", label: "X" },
      { mode: "axis_y", vec: [0, len, 0], color: "#22c55e", label: "Y" },
      { mode: "axis_z", vec: [0, 0, len], color: "#3b82f6", label: "Z" },
    ];
    for (const ax of axes) {
      const tip = this._project(
        [port.pos[0] + ax.vec[0], port.pos[1] + ax.vec[1], port.pos[2] + ax.vec[2]],
        basis,
        w,
        h
      );
      if (!tip) continue;
      ctx.strokeStyle = ax.color;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(originScreen[0], originScreen[1]);
      ctx.lineTo(tip[0], tip[1]);
      ctx.stroke();

      ctx.fillStyle = ax.color;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "bold 11px sans-serif";
      ctx.fillText(ax.label, tip[0] + 8, tip[1] + 4);

      this.gizmoHandles.push({ mode: ax.mode, sx: tip[0], sy: tip[1] });
    }

    const yawRad = degToRad(port.rot?.[1] || 0);
    const yawTip = this._project(
      [
        port.pos[0] + Math.cos(yawRad) * (len * 0.8),
        port.pos[1] + Math.sin(yawRad) * (len * 0.8),
        port.pos[2],
      ],
      basis,
      w,
      h
    );
    if (yawTip) {
      ctx.fillStyle = "#f59e0b";
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(yawTip[0], yawTip[1], 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = "bold 10px monospace";
      ctx.fillText("YAW", yawTip[0] + 8, yawTip[1] + 4);
      this.gizmoHandles.push({ mode: "yaw", sx: yawTip[0], sy: yawTip[1] });
    }
  }
}
