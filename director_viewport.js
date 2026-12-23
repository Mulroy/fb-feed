// Pure WebGL2 + 2D HUD Overlay Director Viewport (UE Z-Up cm coordinates).
// Reuses BpMeshLoader (.bmsh binary meshes) with GPU instancing for 50k+ piece scenes.

import { BpMeshLoader } from "./bp_mesh_loader.js?v=20261223_1128";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 iTrans;
layout(location = 2) in vec4 iQuat;
layout(location = 3) in vec3 iScale;
layout(location = 4) in vec3 iColor;

uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec3 vColor;

vec3 qrot(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

void main() {
  vec3 local = aPos * iScale;
  vec3 world = qrot(iQuat, local) + iTrans;
  vWorldPos = world;
  vColor = iColor;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vColor;
uniform vec3 uBaseColor;
uniform float uUseInstanceTint;
uniform float uEmissive;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
out vec4 outColor;

void main() {
  vec3 dx = dFdx(vWorldPos);
  vec3 dy = dFdy(vWorldPos);
  vec3 n = cross(dx, dy);
  float nLen = length(n);
  n = nLen > 1e-5 ? n / nLen : vec3(0.0, 0.0, 1.0);
  vec3 viewDir = normalize(uCamPos - vWorldPos);
  if (dot(n, viewDir) < 0.0) n = -n;
  vec3 sunDir = normalize(vec3(0.55, 0.42, 0.72));
  float diff = max(dot(n, sunDir), 0.0);
  float hemi = 0.5 + 0.5 * n.z;
  vec3 tint = mix(uBaseColor, vColor, uUseInstanceTint);
  vec3 lit = mix(tint * (0.28 + 0.24 * hemi + 0.58 * diff), tint, uEmissive);
  float dist = length(vWorldPos - uCamPos);
  float fog = clamp((dist - 120000.0) / 360000.0, 0.0, 0.65);
  outColor = vec4(mix(lit, uFogColor, fog), 1.0);
}
`;

const GRID_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
void main() { gl_Position = uViewProj * vec4(aPos, 1.0); }
`;

const GRID_FRAG = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error("Shader compile failed: " + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function linkProgram(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error("Program link failed: " + gl.getProgramInfoLog(p));
  }
  return p;
}

function mulMat4(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function makePerspective(fovYRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const nf = 1.0 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function makeViewMatrix(eye, b) {
  const rx = b.right[0], ry = b.right[1], rz = b.right[2];
  const ux = b.up[0],    uy = b.up[1],    uz = b.up[2];
  const fx = b.fwd[0],   fy = b.fwd[1],   fz = b.fwd[2];
  const m = new Float32Array(16);
  m[0] = rx;  m[4] = ry;  m[8] = rz;   m[12] = -(rx * eye[0] + ry * eye[1] + rz * eye[2]);
  m[1] = ux;  m[5] = uy;  m[9] = uz;   m[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
  m[2] = -fx; m[6] = -fy; m[10] = -fz; m[14] =  (fx * eye[0] + fy * eye[1] + fz * eye[2]);
  m[15] = 1;
  return m;
}

export function eulerToForward(pitchDeg, yawDeg) {
  const p = pitchDeg * DEG2RAD;
  const y = yawDeg * DEG2RAD;
  const cp = Math.cos(p);
  return [cp * Math.cos(y), cp * Math.sin(y), Math.sin(p)];
}

export function eulerToBasis(pitchDeg, yawDeg, rollDeg = 0) {
  const fwd = eulerToForward(pitchDeg, yawDeg);
  // UE Left-Handed (X=forward, Y=right, Z=up): right = worldUp x fwd, up = fwd x right
  let rx = -fwd[1];
  let ry = fwd[0];
  let rz = 0;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  let ux = fwd[1] * rz - fwd[2] * ry;
  let uy = fwd[2] * rx - fwd[0] * rz;
  let uz = fwd[0] * ry - fwd[1] * rx;
  if (Math.abs(rollDeg) > 1e-4) {
    const cr = Math.cos(rollDeg * DEG2RAD);
    const sr = Math.sin(rollDeg * DEG2RAD);
    const nux = ux * cr + rx * sr;
    const nuy = uy * cr + ry * sr;
    const nuz = uz * cr + rz * sr;
    const nrx = rx * cr - ux * sr;
    const nry = ry * cr - uy * sr;
    const nrz = rz * cr - uz * sr;
    ux = nux; uy = nuy; uz = nuz;
    rx = nrx; ry = nry; rz = nrz;
  }
  return { fwd, right: [rx, ry, rz], up: [ux, uy, uz] };
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function shortestAngleLerp(a, b, t) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

export function evaluateShotAtTime(keyframes, timeSec) {
  if (!keyframes || keyframes.length === 0) return null;
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (sorted.length === 1 || timeSec <= sorted[0].timeSec) {
    const k = sorted[0];
    return { pos: [...k.pos], rot: { ...k.rot }, fov: k.fov || 60 };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.timeSec) {
    return { pos: [...last.pos], rot: { ...last.rot }, fov: last.fov || 60 };
  }
  let i = 0;
  while (i < sorted.length - 2 && timeSec > sorted[i + 1].timeSec) i++;
  const k1 = sorted[i];
  const k2 = sorted[i + 1];
  const span = Math.max(1e-5, k2.timeSec - k1.timeSec);
  const t = Math.max(0, Math.min(1, (timeSec - k1.timeSec) / span));
  if (k1.interp === "Hold") {
    return { pos: [...k1.pos], rot: { ...k1.rot }, fov: k1.fov || 60 };
  }
  const k0 = sorted[Math.max(0, i - 1)];
  const k3 = sorted[Math.min(sorted.length - 1, i + 2)];
  const isLinear = k1.interp === "Linear";
  const pos = isLinear
    ? [
        k1.pos[0] + (k2.pos[0] - k1.pos[0]) * t,
        k1.pos[1] + (k2.pos[1] - k1.pos[1]) * t,
        k1.pos[2] + (k2.pos[2] - k1.pos[2]) * t,
      ]
    : [
        catmullRom(k0.pos[0], k1.pos[0], k2.pos[0], k3.pos[0], t),
        catmullRom(k0.pos[1], k1.pos[1], k2.pos[1], k3.pos[1], t),
        catmullRom(k0.pos[2], k1.pos[2], k2.pos[2], k3.pos[2], t),
      ];
  const rot = {
    pitch: k1.rot.pitch + (k2.rot.pitch - k1.rot.pitch) * t,
    yaw: shortestAngleLerp(k1.rot.yaw, k2.rot.yaw, t),
    roll: k1.rot.roll + (k2.rot.roll - k1.rot.roll) * t,
  };
  const fov = (k1.fov || 60) + ((k2.fov || 60) - (k1.fov || 60)) * t;
  return { pos, rot, fov };
}

export function decodeDcsceneBinary(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.byteLength < 16) throw new Error("Invalid DCSC binary: too short");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8[0] !== 0x44 || u8[1] !== 0x43 || u8[2] !== 0x53 || u8[3] !== 0x43) {
    throw new Error("Invalid DCSC binary magic");
  }
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new Error(`Unsupported DCSC version: ${version}`);
  const headerLen = dv.getUint32(8, true);
  const count = dv.getUint32(12, true);
  const headerStart = 16;
  const headerEnd = headerStart + headerLen;
  if (headerEnd > u8.byteLength) throw new Error("Truncated DCSC header");
  const header = JSON.parse(new TextDecoder().decode(u8.subarray(headerStart, headerEnd)));

  const dxOff = headerEnd;
  const dyOff = dxOff + count * 4;
  const dzOff = dyOff + count * 4;
  const qOff = dzOff + count * 4;
  const sOff = qOff + count * 8;
  const cOff = sOff + count * 6;
  const zOff = cOff + count * 2;
  if (zOff + count > u8.byteLength) throw new Error("Truncated DCSC instance payload");

  const posX = new Float32Array(count);
  const posY = new Float32Array(count);
  const posZ = new Float32Array(count);
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < count; i++) {
    px += dv.getInt32(dxOff + i * 4, true);
    py += dv.getInt32(dyOff + i * 4, true);
    pz += dv.getInt32(dzOff + i * 4, true);
    posX[i] = px * 0.1;
    posY[i] = py * 0.1;
    posZ[i] = pz * 0.1;
  }

  const quat = new Int16Array(u8.buffer.slice(u8.byteOffset + qOff, u8.byteOffset + qOff + count * 8));
  const scale = new Int16Array(u8.buffer.slice(u8.byteOffset + sOff, u8.byteOffset + sOff + count * 6));
  const colorIdx = new Uint16Array(u8.buffer.slice(u8.byteOffset + cOff, u8.byteOffset + cOff + count * 2));
  const zoneIdx = new Uint8Array(u8.buffer.slice(u8.byteOffset + zOff, u8.byteOffset + zOff + count));

  return {
    ...header,
    instances: null,
    binaryInstances: {
      count,
      scaleDivisor: header.scaleDivisor || 128.0,
      paletteCounts: header.paletteCounts || [],
      colorTable: header.colorTable || [],
      posX,
      posY,
      posZ,
      quat,
      scale,
      colorIdx,
      zoneIdx,
    },
  };
}

export function extractFrustumPlanes(vp) {
  const raw = [
    [vp[3] + vp[0], vp[7] + vp[4], vp[11] + vp[8], vp[15] + vp[12]], // left
    [vp[3] - vp[0], vp[7] - vp[4], vp[11] - vp[8], vp[15] - vp[12]], // right
    [vp[3] + vp[1], vp[7] + vp[5], vp[11] + vp[9], vp[15] + vp[13]], // bottom
    [vp[3] - vp[1], vp[7] - vp[5], vp[11] - vp[9], vp[15] - vp[13]], // top
    [vp[3] + vp[2], vp[7] + vp[6], vp[11] + vp[10], vp[15] + vp[14]], // near
    [vp[3] - vp[2], vp[7] - vp[6], vp[11] - vp[10], vp[15] - vp[14]], // far
  ];
  return raw.map(([nx, ny, nz, d]) => {
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    return [nx * inv, ny * inv, nz * inv, d * inv];
  });
}

export function aabbInFrustum(planes, min, max) {
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    const px = p[0] >= 0 ? max[0] : min[0];
    const py = p[1] >= 0 ? max[1] : min[1];
    const pz = p[2] >= 0 ? max[2] : min[2];
    if (p[0] * px + p[1] * py + p[2] * pz + p[3] < 0) return false;
  }
  return true;
}

export function invertMat4(m) {
  const out = new Float32Array(16);
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-18) return null;
  det = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

function quatRotateVec(qx, qy, qz, qw, vx, vy, vz) {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function rayIntersectsAABB(orig, dir, min, max) {
  let tNear = -Infinity;
  let tFar = Infinity;
  for (let i = 0; i < 3; i++) {
    const o = orig[i];
    const d = dir[i];
    if (Math.abs(d) < 1e-12) {
      if (o < min[i] || o > max[i]) return null;
    } else {
      const invD = 1.0 / d;
      let t1 = (min[i] - o) * invD;
      let t2 = (max[i] - o) * invD;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tNear) tNear = t1;
      if (t2 < tFar) tFar = t2;
      if (tNear > tFar || tFar < 0) return null;
    }
  }
  return { tNear: Math.max(0, tNear), tFar };
}

export function rayIntersectsOBB(orig, dir, pos, quat, scale, bmin, bmax) {
  const sx = Math.abs(scale[0]) < 1e-6 ? 1e-6 : scale[0];
  const sy = Math.abs(scale[1]) < 1e-6 ? 1e-6 : scale[1];
  const sz = Math.abs(scale[2]) < 1e-6 ? 1e-6 : scale[2];
  // Inverse quaternion (-qx, -qy, -qz, qw) rotates world ray into unscaled local space
  const ox = orig[0] - pos[0];
  const oy = orig[1] - pos[1];
  const oz = orig[2] - pos[2];
  const qx = -quat[0], qy = -quat[1], qz = -quat[2], qw = quat[3];
  const lo = quatRotateVec(qx, qy, qz, qw, ox, oy, oz);
  const ld = quatRotateVec(qx, qy, qz, qw, dir[0], dir[1], dir[2]);
  const sOrig = [lo[0] / sx, lo[1] / sy, lo[2] / sz];
  const sDir = [ld[0] / sx, ld[1] / sy, ld[2] / sz];
  const hit = rayIntersectsAABB(sOrig, sDir, bmin, bmax);
  if (!hit || hit.tFar < 0) return null;
  const t = hit.tNear > 0 ? hit.tNear : hit.tFar;
  return t >= 0 ? t : null;
}

export function quatToEulerDeg(qx, qy, qz, qw) {
  const sinr = 2 * (qw * qx + qy * qz);
  const cosr = 1 - 2 * (qx * qx + qy * qy);
  const roll = Math.atan2(sinr, cosr) * RAD2DEG;
  const sinp = 2 * (qw * qy - qz * qx);
  const pitch = Math.abs(sinp) >= 1 ? Math.sign(sinp) * 90 : Math.asin(sinp) * RAD2DEG;
  const siny = 2 * (qw * qz + qx * qy);
  const cosy = 1 - 2 * (qy * qy + qz * qz);
  const yaw = Math.atan2(siny, cosy) * RAD2DEG;
  return {
    pitch: Number(pitch.toFixed(1)),
    yaw: Number(yaw.toFixed(1)),
    roll: Number(roll.toFixed(1)),
  };
}

function unprojectPoint(invVP, nx, ny, nz) {
  const x = invVP[0] * nx + invVP[4] * ny + invVP[8] * nz + invVP[12];
  const y = invVP[1] * nx + invVP[5] * ny + invVP[9] * nz + invVP[13];
  const z = invVP[2] * nx + invVP[6] * ny + invVP[10] * nz + invVP[14];
  const w = invVP[3] * nx + invVP[7] * ny + invVP[11] * nz + invVP[15];
  if (Math.abs(w) < 1e-12) return null;
  return [x / w, y / w, z / w];
}

function u32ToHex(col) {
  const u = col >>> 0;
  if (u === 0) return "#000000";
  const r = ((u >>> 24) & 0xff).toString(16).padStart(2, "0");
  const g = ((u >>> 16) & 0xff).toString(16).padStart(2, "0");
  const b = ((u >>> 8) & 0xff).toString(16).padStart(2, "0");
  return `#${r}${g}${b}`.toUpperCase();
}

export const QUALITY_PRESETS = {
  fast: {
    drawDist: 140000,
    lodHeavyDist: 45000,
    lodAllDist: 90000,
    minAngularSize: 0.0045,
    idleDpr: 1.0,
    moveDpr: 0.85,
  },
  auto: {
    drawDist: 280000,
    lodHeavyDist: 75000,
    lodAllDist: 150000,
    minAngularSize: 0.0024,
    idleDpr: 1.5,
    moveDpr: 1.0,
  },
  full: {
    drawDist: 650000,
    lodHeavyDist: 140000,
    lodAllDist: 300000,
    minAngularSize: 0.0010,
    idleDpr: 2.0,
    moveDpr: 1.25,
  },
};

export function shouldCullBatch(dist, maxExtent, count, kind, preset = QUALITY_PRESETS.auto, isMoving = false) {
  if (dist < 35000) return false; // 100% lossless inside 350 m
  if (dist > preset.drawDist) return true;
  if (kind === "sign" && maxExtent >= 200) return false; // keep Large/Huge billboards visible out to drawDist
  const thresh = isMoving ? preset.minAngularSize * 1.45 : preset.minAngularSize;
  return (maxExtent / Math.max(100, dist)) < thresh;
}

function signLabelPriority(sl) {
  const txt = String(sl.text || "").toLowerCase();
  const cls = String(sl.cls || "").toLowerCase();
  let prio = 0;
  if (txt.includes("nova")) prio += 200;
  if (cls.includes("huge") || cls.includes("largesponsorbillboard")) prio += 90;
  else if (cls.includes("large") || cls.includes("smallsponsorbillboard")) prio += 70;
  else if (cls.includes("square_c") || cls.includes("medium") || cls.includes("portrait")) prio += 40;
  else if (cls.includes("smallverywide") || cls.includes("smallwide") || cls.includes("small_c")) prio += 20;
  else if (cls.includes("tiny")) prio -= 30;
  return prio;
}

export function selectVisibleSignLabels(signLabels, eye, maxDist = 65000, maxCount = 30) {
  if (!signLabels || signLabels.length === 0) return [];
  const candidates = [];
  for (let i = 0; i < signLabels.length; i++) {
    const sl = signLabels[i];
    const d = Math.hypot(sl.pos[0] - eye[0], sl.pos[1] - eye[1], sl.pos[2] - eye[2]);
    if (d > maxDist) continue;
    candidates.push({ sl, d, prio: signLabelPriority(sl) });
  }
  candidates.sort((a, b) => (b.prio - a.prio) || (a.d - b.d));
  const out = [];
  const seenText = new Map();
  for (let i = 0; i < candidates.length && out.length < maxCount; i++) {
    const item = candidates[i];
    const key = String(item.sl.text || "").trim().toLowerCase();
    const seen = seenText.get(key) || 0;
    if (seen >= 2) continue;
    seenText.set(key, seen + 1);
    out.push(item);
  }
  return out;
}

export class DirectorViewport {
  constructor(glCanvas, hudCanvas, versionParam, callbacks = {}) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    this.hudCtx = hudCanvas.getContext("2d");
    this.callbacks = callbacks;

    const gl = glCanvas.getContext("webgl2", { antialias: true, alpha: false });
    if (!gl) throw new Error("WebGL2 is required for Director Studio.");
    this.gl = gl;
    this.prog = linkProgram(gl, VERT_SRC, FRAG_SRC);
    this.gridProg = linkProgram(gl, GRID_VERT, GRID_FRAG);
    this.locVP = gl.getUniformLocation(this.prog, "uViewProj");
    this.locBaseCol = gl.getUniformLocation(this.prog, "uBaseColor");
    this.locUseTint = gl.getUniformLocation(this.prog, "uUseInstanceTint");
    this.locEmissive = gl.getUniformLocation(this.prog, "uEmissive");
    this.locCamPos = gl.getUniformLocation(this.prog, "uCamPos");
    this.locFog = gl.getUniformLocation(this.prog, "uFogColor");
    this.gridLocVP = gl.getUniformLocation(this.gridProg, "uViewProj");
    this.gridLocCol = gl.getUniformLocation(this.gridProg, "uColor");

    this.meshLoader = new BpMeshLoader(gl, () => this.markDirty(), versionParam);

    this.scene = null;
    this.activeZoneIdx = -1;
    this.chunks = []; // { min, max, center, radius, totalCount, batches, instIndices, instPal }
    this.totalRenderedInstances = 0;
    this.palRadius = [];
    this.inspectedHit = null;
    this.gridVbo = null;
    this.gridVao = null;
    this.gridVertCount = 0;
    this.qualityKey = "auto";
    this.showSignLabels = true;
    this.isMoving = false;
    this._moveIdleTimer = null;
    this._appliedDpr = 1;
    this.fps = 60;
    this.lastDrawCalls = 0;
    this.lastDrawnInstances = 0;
    this._lastPerfEmitMs = 0;
    this._lastRenderMs = performance.now();
    this._rebuildGrid(0, 0, 0, 32000);

    // Unified Fly camera state (UE Z-Up cm) — used in both Adjust Nodes & Camera View
    this.wrapEl = hudCanvas.parentElement;
    this.mode = "nodes"; // "nodes" | "camera"
    this.cameraFollowsSpline = false;
    this.isCaptured = false;
    this.flyPos = [0, -18000, 8000];
    this.flyYaw = 90;
    this.flyPitch = -18;
    this.flyRoll = 0;
    this.flyFov = 65;
    this.flySpeedMult = 1.0;

    // App state snapshots
    this.keyframes = [];
    this.selectedKfId = null;
    this.currentTimeSec = 0;
    this.keys = new Set();
    this.touchActive = false;
    this.lastTouch = [0, 0];
    this.pinchDist = 0;
    this.kfHitTargets = [];
    this.lmHitTargets = [];

    this.dirty = true;
    this.lastFrameMs = performance.now();
    this.lastViewProj = new Float32Array(16);
    this.lastEye = [0, 0, 0];

    this._bindEvents();
    this._handleResize();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  markDirty() {
    this.dirty = true;
  }

  _markMoving() {
    const wasMoving = this.isMoving;
    this.isMoving = true;
    if (!wasMoving) this._syncGlBackingStore();
    if (this._moveIdleTimer) clearTimeout(this._moveIdleTimer);
    this._moveIdleTimer = setTimeout(() => {
      this._moveIdleTimer = null;
      this.isMoving = false;
      this._syncGlBackingStore();
      this.dirty = true;
    }, 180);
  }

  setQualityPreset(key) {
    this.qualityKey = QUALITY_PRESETS[key] ? key : "auto";
    this._syncGlBackingStore();
    this.dirty = true;
  }

  setShowSignLabels(on) {
    this.showSignLabels = Boolean(on);
    this.dirty = true;
  }

  _syncGlBackingStore() {
    const preset = QUALITY_PRESETS[this.qualityKey] || QUALITY_PRESETS.auto;
    const rawDpr = window.devicePixelRatio || 1;
    const targetDpr = Math.min(rawDpr, this.isMoving ? preset.moveDpr : preset.idleDpr);
    const w = this.hudCanvas.width || 1;
    const h = this.hudCanvas.height || 1;
    const tw = Math.max(1, Math.floor(w * targetDpr));
    const th = Math.max(1, Math.floor(h * targetDpr));
    if (this.glCanvas.width !== tw || this.glCanvas.height !== th) {
      this.glCanvas.width = tw;
      this.glCanvas.height = th;
      this._appliedDpr = targetDpr;
      this.dirty = true;
    }
  }

  resize() {
    this._handleResize();
  }

  _syncPoseFromSpline() {
    const ev = evaluateShotAtTime(this.keyframes, this.currentTimeSec);
    if (!ev) return;
    this.flyPos = [...ev.pos];
    this.flyPitch = ev.rot.pitch;
    this.flyYaw = ev.rot.yaw;
    this.flyRoll = ev.rot.roll || 0;
    this.flyFov = ev.fov || 60;
  }

  setMode(mode) {
    const normalized = mode === "camera" ? "camera" : "nodes";
    this.mode = normalized;
    if (normalized === "camera") {
      this._syncPoseFromSpline();
      this.cameraFollowsSpline = true;
    } else {
      this.cameraFollowsSpline = false;
      this.flyRoll = 0;
    }
    this.dirty = true;
  }

  setScene(scene, activeZoneIdx = -1) {
    this.scene = scene;
    this.activeZoneIdx = activeZoneIdx;
    this._rebuildBatches();
    this.focusZone(activeZoneIdx);
    this.dirty = true;
  }

  clearScene() {
    this.scene = null;
    this.activeZoneIdx = -1;
    this.inspectedHit = null;
    this._rebuildBatches();
    this.flyPos = [0, -18000, 8000];
    this.flyYaw = 90;
    this.flyPitch = -18;
    this.flyRoll = 0;
    this.flyFov = 65;
    this.cameraFollowsSpline = false;
    this._rebuildGrid(0, 0, 0, 32000);
    this.dirty = true;
  }

  setActiveZone(zoneIdx) {
    this.activeZoneIdx = zoneIdx;
    this._rebuildBatches();
    this.focusZone(zoneIdx);
    this.dirty = true;
  }

  focusZone(zoneIdx) {
    if (!this.scene) return;
    let bmin = this.scene.bounds?.min || [-5000, -5000, 0];
    let bmax = this.scene.bounds?.max || [5000, 5000, 2000];
    if (zoneIdx >= 0 && this.scene.zones?.[zoneIdx]) {
      const z = this.scene.zones[zoneIdx];
      bmin = z.min;
      bmax = z.max;
    }
    const cx = (bmin[0] + bmax[0]) * 0.5;
    const cy = (bmin[1] + bmax[1]) * 0.5;
    const cz = (bmin[2] + bmax[2]) * 0.5;
    const span = Math.max(3000, Math.hypot(bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]));
    const dist = Math.min(200000, span * 0.72);
    const eye = [cx - dist * 0.72, cy - dist * 0.72, cz + dist * 0.48];
    this.flyPos = eye;
    const dx = cx - eye[0];
    const dy = cy - eye[1];
    const dz = cz - eye[2];
    this.flyYaw = Math.atan2(dy, dx) * RAD2DEG;
    this.flyPitch = Math.atan2(dz, Math.max(1e-3, Math.hypot(dx, dy))) * RAD2DEG;
    this.flyRoll = 0;
    this.cameraFollowsSpline = false;
    this._rebuildGrid(cx, cy, bmin[2] - 50, Math.min(400000, Math.max(20000, span * 1.4)));
    this.dirty = true;
  }

  jumpToPoint(pos, dist = 6000) {
    const fwd = eulerToForward(this.flyPitch, this.flyYaw);
    this.flyPos = [pos[0] - fwd[0] * dist, pos[1] - fwd[1] * dist, pos[2] - fwd[2] * dist + dist * 0.25];
    const dx = pos[0] - this.flyPos[0];
    const dy = pos[1] - this.flyPos[1];
    const dz = pos[2] - this.flyPos[2];
    this.flyYaw = Math.atan2(dy, dx) * RAD2DEG;
    this.flyPitch = Math.max(-89, Math.min(89, Math.atan2(dz, Math.max(1e-3, Math.hypot(dx, dy))) * RAD2DEG));
    this.cameraFollowsSpline = false;
    this.dirty = true;
  }

  jumpToPose(pose) {
    if (!pose) return;
    this.flyPos = [...pose.pos];
    this.flyPitch = pose.rot.pitch;
    this.flyYaw = pose.rot.yaw;
    this.flyRoll = pose.rot.roll || 0;
    this.flyFov = pose.fov || 60;
    this.cameraFollowsSpline = false;
    this.dirty = true;
  }

  getCurrentPose() {
    return {
      pos: [Math.round(this.flyPos[0]), Math.round(this.flyPos[1]), Math.round(this.flyPos[2])],
      rot: {
        pitch: Number(this.flyPitch.toFixed(2)),
        yaw: Number(this.flyYaw.toFixed(2)),
        roll: Number((this.mode === "camera" ? this.flyRoll : 0).toFixed(2)),
      },
      fov: Math.round(this.flyFov),
    };
  }

  setTimelineState(keyframes, selectedKfId, currentTimeSec, followSpline = false) {
    this.keyframes = keyframes || [];
    this.selectedKfId = selectedKfId;
    const timeChanged = Math.abs((currentTimeSec || 0) - this.currentTimeSec) > 1e-4;
    this.currentTimeSec = currentTimeSec || 0;
    if (this.mode === "camera" && (followSpline || (timeChanged && this.cameraFollowsSpline))) {
      this.cameraFollowsSpline = true;
      this._markMoving();
      this._syncPoseFromSpline();
    }
    this.dirty = true;
  }

  _rebuildGrid(cx, cy, z, size) {
    const gl = this.gl;
    if (this.gridVbo) gl.deleteBuffer(this.gridVbo);
    if (this.gridVao) gl.deleteVertexArray(this.gridVao);
    const half = size * 0.5;
    const step = size > 120000 ? 6400 : 1600;
    const lines = [];
    for (let x = -half; x <= half + 1; x += step) {
      lines.push(cx + x, cy - half, z, cx + x, cy + half, z);
    }
    for (let y = -half; y <= half + 1; y += step) {
      lines.push(cx - half, cy + y, z, cx + half, cy + y, z);
    }
    this.gridVertCount = lines.length / 3;
    this.gridVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.gridVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);

    this.gridVao = gl.createVertexArray();
    gl.bindVertexArray(this.gridVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.gridVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);
    gl.bindVertexArray(null);
  }

  clearInspection() {
    if (this.inspectedHit) {
      this.inspectedHit = null;
      this.dirty = true;
    }
  }

  pickAtScreen(mx, my) {
    if (!this.scene || this.chunks.length === 0) return null;
    const w = this.hudCanvas.width;
    const h = this.hudCanvas.height;
    if (w <= 0 || h <= 0) return null;
    const invVP = invertMat4(this.lastViewProj);
    if (!invVP) return null;
    const nx = (mx / w) * 2 - 1;
    const ny = 1 - (my / h) * 2;
    const pNear = unprojectPoint(invVP, nx, ny, -1);
    const pFar = unprojectPoint(invVP, nx, ny, 1);
    if (!pNear || !pFar) return null;
    const orig = pNear;
    let dx = pFar[0] - pNear[0];
    let dy = pFar[1] - pNear[1];
    let dz = pFar[2] - pNear[2];
    const dLen = Math.hypot(dx, dy, dz) || 1;
    const dir = [dx / dLen, dy / dLen, dz / dLen];

    const hitChunks = [];
    for (const ch of this.chunks) {
      const boxHit = rayIntersectsAABB(orig, dir, ch.min, ch.max);
      if (boxHit) hitChunks.push({ ch, tNear: boxHit.tNear });
    }
    hitChunks.sort((a, b) => a.tNear - b.tNear);

    const palette = this.scene.palette || [];
    const bin = this.scene.binaryInstances;
    const rows = this.scene.instances || [];
    const invQ = 1 / 32767.0;
    const invS = bin ? 1 / (bin.scaleDivisor || 128.0) : 1;
    const colTbl = bin?.colorTable || [];

    let bestT = Infinity;
    let best = null;

    for (const { ch, tNear } of hitChunks) {
      if (tNear > bestT) break;
      const indices = ch.instIndices;
      const pals = ch.instPal;
      if (!indices || !pals) continue;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k];
        const pi = pals[k];
        const pal = palette[pi];
        if (!pal) continue;
        let px, py, pz, sx, sy, sz, qx, qy, qz, qw, colU32;
        if (bin) {
          px = bin.posX[idx]; py = bin.posY[idx]; pz = bin.posZ[idx];
          const so = idx * 3;
          sx = bin.scale[so] * invS; sy = bin.scale[so + 1] * invS; sz = bin.scale[so + 2] * invS;
        } else {
          const r = rows[idx];
          px = r[1]; py = r[2]; pz = r[3];
          sx = r[8]; sy = r[9]; sz = r[10];
        }
        // Fast bounding-sphere reject before quaternion rotation
        const maxS = Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz), 1.0);
        const rad = (this.palRadius[pi] || 300) * maxS;
        const vx = px - orig[0], vy = py - orig[1], vz = pz - orig[2];
        const proj = vx * dir[0] + vy * dir[1] + vz * dir[2];
        if (proj < -rad || proj - rad > bestT) continue;
        const perpSq = (vx * vx + vy * vy + vz * vz) - proj * proj;
        if (perpSq > rad * rad) continue;

        if (bin) {
          const qo = idx * 4;
          qx = bin.quat[qo] * invQ; qy = bin.quat[qo + 1] * invQ;
          qz = bin.quat[qo + 2] * invQ; qw = bin.quat[qo + 3] * invQ;
          colU32 = (colTbl[bin.colorIdx[idx]] >>> 0);
        } else {
          const r = rows[idx];
          qx = r[4]; qy = r[5]; qz = r[6]; qw = r[7];
          colU32 = r[11] >>> 0;
        }
        const bmin = pal.min || [-150, -150, 0];
        const bmax = pal.max || [150, 150, 250];
        const t = rayIntersectsOBB(orig, dir, [px, py, pz], [qx, qy, qz, qw], [sx, sy, sz], bmin, bmax);
        if (t !== null && t < bestT) {
          bestT = t;
          best = { idx, pi, pos: [px, py, pz], quat: [qx, qy, qz, qw], scale: [sx, sy, sz], colU32, zi: bin ? bin.zoneIdx[idx] : (rows[idx][12] ?? 0) };
        }
      }
    }

    if (!best) {
      this.inspectedHit = null;
      this.dirty = true;
      return null;
    }

    const pal = palette[best.pi] || {};
    const bmin = pal.min || [-150, -150, 0];
    const bmax = pal.max || [150, 150, 250];
    const dimsCm = [
      Math.abs((bmax[0] - bmin[0]) * best.scale[0]),
      Math.abs((bmax[1] - bmin[1]) * best.scale[1]),
      Math.abs((bmax[2] - bmin[2]) * best.scale[2]),
    ];
    let meshStatus = "Proxy Box";
    if (String(pal.catId || "").toLowerCase().startsWith("spline_")) {
      meshStatus = "Procedural Spline";
    } else if (pal.meshFile) {
      meshStatus = "3D Mesh";
    }
    let signText = "";
    if (pal.kind === "sign" && this.scene.signLabels?.length) {
      let minD = 120;
      for (const sl of this.scene.signLabels) {
        const d = Math.hypot(sl.pos[0] - best.pos[0], sl.pos[1] - best.pos[1], sl.pos[2] - best.pos[2]);
        if (d < minD) {
          minD = d;
          signText = sl.text || "";
        }
      }
    }
    const zone = this.scene.zones?.[best.zi];
    const hit = {
      name: pal.name || pal.cls || pal.catId || "Unknown",
      cls: pal.cls || pal.catId || "",
      catId: pal.catId || "",
      kind: pal.kind || "other",
      meshFile: pal.meshFile || "",
      meshStatus,
      bmin,
      bmax,
      pos: best.pos,
      quat: best.quat,
      euler: quatToEulerDeg(best.quat[0], best.quat[1], best.quat[2], best.quat[3]),
      scale: best.scale,
      dimsCm,
      colorHex: u32ToHex(best.colU32),
      distCm: bestT,
      zoneName: zone?.name || `Zone ${best.zi + 1}`,
      signText,
    };
    this.inspectedHit = hit;
    this.dirty = true;
    return hit;
  }

  _getBatchVao(batch, gpu) {
    if (batch._vao && batch._vaoGpu === gpu) return batch._vao;
    const gl = this.gl;
    if (batch._vao) gl.deleteVertexArray(batch._vao);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);

    const strideBytes = 13 * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.instVbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, strideBytes, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, strideBytes, 12);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, strideBytes, 28);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, strideBytes, 40);
    gl.vertexAttribDivisor(4, 1);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.ibo);
    gl.bindVertexArray(null);
    batch._vao = vao;
    batch._vaoGpu = gpu;
    return vao;
  }

  _rebuildBatches() {
    const gl = this.gl;
    for (const ch of this.chunks) {
      for (const b of ch.batches) {
        if (b._vao) gl.deleteVertexArray(b._vao);
        gl.deleteBuffer(b.instVbo);
      }
    }
    this.chunks = [];
    this.totalRenderedInstances = 0;
    this.palRadius = [];
    if (!this.scene) return;

    const palette = this.scene.palette || [];
    const proxies = palette.map((pal) => ({
      meshFile: pal.meshFile ? String(pal.meshFile).toLowerCase() : "",
      kind: pal.kind || "other",
      catId: pal.catId || "",
      bounds: { min: pal.min || [-150, -150, 0], max: pal.max || [150, 150, 250] },
    }));
    const palExt = palette.map((pal) => {
      const bmin = pal.min || [-150, -150, 0];
      const bmax = pal.max || [150, 150, 250];
      return Math.max(
        Math.abs(bmin[0]), Math.abs(bmax[0]),
        Math.abs(bmin[1]), Math.abs(bmax[1]),
        Math.abs(bmin[2]), Math.abs(bmax[2]),
      );
    });
    this.palRadius = palette.map((pal) => {
      const bmin = pal.min || [-150, -150, 0];
      const bmax = pal.max || [150, 150, 250];
      const mx = Math.max(Math.abs(bmin[0]), Math.abs(bmax[0]));
      const my = Math.max(Math.abs(bmin[1]), Math.abs(bmax[1]));
      const mz = Math.max(Math.abs(bmin[2]), Math.abs(bmax[2]));
      return Math.hypot(mx, my, mz);
    });

    const CHUNK_SIZE = 32000;
    const chunkMap = new Map();
    const usedPalettes = new Set();
    const getChunk = (cx, cy) => {
      const key = (cx + 32768) * 65536 + (cy + 32768);
      let ch = chunkMap.get(key);
      if (!ch) {
        ch = {
          minX: Infinity, minY: Infinity, minZ: Infinity,
          maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
          totalCount: 0,
          counts: new Map(),
          offsets: new Map(),
          buffers: new Map(),
          maxScale: new Map(),
          instIndices: null,
          instPal: null,
          pickOffset: 0,
        };
        chunkMap.set(key, ch);
      }
      return ch;
    };

    const bin = this.scene.binaryInstances;
    if (bin && bin.count > 0) {
      const n = bin.count;
      const numPal = palette.length;
      const pCounts = bin.paletteCounts || [];
      const invQ = 1 / 32767.0;
      const invS = 1 / (bin.scaleDivisor || 128.0);
      const colTbl = bin.colorTable || [];

      // Pass 1: count instances per (chunk, palette) & accumulate padded chunk AABBs
      let pi = 0;
      let piEnd = pCounts[0] || 0;
      for (let i = 0; i < n; i++) {
        while (pi < numPal && i >= piEnd) {
          pi++;
          piEnd += pCounts[pi] || 0;
        }
        if (pi >= numPal) break;
        const zi = bin.zoneIdx[i];
        if (this.activeZoneIdx >= 0 && zi !== this.activeZoneIdx) continue;
        const px = bin.posX[i];
        const py = bin.posY[i];
        const pz = bin.posZ[i];
        const ch = getChunk(Math.floor(px / CHUNK_SIZE), Math.floor(py / CHUNK_SIZE));
        const so = i * 3;
        const maxS = Math.max(
          Math.abs(bin.scale[so] * invS),
          Math.abs(bin.scale[so + 1] * invS),
          Math.abs(bin.scale[so + 2] * invS),
          1.0,
        );
        const pad = palExt[pi] * maxS;
        if (px - pad < ch.minX) ch.minX = px - pad;
        if (py - pad < ch.minY) ch.minY = py - pad;
        if (pz - pad < ch.minZ) ch.minZ = pz - pad;
        if (px + pad > ch.maxX) ch.maxX = px + pad;
        if (py + pad > ch.maxY) ch.maxY = py + pad;
        if (pz + pad > ch.maxZ) ch.maxZ = pz + pad;
        ch.counts.set(pi, (ch.counts.get(pi) || 0) + 1);
        const prevMs = ch.maxScale.get(pi) || 1.0;
        if (maxS > prevMs) ch.maxScale.set(pi, maxS);
        ch.totalCount++;
        usedPalettes.add(pi);
      }

      // Allocate exact typed arrays + compact pick arrays
      for (const ch of chunkMap.values()) {
        ch.instIndices = new Uint32Array(ch.totalCount);
        ch.instPal = new Uint16Array(ch.totalCount);
        for (const [pIdx, cnt] of ch.counts.entries()) {
          ch.buffers.set(pIdx, new Float32Array(cnt * 13));
          ch.offsets.set(pIdx, 0);
        }
      }

      // Pass 2: fill instance buffers
      pi = 0;
      piEnd = pCounts[0] || 0;
      for (let i = 0; i < n; i++) {
        while (pi < numPal && i >= piEnd) {
          pi++;
          piEnd += pCounts[pi] || 0;
        }
        if (pi >= numPal) break;
        const zi = bin.zoneIdx[i];
        if (this.activeZoneIdx >= 0 && zi !== this.activeZoneIdx) continue;
        const px = bin.posX[i];
        const py = bin.posY[i];
        const pz = bin.posZ[i];
        const ch = chunkMap.get((Math.floor(px / CHUNK_SIZE) + 32768) * 65536 + (Math.floor(py / CHUNK_SIZE) + 32768));
        ch.instIndices[ch.pickOffset] = i;
        ch.instPal[ch.pickOffset] = pi;
        ch.pickOffset++;
        const arr = ch.buffers.get(pi);
        const o = ch.offsets.get(pi);
        const qo = i * 4;
        const so = i * 3;
        const col = (colTbl[bin.colorIdx[i]] >>> 0);
        arr[o] = px; arr[o + 1] = py; arr[o + 2] = pz;
        arr[o + 3] = bin.quat[qo] * invQ;
        arr[o + 4] = bin.quat[qo + 1] * invQ;
        arr[o + 5] = bin.quat[qo + 2] * invQ;
        arr[o + 6] = bin.quat[qo + 3] * invQ;
        arr[o + 7] = bin.scale[so] * invS;
        arr[o + 8] = bin.scale[so + 1] * invS;
        arr[o + 9] = bin.scale[so + 2] * invS;
        arr[o + 10] = ((col >>> 24) & 0xff) / 255;
        arr[o + 11] = ((col >>> 16) & 0xff) / 255;
        arr[o + 12] = ((col >>> 8) & 0xff) / 255;
        ch.offsets.set(pi, o + 13);
      }
    } else {
      // Legacy JSON instances array fallback
      const rows = this.scene.instances || [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const zi = r[12] ?? 0;
        if (this.activeZoneIdx >= 0 && zi !== this.activeZoneIdx) continue;
        const pi = r[0];
        if (!palette[pi]) continue;
        const px = r[1], py = r[2], pz = r[3];
        const ch = getChunk(Math.floor(px / CHUNK_SIZE), Math.floor(py / CHUNK_SIZE));
        const maxS = Math.max(Math.abs(r[8]), Math.abs(r[9]), Math.abs(r[10]), 1.0);
        const pad = palExt[pi] * maxS;
        if (px - pad < ch.minX) ch.minX = px - pad;
        if (py - pad < ch.minY) ch.minY = py - pad;
        if (pz - pad < ch.minZ) ch.minZ = pz - pad;
        if (px + pad > ch.maxX) ch.maxX = px + pad;
        if (py + pad > ch.maxY) ch.maxY = py + pad;
        if (pz + pad > ch.maxZ) ch.maxZ = pz + pad;
        ch.counts.set(pi, (ch.counts.get(pi) || 0) + 1);
        const prevMs = ch.maxScale.get(pi) || 1.0;
        if (maxS > prevMs) ch.maxScale.set(pi, maxS);
        ch.totalCount++;
        usedPalettes.add(pi);
      }
      for (const ch of chunkMap.values()) {
        ch.instIndices = new Uint32Array(ch.totalCount);
        ch.instPal = new Uint16Array(ch.totalCount);
        for (const [pIdx, cnt] of ch.counts.entries()) {
          ch.buffers.set(pIdx, new Float32Array(cnt * 13));
          ch.offsets.set(pIdx, 0);
        }
      }
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const zi = r[12] ?? 0;
        if (this.activeZoneIdx >= 0 && zi !== this.activeZoneIdx) continue;
        const pi = r[0];
        if (!palette[pi]) continue;
        const px = r[1], py = r[2], pz = r[3];
        const ch = chunkMap.get((Math.floor(px / CHUNK_SIZE) + 32768) * 65536 + (Math.floor(py / CHUNK_SIZE) + 32768));
        ch.instIndices[ch.pickOffset] = i;
        ch.instPal[ch.pickOffset] = pi;
        ch.pickOffset++;
        const arr = ch.buffers.get(pi);
        const o = ch.offsets.get(pi);
        const col = (r[11] >>> 0);
        arr[o] = px; arr[o + 1] = py; arr[o + 2] = pz;
        arr[o + 3] = r[4]; arr[o + 4] = r[5]; arr[o + 5] = r[6]; arr[o + 6] = r[7];
        arr[o + 7] = r[8]; arr[o + 8] = r[9]; arr[o + 9] = r[10];
        arr[o + 10] = ((col >>> 24) & 0xff) / 255;
        arr[o + 11] = ((col >>> 16) & 0xff) / 255;
        arr[o + 12] = ((col >>> 8) & 0xff) / 255;
        ch.offsets.set(pi, o + 13);
      }
    }

    const toPreload = [];
    for (const pi of usedPalettes) {
      if (proxies[pi]?.meshFile) toPreload.push(proxies[pi]);
    }

    let total = 0;
    for (const ch of chunkMap.values()) {
      const batches = [];
      for (const [pIdx, arr] of ch.buffers.entries()) {
        const count = arr.length / 13;
        if (count <= 0) continue;
        const instVbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
        gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        const maxExtent = (palExt[pIdx] || 150) * (ch.maxScale.get(pIdx) || 1.0);
        const isSpline = Boolean(proxies[pIdx].catId && String(proxies[pIdx].catId).toLowerCase().startsWith("spline_"));
        batches.push({
          pal: palette[pIdx],
          proxy: proxies[pIdx],
          count,
          instVbo,
          maxExtent,
          isSpline,
          _vao: null,
          _vaoGpu: null,
        });
      }
      if (!batches.length) continue;
      const cx = (ch.minX + ch.maxX) * 0.5;
      const cy = (ch.minY + ch.maxY) * 0.5;
      const cz = (ch.minZ + ch.maxZ) * 0.5;
      const radius = Math.hypot(ch.maxX - cx, ch.maxY - cy, ch.maxZ - cz);
      total += ch.totalCount;
      this.chunks.push({
        min: [ch.minX, ch.minY, ch.minZ],
        max: [ch.maxX, ch.maxY, ch.maxZ],
        center: [cx, cy, cz],
        radius,
        totalCount: ch.totalCount,
        batches,
        instIndices: ch.instIndices,
        instPal: ch.instPal,
      });
    }
    this.totalRenderedInstances = total;
    this.meshLoader.preload(toPreload);
  }

  _loop(nowMs) {
    const dt = Math.min(0.1, (nowMs - this.lastFrameMs) * 0.001);
    this.lastFrameMs = nowMs;

    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === "TEXTAREA" || activeTag === "INPUT" || activeTag === "SELECT";
    const vpActive = this.isCaptured || document.activeElement === this.wrapEl;
    if (vpActive && !isTyping && this.keys.size > 0) {
      const boost = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 3.2 : 1.0;
      const speed = 7500 * this.flySpeedMult * boost * dt;
      const basis = eulerToBasis(this.flyPitch, this.flyYaw, 0);
      let moved = false;
      if (this.keys.has("KeyW")) { this.flyPos[0] += basis.fwd[0] * speed; this.flyPos[1] += basis.fwd[1] * speed; this.flyPos[2] += basis.fwd[2] * speed; moved = true; }
      if (this.keys.has("KeyS")) { this.flyPos[0] -= basis.fwd[0] * speed; this.flyPos[1] -= basis.fwd[1] * speed; this.flyPos[2] -= basis.fwd[2] * speed; moved = true; }
      if (this.keys.has("KeyD")) { this.flyPos[0] += basis.right[0] * speed; this.flyPos[1] += basis.right[1] * speed; this.flyPos[2] += basis.right[2] * speed; moved = true; }
      if (this.keys.has("KeyA")) { this.flyPos[0] -= basis.right[0] * speed; this.flyPos[1] -= basis.right[1] * speed; this.flyPos[2] -= basis.right[2] * speed; moved = true; }
      if (this.keys.has("KeyE")) { this.flyPos[2] += speed; moved = true; }
      if (this.keys.has("KeyQ")) { this.flyPos[2] -= speed; moved = true; }
      if (moved) {
        this.cameraFollowsSpline = false;
        this._markMoving();
        this.dirty = true;
      }
    }

    if (this.dirty) {
      this.dirty = false;
      this._render();
    }
    requestAnimationFrame(this._loop);
  }

  _render() {
    const gl = this.gl;
    const w = this.glCanvas.width;
    const h = this.glCanvas.height;
    if (w <= 0 || h <= 0) return;

    const preset = QUALITY_PRESETS[this.qualityKey] || QUALITY_PRESETS.auto;
    const eye = this.flyPos;
    const roll = this.mode === "camera" ? this.flyRoll : 0;
    const b = eulerToBasis(this.flyPitch, this.flyYaw, roll);
    const fovDeg = this.flyFov;
    this.lastEye = eye;
    const aspect = w / Math.max(1, h);
    const view = makeViewMatrix(eye, b);
    const proj = makePerspective(Math.max(15, Math.min(125, fovDeg)) * DEG2RAD, aspect, 80, Math.max(300000, preset.drawDist + 60000));
    const vp = mulMat4(proj, view);
    this.lastViewProj = vp;

    gl.viewport(0, 0, w, h);
    gl.clearColor(0.055, 0.075, 0.115, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    // Subtle ground grid (dedicated VAO)
    if (this.gridVao && this.gridVertCount > 0) {
      gl.useProgram(this.gridProg);
      gl.uniformMatrix4fv(this.gridLocVP, false, vp);
      gl.uniform4f(this.gridLocCol, 0.22, 0.30, 0.42, 0.45);
      gl.bindVertexArray(this.gridVao);
      gl.drawArrays(gl.LINES, 0, this.gridVertCount);
    }

    // Instanced scene meshes (cached VAOs + angular/distance culling + smart LOD)
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.locVP, false, vp);
    gl.uniform3f(this.locCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(this.locFog, 0.055, 0.075, 0.115);

    const frustum = extractFrustumPlanes(vp);
    const useLod = this.totalRenderedInstances > 120000;
    const lodHeavy = this.isMoving ? preset.lodHeavyDist * 0.72 : preset.lodHeavyDist;
    const lodAll = this.isMoving ? preset.lodAllDist * 0.72 : preset.lodAllDist;
    let drawCalls = 0;
    let drawnInstances = 0;

    for (const ch of this.chunks) {
      if (!aabbInFrustum(frustum, ch.min, ch.max)) continue;
      const dx = ch.center[0] - eye[0];
      const dy = ch.center[1] - eye[1];
      const dz = ch.center[2] - eye[2];
      const dist = Math.max(0, Math.hypot(dx, dy, dz) - ch.radius);
      if (dist > preset.drawDist) continue;
      const heavyLod = useLod && dist > lodHeavy;
      const farLod = useLod && dist > lodAll;

      for (const batch of ch.batches) {
        if (shouldCullBatch(dist, batch.maxExtent, batch.count, batch.proxy.kind, preset, this.isMoving)) {
          continue;
        }
        let gpu;
        if (batch.isSpline) {
          gpu = farLod
            ? this.meshLoader.getLowSplineMesh(batch.proxy.catId)
            : this.meshLoader.getSplineMesh(batch.proxy.catId);
          if (!gpu) gpu = this.meshLoader.getMesh(batch.proxy);
        } else {
          const realGpu = this.meshLoader.getMesh(batch.proxy);
          const tris = realGpu?.triCount || 0;
          const downgrade = farLod ? (tris > 120) : (heavyLod && tris > 400);
          gpu = downgrade
            ? this.meshLoader.getFallbackBox(
                batch.proxy.bounds.min,
                batch.proxy.bounds.max,
                this.meshLoader._categoryColor(batch.proxy.kind),
                batch.proxy.kind === "sign" ? 5 : 1,
              )
            : realGpu;
        }
        if (!gpu) continue;
        gl.bindVertexArray(this._getBatchVao(batch, gpu));

        const isSign = batch.proxy.kind === "sign";
        for (const sec of gpu.sections) {
          const isSignScreen = sec.role === 5;
          let useTint = isSignScreen ? 1.0 : (sec.role === 1 ? 0.55 : 0.18);
          let emissive = isSignScreen ? 1.0 : 0.0;
          if (isSign && !isSignScreen) {
            useTint = 0.68;
            emissive = 0.42;
          }
          if (isSign && isSignScreen) {
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(-2.0, -4.0);
          }
          gl.uniform1f(this.locUseTint, useTint);
          gl.uniform1f(this.locEmissive, emissive);
          gl.uniform3f(this.locBaseCol, sec.color[0], sec.color[1], sec.color[2]);
          gl.drawElementsInstanced(
            gl.TRIANGLES,
            sec.indexCount,
            gpu.indexType,
            sec.firstIndex * gpu.indexBytes,
            batch.count,
          );
          if (isSign && isSignScreen) {
            gl.disable(gl.POLYGON_OFFSET_FILL);
          }
          drawCalls++;
        }
        drawnInstances += batch.count;
      }
    }

    gl.bindVertexArray(null);
    this.lastDrawCalls = drawCalls;
    this.lastDrawnInstances = drawnInstances;

    const nowMs = performance.now();
    const frameDelta = Math.max(1, nowMs - this._lastRenderMs);
    this._lastRenderMs = nowMs;
    const instFps = Math.min(240, 1000 / frameDelta);
    this.fps = this.fps * 0.75 + instFps * 0.25;
    if (nowMs - this._lastPerfEmitMs >= 400) {
      this._lastPerfEmitMs = nowMs;
      this.callbacks.onPerfStats?.({
        fps: Math.round(this.fps),
        drawnInstances,
        drawCalls,
      });
    }

    this._renderHud(vp, this.hudCanvas.width, this.hudCanvas.height);
  }

  _project(vp, p, w, h) {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const z = vp[2] * p[0] + vp[6] * p[1] + vp[10] * p[2] + vp[14];
    const cw = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    if (cw <= 1.0) return null;
    const ndcX = x / cw;
    const ndcY = y / cw;
    const ndcZ = z / cw;
    if (ndcZ < -1 || ndcZ > 1) return null;
    return [(ndcX * 0.5 + 0.5) * w, (0.5 - ndcY * 0.5) * h, cw];
  }

  _renderHud(vp, w, h) {
    const ctx = this.hudCtx;
    ctx.clearRect(0, 0, w, h);
    this.kfHitTargets = [];
    this.lmHitTargets = [];

    if (this.mode === "camera") {
      // Viewfinder border
      ctx.strokeStyle = this.isCaptured ? "#38bdf8" : "rgba(56, 189, 248, 0.55)";
      ctx.lineWidth = this.isCaptured ? 2.5 : 2;
      ctx.strokeRect(12, 12, w - 24, h - 24);
      ctx.fillStyle = "rgba(224, 242, 254, 0.88)";
      ctx.font = "bold 12px ui-monospace, monospace";
      const tag = this.cameraFollowsSpline ? "SPLINE" : "FREE FRAME";
      ctx.fillText(`CAMERA VIEW · ${tag} · t=${this.currentTimeSec.toFixed(2)}s · FOV ${Math.round(this.flyFov)}°`, 22, 32);
      if (this.showSignLabels) this._drawSignLabels(ctx, vp, w, h);
      if (this.inspectedHit) this._drawInspectedOBB(ctx, vp, w, h, this.inspectedHit);
      return;
    }

    // Landmark pins
    if (this.scene?.landmarks) {
      ctx.font = "600 11px system-ui, sans-serif";
      for (const lm of this.scene.landmarks) {
        if (this.activeZoneIdx >= 0 && lm.zoneIdx !== this.activeZoneIdx) continue;
        const sc = this._project(vp, [lm.pos[0], lm.pos[1], lm.pos[2] + 600], w, h);
        if (!sc || sc[0] < -40 || sc[0] > w + 40 || sc[1] < -20 || sc[1] > h + 20) continue;
        ctx.fillStyle = lm.kind === "pioneer" ? "#f59e0b" : "#2dd4bf";
        ctx.beginPath();
        ctx.arc(sc[0], sc[1], 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(10, 14, 22, 0.78)";
        const tw = ctx.measureText(lm.name).width;
        ctx.fillRect(sc[0] + 6, sc[1] - 9, tw + 8, 16);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(lm.name, sc[0] + 10, sc[1] + 3);
        this.lmHitTargets.push({ x: sc[0], y: sc[1], lm });
      }
    }

    // Nearby 3D sign text labels (Nova & billboards prioritized, deduplicated)
    if (this.showSignLabels) {
      this._drawSignLabels(ctx, vp, w, h);
    }

    // Camera spline path
    const sorted = [...this.keyframes].sort((a, b) => a.timeSec - b.timeSec);
    if (sorted.length >= 2) {
      const t0 = sorted[0].timeSec;
      const t1 = sorted[sorted.length - 1].timeSec;
      const steps = Math.max(24, sorted.length * 24);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= steps; i++) {
        const t = t0 + ((t1 - t0) * i) / steps;
        const ev = evaluateShotAtTime(sorted, t);
        if (!ev) continue;
        const sc = this._project(vp, ev.pos, w, h);
        if (!sc) { started = false; continue; }
        if (!started) { ctx.moveTo(sc[0], sc[1]); started = true; }
        else ctx.lineTo(sc[0], sc[1]);
      }
      ctx.stroke();
    }

    // Keyframe diamonds & active frustum
    sorted.forEach((kf, idx) => {
      const sc = this._project(vp, kf.pos, w, h);
      if (!sc) return;
      const isSel = kf.id === this.selectedKfId;
      if (isSel) this._drawFrustum(ctx, vp, w, h, kf.pos, kf.rot, kf.fov || 60, "#f59e0b");
      ctx.save();
      ctx.translate(sc[0], sc[1]);
      ctx.rotate(Math.PI / 4);
      const r = isSel ? 8 : 6;
      ctx.fillStyle = kf.poseMode === "auto" ? "#a855f7" : (isSel ? "#f59e0b" : "#0ea5e9");
      ctx.strokeStyle = "#0b0f17";
      ctx.lineWidth = 2;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();
      ctx.font = "bold 11px ui-monospace, monospace";
      ctx.fillStyle = "#fff";
      ctx.fillText(`K${idx + 1}`, sc[0] + 10, sc[1] + 4);
      this.kfHitTargets.push({ x: sc[0], y: sc[1], kfId: kf.id });
    });

    // Playhead camera marker
    const cur = evaluateShotAtTime(sorted, this.currentTimeSec);
    if (cur) {
      this._drawFrustum(ctx, vp, w, h, cur.pos, cur.rot, cur.fov || 60, "#22c55e");
    }

    // Highlight inspected object OBB
    if (this.inspectedHit) {
      this._drawInspectedOBB(ctx, vp, w, h, this.inspectedHit);
    }
  }

  _drawSignLabels(ctx, vp, w, h) {
    if (!this.scene?.signLabels?.length) return;
    // Project only candidates that are inside the viewport, then prioritize + dedupe
    const onScreen = [];
    for (const sl of this.scene.signLabels) {
      const sc = this._project(vp, sl.pos, w, h);
      if (!sc || sc[0] < -60 || sc[0] > w + 60 || sc[1] < -20 || sc[1] > h + 20) continue;
      onScreen.push(sl);
    }
    const chosen = selectVisibleSignLabels(onScreen, this.lastEye, 65000, 30);
    ctx.font = "600 10.5px ui-monospace, SFMono-Regular, monospace";
    for (let i = 0; i < chosen.length; i++) {
      const sl = chosen[i].sl;
      const sc = this._project(vp, sl.pos, w, h);
      if (!sc) continue;
      const text = sl.text || "";
      const shortTxt = text.length > 36 ? text.slice(0, 35) + "…" : text;
      const tw = ctx.measureText(shortTxt).width;
      const bx = sc[0] - tw * 0.5 - 5;
      const by = sc[1] - 20;
      ctx.fillStyle = "rgba(8, 22, 38, 0.88)";
      ctx.fillRect(bx, by, tw + 10, 16);
      ctx.strokeStyle = sl.color ? u32ToHex(sl.color) : "rgba(56, 189, 248, 0.72)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx, by, tw + 10, 16);
      ctx.fillStyle = "#e0f2fe";
      ctx.fillText(shortTxt, bx + 5, by + 11.5);
    }
  }

  _drawInspectedOBB(ctx, vp, w, h, hit) {
    const [x0, y0, z0] = hit.bmin;
    const [x1, y1, z1] = hit.bmax;
    const [sx, sy, sz] = hit.scale;
    const [qx, qy, qz, qw] = hit.quat;
    const [px, py, pz] = hit.pos;
    const localCorners = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    const pts = localCorners.map(([lx, ly, lz]) => {
      const rw = quatRotateVec(qx, qy, qz, qw, lx * sx, ly * sy, lz * sz);
      return this._project(vp, [px + rw[0], py + rw[1], pz + rw[2]], w, h);
    });
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    ctx.save();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (const [a, b] of edges) {
      if (pts[a] && pts[b]) {
        ctx.moveTo(pts[a][0], pts[a][1]);
        ctx.lineTo(pts[b][0], pts[b][1]);
      }
    }
    ctx.stroke();
    const pc = this._project(vp, [px, py, pz], w, h);
    if (pc) {
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(pc[0], pc[1], 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#0b0f17";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawFrustum(ctx, vp, w, h, pos, rot, fovDeg, color) {
    const b = eulerToBasis(rot.pitch, rot.yaw, rot.roll);
    const d = 1400;
    const halfH = Math.tan((fovDeg * 0.5) * DEG2RAD) * d * 0.65;
    const halfW = halfH * (16 / 9);
    const c = [pos[0] + b.fwd[0] * d, pos[1] + b.fwd[1] * d, pos[2] + b.fwd[2] * d];
    const corners = [
      [c[0] - b.right[0] * halfW + b.up[0] * halfH, c[1] - b.right[1] * halfW + b.up[1] * halfH, c[2] - b.right[2] * halfW + b.up[2] * halfH],
      [c[0] + b.right[0] * halfW + b.up[0] * halfH, c[1] + b.right[1] * halfW + b.up[1] * halfH, c[2] + b.right[2] * halfW + b.up[2] * halfH],
      [c[0] + b.right[0] * halfW - b.up[0] * halfH, c[1] + b.right[1] * halfW - b.up[1] * halfH, c[2] + b.right[2] * halfW - b.up[2] * halfH],
      [c[0] - b.right[0] * halfW - b.up[0] * halfH, c[1] - b.right[1] * halfW - b.up[1] * halfH, c[2] - b.right[2] * halfW - b.up[2] * halfH],
    ];
    const p0 = this._project(vp, pos, w, h);
    const pcs = corners.map((pt) => this._project(vp, pt, w, h));
    if (!p0 || pcs.some((x) => !x)) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(p0[0], p0[1]); ctx.lineTo(pcs[i][0], pcs[i][1]);
      const nxt = pcs[(i + 1) % 4];
      ctx.moveTo(pcs[i][0], pcs[i][1]); ctx.lineTo(nxt[0], nxt[1]);
    }
    ctx.stroke();
  }

  _handleResize() {
    const rect = this.glCanvas.parentElement.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this.hudCanvas.width = w;
    this.hudCanvas.height = h;
    this._syncGlBackingStore();
    this.dirty = true;
  }

  _bindEvents() {
    const el = this.hudCanvas;
    window.addEventListener("resize", () => this._handleResize());
    window.addEventListener("keydown", (e) => {
      if (e.key === "Alt") this.wrapEl?.classList.add("alt-inspect");
      if (this.isCaptured || document.activeElement === this.wrapEl) {
        this.keys.add(e.code);
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.key === "Alt") this.wrapEl?.classList.remove("alt-inspect");
      this.keys.delete(e.code);
    });
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.wrapEl?.classList.remove("alt-inspect");
    });

    // Suppress context menu everywhere inside the viewport wrap or while mouse-captured.
    this.wrapEl?.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("contextmenu", (e) => {
      if (this.isCaptured) e.preventDefault();
    });

    document.addEventListener("pointerlockchange", () => {
      const locked = document.pointerLockElement === el;
      this.isCaptured = locked;
      this.wrapEl?.classList.toggle("captured", locked);
      if (!locked) {
        this.keys.clear();
      }
      this.callbacks.onCaptureChange?.(locked);
      this.dirty = true;
    });

    el.addEventListener("mousedown", (e) => {
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // Right-click captures mouse entirely until left-click or Esc.
      if (e.button === 2) {
        e.preventDefault();
        if (document.activeElement && document.activeElement !== this.wrapEl) {
          document.activeElement.blur?.();
        }
        this.wrapEl?.focus?.();
        if (document.pointerLockElement !== el && el.requestPointerLock) {
          try {
            const p = el.requestPointerLock();
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch { /* ignore unsupported lock errors */ }
        }
        return;
      }

      if (e.button === 0) {
        // Alt + Left-Click inspects the 3D object under the cursor (or crosshair if mouse-captured).
        if (e.altKey) {
          e.preventDefault();
          const pickX = this.isCaptured ? this.hudCanvas.width * 0.5 : mx;
          const pickY = this.isCaptured ? this.hudCanvas.height * 0.5 : my;
          if (this.isCaptured) {
            document.exitPointerLock?.();
          }
          const hit = this.pickAtScreen(pickX, pickY);
          this.callbacks.onInspectHit?.(hit);
          return;
        }
        // Left-click releases pointer lock without accidentally clicking a node.
        if (this.isCaptured) {
          e.preventDefault();
          document.exitPointerLock?.();
          return;
        }
        if (document.activeElement && document.activeElement !== this.wrapEl) {
          document.activeElement.blur?.();
        }
        this.wrapEl?.focus?.();
        if (this.mode === "nodes") {
          for (const ht of this.kfHitTargets) {
            if (Math.hypot(mx - ht.x, my - ht.y) <= 13) {
              this.callbacks.onSelectKeyframe?.(ht.kfId);
              return;
            }
          }
          for (const ht of this.lmHitTargets) {
            if (Math.hypot(mx - ht.x, my - ht.y) <= 12) {
              this.jumpToPoint(ht.lm.pos, 6000);
              return;
            }
          }
        }
      }
    });

    window.addEventListener("mousemove", (e) => {
      if (!this.isCaptured) return;
      const dx = Math.max(-150, Math.min(150, e.movementX || 0));
      const dy = Math.max(-150, Math.min(150, e.movementY || 0));
      if (dx === 0 && dy === 0) return;
      this.flyYaw += dx * 0.18;
      this.flyPitch = Math.max(-89, Math.min(89, this.flyPitch - dy * 0.18));
      this.cameraFollowsSpline = false;
      this._markMoving();
      this.dirty = true;
    });

    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      this.flySpeedMult = Math.max(0.2, Math.min(12.0, Number((this.flySpeedMult * factor).toFixed(2))));
      this.callbacks.onSpeedChange?.(this.flySpeedMult);
    }, { passive: false });

    // Touch fallback for mobile (1-finger look, 2-finger pinch dolly forward/back)
    el.addEventListener("touchstart", (e) => {
      this.wrapEl?.focus?.();
      if (e.touches.length === 1) {
        this.touchActive = true;
        this.lastTouch = [e.touches[0].clientX, e.touches[0].clientY];
      } else if (e.touches.length === 2) {
        this.touchActive = false;
        this.pinchDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
      }
    }, { passive: true });
    el.addEventListener("touchmove", (e) => {
      if (e.touches.length === 1 && this.touchActive) {
        const dx = e.touches[0].clientX - this.lastTouch[0];
        const dy = e.touches[0].clientY - this.lastTouch[1];
        this.lastTouch = [e.touches[0].clientX, e.touches[0].clientY];
        this.flyYaw += dx * 0.25;
        this.flyPitch = Math.max(-89, Math.min(89, this.flyPitch - dy * 0.25));
        this.cameraFollowsSpline = false;
        this._markMoving();
        this.dirty = true;
      } else if (e.touches.length === 2) {
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
        if (this.pinchDist > 10 && d > 10) {
          const delta = (d - this.pinchDist) * 28 * this.flySpeedMult;
          const f = eulerToForward(this.flyPitch, this.flyYaw);
          this.flyPos[0] += f[0] * delta;
          this.flyPos[1] += f[1] * delta;
          this.flyPos[2] += f[2] * delta;
          this.cameraFollowsSpline = false;
          this._markMoving();
          this.dirty = true;
        }
        this.pinchDist = d;
      }
    }, { passive: true });
    el.addEventListener("touchend", () => { this.touchActive = false; this.pinchDist = 0; });
  }
}
