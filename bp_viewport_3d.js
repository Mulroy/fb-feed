// Multi-instance 60+ FPS WebGL2 + 2D Overlay CAD Viewport for 3D Blueprint Builder.
// UE Coordinates: X=forward, Y=right, Z=up (cm).

import { BpMeshLoader } from "./bp_mesh_loader.js?v=20261223_1128";
import { decodeAssetToken } from "./bp_sbp_codec.js?v=20261223_1128";

export const BIOME_BACKGROUNDS = [
  {
    id: "dark",
    label: "Dark Studio",
    lightGrid: false,
    style: 0,
    skyTop: [0.035, 0.048, 0.082],
    skyHorizon: [0.065, 0.090, 0.145],
    groundNear: [0.030, 0.042, 0.070],
    groundFar: [0.048, 0.065, 0.105],
    hillA: [0.055, 0.075, 0.120],
    hillB: [0.040, 0.055, 0.092],
    sunColor: [0.22, 0.42, 0.72],
    sunDir: [0.55, 0.62, 0.42],
  },
  {
    id: "grassy",
    label: "Grassy Fields",
    lightGrid: true,
    style: 1,
    skyTop: [0.30, 0.56, 0.86],
    skyHorizon: [0.76, 0.86, 0.90],
    groundNear: [0.19, 0.33, 0.14],
    groundFar: [0.33, 0.49, 0.24],
    hillA: [0.29, 0.47, 0.23],
    hillB: [0.21, 0.36, 0.17],
    sunColor: [1.0, 0.93, 0.74],
    sunDir: [0.65, 0.48, 0.36],
  },
  {
    id: "desert",
    label: "Dune Desert",
    lightGrid: true,
    style: 2,
    skyTop: [0.34, 0.54, 0.82],
    skyHorizon: [0.92, 0.82, 0.66],
    groundNear: [0.64, 0.47, 0.30],
    groundFar: [0.80, 0.64, 0.44],
    hillA: [0.75, 0.58, 0.40],
    hillB: [0.64, 0.45, 0.30],
    sunColor: [1.0, 0.86, 0.62],
    sunDir: [-0.55, 0.68, 0.32],
  },
  {
    id: "spire",
    label: "Spire Coast",
    lightGrid: true,
    style: 3,
    skyTop: [0.36, 0.58, 0.84],
    skyHorizon: [0.93, 0.78, 0.72],
    groundNear: [0.12, 0.34, 0.46],
    groundFar: [0.24, 0.52, 0.62],
    hillA: [0.52, 0.46, 0.50],
    hillB: [0.35, 0.34, 0.40],
    sunColor: [1.0, 0.76, 0.56],
    sunDir: [0.40, -0.75, 0.24],
  },
  {
    id: "titan",
    label: "Titan Forest",
    lightGrid: false,
    style: 4,
    skyTop: [0.18, 0.34, 0.44],
    skyHorizon: [0.52, 0.68, 0.66],
    groundNear: [0.11, 0.20, 0.15],
    groundFar: [0.19, 0.32, 0.24],
    hillA: [0.16, 0.28, 0.22],
    hillB: [0.10, 0.18, 0.14],
    sunColor: [0.88, 0.94, 0.78],
    sunDir: [0.52, 0.52, 0.44],
  },
  {
    id: "northern",
    label: "Northern Forest",
    lightGrid: true,
    style: 1,
    skyTop: [0.26, 0.48, 0.74],
    skyHorizon: [0.80, 0.82, 0.78],
    groundNear: [0.16, 0.28, 0.16],
    groundFar: [0.32, 0.42, 0.24],
    hillA: [0.24, 0.36, 0.22],
    hillB: [0.17, 0.26, 0.16],
    sunColor: [1.0, 0.85, 0.65],
    sunDir: [-0.62, -0.45, 0.30],
  },
  {
    id: "red_bamboo",
    label: "Red Bamboo",
    lightGrid: false,
    style: 4,
    skyTop: [0.30, 0.22, 0.38],
    skyHorizon: [0.82, 0.58, 0.56],
    groundNear: [0.28, 0.14, 0.18],
    groundFar: [0.46, 0.22, 0.26],
    hillA: [0.42, 0.18, 0.24],
    hillB: [0.26, 0.12, 0.18],
    sunColor: [1.0, 0.70, 0.62],
    sunDir: [0.68, -0.35, 0.28],
  },
  {
    id: "crater",
    label: "Blue Crater",
    lightGrid: false,
    style: 2,
    skyTop: [0.11, 0.18, 0.34],
    skyHorizon: [0.32, 0.48, 0.64],
    groundNear: [0.08, 0.16, 0.24],
    groundFar: [0.16, 0.29, 0.38],
    hillA: [0.13, 0.23, 0.33],
    hillB: [0.09, 0.15, 0.24],
    sunColor: [0.64, 0.86, 1.0],
    sunDir: [-0.48, 0.62, 0.34],
  },
  {
    id: "swamp",
    label: "Swamp Mist",
    lightGrid: false,
    style: 4,
    skyTop: [0.15, 0.22, 0.20],
    skyHorizon: [0.38, 0.46, 0.40],
    groundNear: [0.10, 0.14, 0.11],
    groundFar: [0.22, 0.28, 0.22],
    hillA: [0.16, 0.22, 0.18],
    hillB: [0.10, 0.15, 0.12],
    sunColor: [0.76, 0.82, 0.64],
    sunDir: [0.30, 0.72, 0.26],
  },
];

const PORT_COLORS = {
  conveyor_input: "#fb923c",
  conveyor_output: "#34d399",
  conveyor_any: "#fbbf24",
  pipe_input: "#22d3ee",
  pipe_output: "#60a5fa",
  pipe_any: "#38bdf8",
  power: "#facc15",
  other: "#c084fc",
};

function portColor(port) {
  if (port.type === "power") return PORT_COLORS.power;
  if (port.type === "conveyor" || port.type === "pipe") {
    return PORT_COLORS[`${port.type}_${port.dir || "any"}`] || PORT_COLORS.other;
  }
  return PORT_COLORS.other;
}

export function hexToRgbNorm(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return [0.7, 0.7, 0.7];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Compute 4-bit quadrant bitmask for 2x1 / 2x2 Unicode block characters in sign preview
// Bits: bit0 = top-left, bit1 = top-right, bit2 = bottom-left, bit3 = bottom-right
export function glyphToQuadMask(ch) {
  switch (ch) {
    case "▀": return 0b0011;
    case "▄": return 0b1100;
    case "▌": return 0b0101;
    case "▐": return 0b1010;
    case "█": return 0b1111;
    case "▘": return 0b0001;
    case "▝": return 0b0010;
    case "▖": return 0b0100;
    case "▗": return 0b1000;
    case "▚": return 0b1001;
    case "▞": return 0b0110;
    case "▛": return 0b0111;
    case "▜": return 0b1011;
    case "▙": return 0b1101;
    case "▟": return 0b1110;
    default: return 0; // solid background
  }
}

export function isPixelArtBlockGlyph(text) {
  const s = String(text ?? "");
  if (s.length === 0) return true;
  if (s.length === 1 && glyphToQuadMask(s) > 0) return true;
  return false;
}

export function composeModelMatrix(pos, quat, scale) {
  const [x, y, z] = pos || [0, 0, 0];
  const [qx, qy, qz, qw] = quat || [0, 0, 0, 1];
  const [sx, sy, sz] = scale || [1, 1, 1];

  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;

  return new Float32Array([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    x, y, z, 1,
  ]);
}

export function transformPointByQuat(v, q) {
  const [vx, vy, vz] = v;
  const [qx, qy, qz, qw] = q || [0, 0, 0, 1];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function invTransformPoint(worldPt, pos, quat) {
  const dx = worldPt[0] - pos[0];
  const dy = worldPt[1] - pos[1];
  const dz = worldPt[2] - pos[2];
  const [qx, qy, qz, qw] = quat || [0, 0, 0, 1];
  return transformPointByQuat([dx, dy, dz], [-qx, -qy, -qz, qw]);
}

const VS_BG_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.9999, 1.0);
}`;

const FS_BG_SRC = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform vec2 uViewport;
uniform float uFocal;
uniform float uOrtho;
uniform float uStyle;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uGroundNear;
uniform vec3 uGroundFar;
uniform vec3 uHillA;
uniform vec3 uHillB;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
out vec4 outColor;

void main() {
  vec3 dir;
  if (uOrtho > 0.5) {
    dir = normalize(uFwd + uRight * (vNdc.x * 0.25) + uUp * (vNdc.y * 0.25));
  } else {
    float vx = vNdc.x * (uViewport.x * 0.5) / max(1.0, uFocal);
    float vy = vNdc.y * (uViewport.y * 0.5) / max(1.0, uFocal);
    dir = normalize(uFwd + uRight * vx + uUp * vy);
  }

  float el = dir.z;
  float az = atan(dir.y, dir.x);

  if (uStyle < 0.5) {
    vec3 col = el >= 0.0
      ? mix(uSkyHorizon, uSkyTop, pow(clamp(el, 0.0, 1.0), 0.72))
      : mix(uSkyHorizon, uGroundNear, smoothstep(0.0, -0.55, el));
    float vig = 1.0 - 0.18 * dot(vNdc, vNdc);
    outColor = vec4(col * vig, 1.0);
    return;
  }

  // Sky dome + soft blurred clouds
  vec3 sky = mix(uSkyHorizon, uSkyTop, pow(clamp(el, 0.0, 1.0), 0.58));
  float cloudBand = smoothstep(0.02, 0.22, el) * (1.0 - smoothstep(0.35, 0.88, el));
  float cloudWave = 0.5 + 0.5 * sin(az * 3.0 + el * 8.0) * cos(az * 2.0 - el * 5.0);
  sky = mix(sky, mix(uSkyHorizon, uSunColor, 0.22), cloudBand * cloudWave * 0.24);

  // Soft solar halo
  float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
  sky += uSunColor * (pow(sunDot, 5.0) * 0.24 + pow(sunDot, 42.0) * 0.42);

  // Out-of-focus distant terrain layers modulated by biome style
  float h1 = 0.03 + 0.038 * sin(az * 2.0 + 0.6) + 0.022 * cos(az * 4.0 - 1.1);
  float h2 = 0.005 + 0.024 * cos(az * 3.0 - 0.4) + 0.015 * sin(az * 6.0 + 1.8);
  if (uStyle > 1.5 && uStyle < 2.5) {
    // Sweeping dunes / mesas
    h1 = 0.02 + 0.030 * sin(az * 2.0 + 0.9) + 0.016 * sin(az * 3.0 - 0.7);
    h2 = -0.01 + 0.018 * cos(az * 2.0 - 1.2);
  } else if (uStyle >= 2.5 && uStyle < 3.5) {
    // Coastal spires silhouette
    float spire = pow(max(0.0, sin(az * 5.0 + 0.4)), 4.0) * 0.075 + pow(max(0.0, cos(az * 3.0 - 0.8)), 6.0) * 0.060;
    h1 = 0.012 + spire;
    h2 = -0.004 + 0.015 * sin(az * 7.0);
  } else if (uStyle >= 3.5) {
    // Misty canopy ridges
    h1 = 0.045 + 0.042 * sin(az * 3.0 + 0.2) + 0.025 * cos(az * 7.0);
    h2 = 0.018 + 0.030 * cos(az * 5.0 - 0.5) + 0.018 * sin(az * 9.0);
  }

  float blurA = 0.095;
  float blurB = 0.075;
  float mask1 = 1.0 - smoothstep(h1 - blurA, h1 + blurA, el);
  float mask2 = 1.0 - smoothstep(h2 - blurB, h2 + blurB, el);
  vec3 col = mix(sky, mix(uHillA, uSkyHorizon, 0.28), mask1 * 0.82);
  col = mix(col, mix(uHillB, uSkyHorizon, 0.14), mask2 * 0.86);

  // Below horizon blurred ground / ocean / mist
  float groundMask = 1.0 - smoothstep(-0.08, 0.05, el);
  vec3 groundCol = mix(uGroundFar, uGroundNear, smoothstep(-0.02, -0.52, el));
  groundCol += uSunColor * (pow(sunDot, 10.0) * (uStyle >= 2.5 && uStyle < 3.5 ? 0.25 : 0.08));
  col = mix(col, groundCol, groundMask);

  // Wide atmospheric horizon mist + soft framing vignette
  float mist = exp(-pow(el * 7.5, 2.0));
  col = mix(col, uSkyHorizon, mist * 0.40);
  float vig = 1.0 - 0.12 * dot(vNdc, vNdc);
  outColor = vec4(clamp(col * vig, 0.0, 1.0), 1.0);
}`;

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uModel;
uniform vec3 uCamPos;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform vec2 uViewport;
uniform float uFocal;
uniform float uDist;
uniform float uOrtho;
out vec3 vWorldPos;
out vec3 vLocalPos;

void main() {
  vLocalPos = aPos;
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;

  vec3 rel = wp.xyz - uCamPos;
  float xCam = dot(rel, uRight);
  float yCam = dot(rel, uUp);
  float zCam = dot(rel, uFwd);

  if (uOrtho > 0.5) {
    float orthoScale = uDist / uFocal;
    float nx = xCam / (orthoScale * uViewport.x * 0.5);
    float ny = yCam / (orthoScale * uViewport.y * 0.5);
    float farHalf = max(80000.0, uDist * 10.0);
    float nz = (zCam - uDist) / farHalf;
    gl_Position = vec4(nx, ny, nz, 1.0);
  } else {
    float nearP = max(10.0, uDist * 0.01);
    float farP = max(120000.0, uDist * 16.0);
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
in vec3 vLocalPos;
uniform vec4 uColor;
uniform vec3 uCamPos;
uniform float uMode;       // 0=lit, 1=xray
uniform float uGhost;      // 0=normal, 1=selected, 2=valid ghost, 3=invalid ghost
uniform float uSliceZMax;
uniform float uSignMode;   // 0=normal, 1=sign quad mask, 2=sign textured text
uniform vec3 uSignFg;
uniform vec3 uSignBg;
uniform float uSignEmissive;
uniform float uSignMask;
uniform sampler2D uSignTex;
uniform vec3 uBoundsMin;
uniform vec3 uBoundsMax;
out vec4 outColor;

void main() {
  if (vWorldPos.z > uSliceZMax) discard;

  if (uSignMode > 0.5) {
    float u = clamp((vLocalPos.x - uBoundsMin.x) / max(1.0, uBoundsMax.x - uBoundsMin.x), 0.0, 1.0);
    float v = 1.0 - clamp((vLocalPos.z - uBoundsMin.z) / max(1.0, uBoundsMax.z - uBoundsMin.z), 0.0, 1.0);
    vec3 col;
    if (uSignMode > 1.5) {
      col = texture(uSignTex, vec2(u, v)).rgb;
    } else {
      int qx = u < 0.5 ? 0 : 1;
      int qy = v < 0.5 ? 0 : 1;
      int bit = qy * 2 + qx;
      int mask = int(uSignMask + 0.5);
      bool useFg = ((mask >> bit) & 1) == 1;
      col = useFg ? uSignFg : uSignBg;
    }
    float glow = 0.85 + clamp(uSignEmissive * 0.14, 0.0, 0.5);
    vec3 lit = col * glow;
    if (uGhost > 0.5 && uGhost < 1.5) lit = mix(lit, vec3(1.0, 0.85, 0.25), 0.14);
    outColor = vec4(lit, 1.0);
    return;
  }

  vec3 dx = dFdx(vWorldPos);
  vec3 dy = dFdy(vWorldPos);
  vec3 n = cross(dx, dy);
  float nLen = length(n);
  n = nLen > 1e-5 ? n / nLen : vec3(0.0, 0.0, 1.0);
  vec3 viewDir = normalize(uCamPos - vWorldPos);
  if (dot(n, viewDir) < 0.0) n = -n;

  if (uMode > 0.5 || uGhost > 1.5) {
    float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 1.5);
    vec3 gc = uGhost > 2.5 ? vec3(0.96, 0.25, 0.25) : (uGhost > 1.5 ? vec3(0.22, 0.85, 0.98) : uColor.rgb);
    float alpha = clamp(uColor.a * (0.38 + 0.72 * fresnel), 0.15, 0.78);
    outColor = vec4(gc * (0.75 + 0.45 * fresnel), alpha);
    return;
  }

  vec3 keyDir = normalize(vec3(0.55, -0.45, 0.70));
  vec3 fillDir = normalize(vec3(-0.6, 0.5, 0.25));
  float key = max(dot(n, keyDir), 0.0);
  float fill = max(dot(n, fillDir), 0.0);
  float hemi = 0.5 + 0.5 * n.z;
  float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 2.2) * 0.2;
  float shade = 0.28 + 0.54 * key + 0.18 * fill + 0.14 * hemi + rim;

  vec3 finalRgb = uColor.rgb * shade;
  if (uGhost > 0.5 && uGhost < 1.5) {
    finalRgb = mix(finalRgb, vec3(0.98, 0.74, 0.18), 0.14);
  }
  outColor = vec4(finalRgb, uColor.a);
}`;

const FS_LINE_SRC = `#version 300 es
precision highp float;
in vec3 vWorldPos;
uniform vec4 uColor;
uniform float uSliceZMax;
out vec4 outColor;
void main() {
  if (vWorldPos.z > uSliceZMax) discard;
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

const IDENTITY_MAT = composeModelMatrix([0, 0, 0], [0, 0, 0, 1], [1, 1, 1]);

export class BpViewport3D {
  constructor(glCanvas, overlayCanvas, opts = {}) {
    this.glCanvas = glCanvas;
    this.canvas = overlayCanvas;
    this.ctx = overlayCanvas.getContext("2d");
    this.gl = glCanvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: false });

    this.callbacks = opts;
    this.meshLoader = new BpMeshLoader(this.gl, () => {
      this.dirty = true;
    }, opts.assetVersion || "");

    this.yaw = -0.78;
    this.pitch = 0.52;
    this.dist = 5200;
    this.target = [0, 0, 300];
    this.projection = "persp";
    this.renderMode = "shaded_edge"; // shaded_edge | solid | xray
    this.biomeId = "dark";
    this.flyMode = false;
    this.flySpeed = 1600; // cm/sec
    this.zSliceMax = 1e9;

    this.dims = [6, 6, 6]; // Mk.3 default
    this.actors = [];
    this.selectedIds = new Set();
    this.catalogByClass = new Map();
    this.swatchBySlot = new Map();
    this.swatchById = new Map();
    this.swatchByPath = new Map();

    this.ghosts = []; // [{ buildable, pos, quat, valid, sign, customization, beamLength }]
    this.splinePreview = null; // { kind, points, startPos, endPos, valid }
    this.alignGuides = []; // [{ a: [x,y,z], b: [x,y,z], color }]
    this.portHighlights = []; // [{ pos, type, dir, snap }]

    this.splineGpuCache = new Map();
    this.signTexCache = new Map();
    this._signCanvas = null;
    this.gizmoHandles = [];
    this.hoveredGizmoId = null;
    this.activeGizmoDragLabel = null;
    this.marqueeRect = null;

    this.keysDown = new Set();
    this.dragState = null;
    this.activeTouches = new Map();
    this.pinchState = null;
    this._touchHadMulti = false;
    this.isCoarsePointer = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
    this.lastFrameTime = performance.now();
    this.dirty = true;
    this.rafId = 0;

    this._initGL();
    this._bindEvents();
    this._resizeObserver = new ResizeObserver(() => {
      this.dirty = true;
    });
    this._resizeObserver.observe(this.glCanvas);
    this._startLoop();
  }

  _initGL() {
    const gl = this.gl;
    if (!gl) return;
    this.bgProg = createProgram(gl, VS_BG_SRC, FS_BG_SRC);
    this.meshProg = createProgram(gl, VS_SRC, FS_MESH_SRC);
    this.lineProg = createProgram(gl, VS_SRC, FS_LINE_SRC);
    const loc = (p, names) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)]));
    this.uBg = loc(this.bgProg, [
      "uRight", "uUp", "uFwd", "uViewport", "uFocal", "uOrtho", "uStyle",
      "uSkyTop", "uSkyHorizon", "uGroundNear", "uGroundFar", "uHillA", "uHillB", "uSunColor", "uSunDir",
    ]);
    this.bgVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bgVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    this.uMesh = loc(this.meshProg, [
      "uModel", "uCamPos", "uRight", "uUp", "uFwd", "uViewport", "uFocal", "uDist", "uOrtho",
      "uColor", "uMode", "uGhost", "uSliceZMax", "uSignMode", "uSignFg", "uSignBg",
      "uSignEmissive", "uSignMask", "uSignTex", "uBoundsMin", "uBoundsMax",
    ]);
    this.uLine = loc(this.lineProg, [
      "uModel", "uCamPos", "uRight", "uUp", "uFwd", "uViewport", "uFocal", "uDist", "uOrtho",
      "uColor", "uSliceZMax",
    ]);
    this.lineScratchVbo = gl.createBuffer();
  }

  setCatalog(catalog) {
    this.catalogByClass.clear();
    this.swatchBySlot.clear();
    this.swatchById.clear();
    this.swatchByPath.clear();
    for (const b of catalog?.buildables || []) {
      this.catalogByClass.set(b.className, b);
    }
    for (const sw of catalog?.swatches || []) {
      if (sw.id) this.swatchById.set(sw.id, sw);
      if (sw.classPath) {
        this.swatchByPath.set(sw.classPath, sw);
        this.swatchByPath.set(decodeAssetToken(sw.classPath), sw);
      }
      if (/^SwatchDesc_(Slot\d+|Custom)$/i.test(sw.id || "")) {
        this.swatchBySlot.set(sw.slot, sw);
      }
    }
    this.dirty = true;
  }

  setScene({ dims, actors, selectedIds }) {
    if (dims) this.dims = dims;
    if (actors) this.actors = actors;
    if (selectedIds) this.selectedIds = selectedIds;
    this.dirty = true;
  }

  setGhosts(ghosts) {
    this.ghosts = ghosts || [];
    this.dirty = true;
  }

  setSplinePreview(sp) {
    this.splinePreview = sp || null;
    this.dirty = true;
  }

  setAlignGuides(guides) {
    this.alignGuides = guides || [];
    this.dirty = true;
  }

  cancelActiveDrag() {
    this.dragState = null;
    this.marqueeRect = null;
    this.activeGizmoDragLabel = null;
    this.glCanvas.style.cursor = this.hoveredGizmoId ? "grab" : "";
    this.dirty = true;
  }

  setZSlice(zMax) {
    this.zSliceMax = zMax >= 5900 ? 1e9 : zMax;
    this.dirty = true;
  }

  setFlyMode(flag) {
    this.flyMode = !!flag;
    this.dirty = true;
  }

  setBiomeBackground(id) {
    const valid = BIOME_BACKGROUNDS.find((b) => b.id === id);
    this.biomeId = valid ? valid.id : "dark";
    this.dirty = true;
  }

  _getActiveBiome() {
    return BIOME_BACKGROUNDS.find((b) => b.id === this.biomeId) || BIOME_BACKGROUNDS[0];
  }

  setPresetView(preset) {
    const cx = 0;
    const cy = 0;
    const cz = Math.min(400, this.dims[2] * 200);
    if (preset === "iso") {
      this.yaw = -0.78;
      this.pitch = 0.52;
      this.projection = "persp";
      this.target = [cx, cy, cz];
      this.dist = Math.max(this.dims[0], this.dims[1]) * 950;
    } else if (preset === "top") {
      this.yaw = Math.PI;
      this.pitch = 1.565;
      this.projection = "ortho";
      this.target = [cx, cy, 0];
    } else if (preset === "front") {
      this.yaw = 0;
      this.pitch = 0.002;
      this.projection = "ortho";
      this.target = [cx, cy, cz];
    } else if (preset === "right") {
      this.yaw = Math.PI / 2;
      this.pitch = 0.002;
      this.projection = "ortho";
      this.target = [cx, cy, cz];
    }
    this.dirty = true;
  }

  frameActors(actors) {
    const list = actors || this.actors || [];
    if (!list.length) {
      this.setPresetView("iso");
      return;
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const act of list) {
      const p = act.pos || [0, 0, 0];
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
    }
    const spanX = Math.max(800, maxX - minX + 400);
    const spanY = Math.max(800, maxY - minY + 400);
    const spanZ = Math.max(400, maxZ - minZ + 200);
    this.yaw = -0.78;
    this.pitch = 0.52;
    this.projection = "persp";
    this.target = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, Math.max(100, (minZ + maxZ) * 0.5)];
    const radius = Math.max(600, Math.hypot(spanX, spanY, spanZ) * 0.5);
    this.dist = Math.min(40000, Math.max(900, radius * 2.1));
    this.dirty = true;
  }

  toggleProjection() {
    this.projection = this.projection === "ortho" ? "persp" : "ortho";
    this.dirty = true;
    return this.projection;
  }

  cycleRenderMode() {
    const order = ["shaded_edge", "solid", "xray"];
    this.renderMode = order[(order.indexOf(this.renderMode) + 1) % order.length];
    this.dirty = true;
    return this.renderMode;
  }

  captureSnapshotDataUrl(mime = "image/jpeg", quality = 0.82) {
    this._render();
    try {
      return this.glCanvas.toDataURL(mime, quality);
    } catch {
      return "";
    }
  }

  captureMultiAngleSnapshots(actors = null, mime = "image/jpeg", quality = 0.85) {
    const list = actors || this.actors || [];
    if (!list.length) {
      const url = this.captureSnapshotDataUrl(mime, quality);
      return url ? [{ label: "3/4 Hero", dataUrl: url }] : [];
    }

    const saved = {
      yaw: this.yaw,
      pitch: this.pitch,
      projection: this.projection,
      target: [...this.target],
      dist: this.dist,
    };

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const act of list) {
      const p = act.pos || [0, 0, 0];
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
    }
    const spanX = Math.max(800, maxX - minX + 400);
    const spanY = Math.max(800, maxY - minY + 400);
    const spanZ = Math.max(400, maxZ - minZ + 200);
    const center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, Math.max(100, (minZ + maxZ) * 0.5)];
    const radius = Math.max(600, Math.hypot(spanX, spanY, spanZ) * 0.5);
    const dist = Math.min(40000, Math.max(900, radius * 2.15));

    const angles = [
      { label: "3/4 Hero", yaw: -0.78, pitch: 0.45 },
      { label: "Front (+X)", yaw: 0, pitch: 0.08 },
      { label: "Right Side (+Y)", yaw: Math.PI / 2, pitch: 0.08 },
    ];

    const out = [];
    try {
      this.projection = "persp";
      this.target = center;
      this.dist = dist;
      for (const ang of angles) {
        this.yaw = ang.yaw;
        this.pitch = ang.pitch;
        this._render();
        const dataUrl = this.glCanvas.toDataURL(mime, quality);
        if (dataUrl) out.push({ label: ang.label, dataUrl });
      }
    } catch {
      // Fallback to current view if capture fails
    } finally {
      this.yaw = saved.yaw;
      this.pitch = saved.pitch;
      this.projection = saved.projection;
      this.target = saved.target;
      this.dist = saved.dist;
      this._render();
    }
    return out;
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
    const fLen = Math.hypot(this.target[0] - camPos[0], this.target[1] - camPos[1], this.target[2] - camPos[2]) || 1;
    const fwd = [
      (this.target[0] - camPos[0]) / fLen,
      (this.target[1] - camPos[1]) / fLen,
      (this.target[2] - camPos[2]) / fLen,
    ];
    // UE Left-Handed (X=forward, Y=right, Z=up): right = worldUp x fwd, up = fwd x right
    let rx = -fwd[1];
    let ry = fwd[0];
    let rz = 0;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    const right = [rx / rLen, ry / rLen, rz / rLen];
    const up = [
      fwd[1] * right[2] - fwd[2] * right[1],
      fwd[2] * right[0] - fwd[0] * right[2],
      fwd[0] * right[1] - fwd[1] * right[0],
    ];
    return { camPos, fwd, right, up };
  }

  _focalPx(w, h) {
    return Math.min(w, h) * 1.15;
  }

  project(worldPt, basis, w, h) {
    const rel = [
      worldPt[0] - basis.camPos[0],
      worldPt[1] - basis.camPos[1],
      worldPt[2] - basis.camPos[2],
    ];
    const xCam = rel[0] * basis.right[0] + rel[1] * basis.right[1] + rel[2] * basis.right[2];
    const yCam = rel[0] * basis.up[0] + rel[1] * basis.up[1] + rel[2] * basis.up[2];
    const zCam = rel[0] * basis.fwd[0] + rel[1] * basis.fwd[1] + rel[2] * basis.fwd[2];
    const focal = this._focalPx(w, h);
    if (this.projection === "ortho") {
      const s = this.dist / focal;
      return { x: w * 0.5 + xCam / s, y: h * 0.5 - yCam / s, z: zCam, visible: true };
    }
    if (zCam <= 12) return { x: -9999, y: -9999, z: zCam, visible: false };
    return {
      x: w * 0.5 + (xCam * focal) / zCam,
      y: h * 0.5 - (yCam * focal) / zCam,
      z: zCam,
      visible: true,
    };
  }

  screenRay(clientX, clientY) {
    const rect = this.glCanvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const w = rect.width || 1;
    const h = rect.height || 1;
    const focal = this._focalPx(w, h);
    const basis = this._cameraBasis();
    const nx = sx - w * 0.5;
    const ny = -(sy - h * 0.5);
    if (this.projection === "ortho") {
      const s = this.dist / focal;
      const origin = [
        basis.camPos[0] + basis.right[0] * nx * s + basis.up[0] * ny * s,
        basis.camPos[1] + basis.right[1] * nx * s + basis.up[1] * ny * s,
        basis.camPos[2] + basis.right[2] * nx * s + basis.up[2] * ny * s,
      ];
      return { origin, dir: basis.fwd, sx, sy, w, h };
    }
    const dx = basis.right[0] * nx + basis.up[0] * ny + basis.fwd[0] * focal;
    const dy = basis.right[1] * nx + basis.up[1] * ny + basis.fwd[1] * focal;
    const dz = basis.right[2] * nx + basis.up[2] * ny + basis.fwd[2] * focal;
    const len = Math.hypot(dx, dy, dz) || 1;
    return { origin: basis.camPos, dir: [dx / len, dy / len, dz / len], sx, sy, w, h };
  }

  // Raycast against all visible actors (OBB) + floor plane Z=0
  raycastScene(clientX, clientY, ignoreIds = null) {
    const ray = this.screenRay(clientX, clientY);
    let bestActorHit = null;
    let bestT = Infinity;

    for (const act of this.actors) {
      if (ignoreIds && ignoreIds.has(act.id)) continue;
      if ((act.pos?.[2] ?? 0) > this.zSliceMax) continue;
      const bld = this._findBuildable(act);
      let bmin = bld?.bounds?.min || [-100, -100, 0];
      let bmax = bld?.bounds?.max || [100, 100, 100];

      // Special OBB bounds for splines / wires / lifts
      if (act.splinePoints && act.splinePoints.length >= 2) {
        const pts = act.splinePoints;
        let mn = [Infinity, Infinity, Infinity];
        let mx = [-Infinity, -Infinity, -Infinity];
        for (const p of pts) {
          for (let k = 0; k < 3; k++) {
            mn[k] = Math.min(mn[k], p.pos[k] - 80);
            mx[k] = Math.max(mx[k], p.pos[k] + 80);
          }
        }
        bmin = mn; bmax = mx;
      } else if (act.wire?.startPos && act.wire?.endPos) {
        const lOrigin = act.pos || [0, 0, 0];
        const s = act.wire.startPos, e = act.wire.endPos;
        bmin = [Math.min(s[0], e[0]) - lOrigin[0] - 40, Math.min(s[1], e[1]) - lOrigin[1] - 40, Math.min(s[2], e[2]) - lOrigin[2] - 120];
        bmax = [Math.max(s[0], e[0]) - lOrigin[0] + 40, Math.max(s[1], e[1]) - lOrigin[1] + 40, Math.max(s[2], e[2]) - lOrigin[2] + 40];
      } else if (act.topTransform?.pos) {
        bmin = [-110, -110, Math.min(0, act.topTransform.pos[2])];
        bmax = [110, 110, Math.max(200, act.topTransform.pos[2] + 150)];
      } else if (act.beamLength != null && act.beamLength > 0 && bld?.kind === "beam" && !/Connector/i.test(bld.className || "")) {
        bmin = [0, bmin[1], bmin[2]];
        bmax = [act.beamLength, bmax[1], bmax[2]];
      }

      const localOrg = invTransformPoint(ray.origin, act.pos, act.quat);
      const localDir = invTransformPoint([ray.origin[0] + ray.dir[0], ray.origin[1] + ray.dir[1], ray.origin[2] + ray.dir[2]], act.pos, act.quat);
      const ldir = [localDir[0] - localOrg[0], localDir[1] - localOrg[1], localDir[2] - localOrg[2]];

      const hit = this._intersectRayAABB(localOrg, ldir, bmin, bmax);
      if (hit && hit.t > 1 && hit.t < bestT) {
        bestT = hit.t;
        const hitWorld = [
          ray.origin[0] + ray.dir[0] * hit.t,
          ray.origin[1] + ray.dir[1] * hit.t,
          ray.origin[2] + ray.dir[2] * hit.t,
        ];
        const worldNormal = transformPointByQuat(hit.normal, act.quat);
        bestActorHit = {
          actor: act,
          buildable: bld,
          t: hit.t,
          point: hitWorld,
          normal: worldNormal,
        };
      }
    }

    // Intersect floor plane Z = 0
    let floorPoint = null;
    if (Math.abs(ray.dir[2]) > 1e-5) {
      const tf = -ray.origin[2] / ray.dir[2];
      if (tf > 1 && tf < 150000) {
        floorPoint = [
          ray.origin[0] + ray.dir[0] * tf,
          ray.origin[1] + ray.dir[1] * tf,
          0,
        ];
      }
    }

    return { actorHit: bestActorHit, floorPoint, ray };
  }

  _intersectRayAABB(org, dir, bmin, bmax) {
    let tmin = -Infinity;
    let tmax = Infinity;
    let hitAxis = 0;
    let hitSign = 1;
    for (let i = 0; i < 3; i++) {
      const inv = Math.abs(dir[i]) > 1e-8 ? 1 / dir[i] : 1e8;
      let t1 = (bmin[i] - org[i]) * inv;
      let t2 = (bmax[i] - org[i]) * inv;
      let sign = -1;
      if (t1 > t2) {
        [t1, t2] = [t2, t1];
        sign = 1;
      }
      if (t1 > tmin) {
        tmin = t1;
        hitAxis = i;
        hitSign = sign;
      }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
    if (tmax < 0) return null;
    const t = tmin >= 0 ? tmin : tmax;
    const normal = [0, 0, 0];
    normal[hitAxis] = hitSign;
    return { t, normal };
  }

  _findBuildable(act) {
    if (act.buildable) return act.buildable;
    const cls = (act.classPath || "").split(".").pop() || "";
    return this.catalogByClass.get(cls) || null;
  }

  _wrapSignLines(ctx, rawText, maxWidthPx, maxLines = 3) {
    const paragraphs = rawText.split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) {
        if (lines.length < maxLines) lines.push("");
        continue;
      }
      if (ctx.measureText(trimmed).width <= maxWidthPx || lines.length >= maxLines - 1) {
        lines.push(trimmed);
        continue;
      }
      const words = trimmed.split(/\s+/);
      let cur = "";
      for (const w of words) {
        const cand = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(cand).width <= maxWidthPx || !cur) {
          cur = cand;
        } else {
          lines.push(cur);
          cur = w;
          if (lines.length >= maxLines - 1) break;
        }
      }
      const consumed = lines.reduce((s, l) => s + l.split(/\s+/).filter(Boolean).length, 0);
      if (cur && lines.length < maxLines) {
        lines.push(cur);
      } else if (words.length > consumed && lines.length < maxLines) {
        lines.push(words.slice(consumed).join(" "));
      }
    }
    return lines.length > 0 ? lines.slice(0, maxLines) : [rawText];
  }

  _getSignTextTexture(signCfg, mesh) {
    const gl = this.gl;
    const rawText = (signCfg.texts || []).map((t) => String(t?.text ?? "").trim()).filter(Boolean).join("\n");
    const fg = signCfg.fgColor || "#ffffff";
    const bg = signCfg.bgColor || "#1f2937";
    const aux = signCfg.auxColor || "#f59e0b";
    const bmin = mesh?.boundsMin || [-100, -6, -50];
    const bmax = mesh?.boundsMax || [100, 6, 50];
    const aspect = Math.max(0.25, (bmax[0] - bmin[0]) / Math.max(10, bmax[2] - bmin[2]));

    let texW = 256, texH = 256;
    if (aspect >= 2.6) { texW = 512; texH = 128; }
    else if (aspect >= 1.5) { texW = 512; texH = 256; }
    else if (aspect <= 0.75) { texW = 256; texH = 384; }

    const key = `${rawText}|${fg}|${bg}|${aux}|${texW}x${texH}`;
    const cached = this.signTexCache.get(key);
    if (cached) {
      this.signTexCache.delete(key);
      this.signTexCache.set(key, cached);
      return cached;
    }

    if (!this._signCanvas) this._signCanvas = document.createElement("canvas");
    const cv = this._signCanvas;
    if (cv.width !== texW || cv.height !== texH) {
      cv.width = texW;
      cv.height = texH;
    }
    const c = cv.getContext("2d");
    c.clearRect(0, 0, texW, texH);
    c.fillStyle = bg;
    c.fillRect(0, 0, texW, texH);

    // Accent bar & subtle border matching in-game sign layout styling
    const barW = Math.max(6, Math.round(texW * 0.028));
    c.fillStyle = aux;
    c.fillRect(0, 0, barW, texH);
    c.strokeStyle = aux;
    c.globalAlpha = 0.35;
    c.lineWidth = 2;
    c.strokeRect(1, 1, texW - 2, texH - 2);
    c.globalAlpha = 1.0;

    // Auto-fit font size so multi-line or long single-line labels stay sharp and centered
    const maxW = texW - barW - texW * 0.12;
    const maxH = texH * 0.80;
    let fontSize = Math.max(14, Math.floor(texH * 0.56));
    let lines = [rawText];
    while (fontSize >= 14) {
      c.font = `700 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      lines = this._wrapSignLines(c, rawText, maxW, 3);
      const widest = lines.reduce((m, ln) => Math.max(m, c.measureText(ln).width), 0);
      const totalH = lines.length * fontSize * 1.18;
      if (widest <= maxW && totalH <= maxH) break;
      fontSize = Math.max(12, Math.floor(fontSize * 0.86));
      if (fontSize === 14) break;
    }

    c.font = `700 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    c.fillStyle = fg;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const lineH = fontSize * 1.18;
    const startY = texH * 0.5 - ((lines.length - 1) * lineH) * 0.5;
    const centerX = barW * 0.5 + texW * 0.5;
    for (let i = 0; i < lines.length; i++) {
      c.fillText(lines[i], centerX, startY + i * lineH, maxW);
    }

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);

    if (this.signTexCache.size >= 256) {
      const oldestKey = this.signTexCache.keys().next().value;
      const oldTex = this.signTexCache.get(oldestKey);
      this.signTexCache.delete(oldestKey);
      if (oldTex) gl.deleteTexture(oldTex);
    }
    this.signTexCache.set(key, tex);
    return tex;
  }

  _materialDefaultRgb(bld) {
    if (!bld) return null;
    const cn = bld.className || "";
    if (/Asphalt/i.test(cn)) return [0.22, 0.24, 0.27];
    if (/ConcretePolished|Polished/i.test(cn)) return [0.76, 0.78, 0.80];
    if (/Concrete/i.test(cn)) return [0.57, 0.58, 0.57];
    if (/GripMetal|Grip_|_Metal_|Steel/i.test(cn)) return [0.38, 0.42, 0.48];
    if (bld.kind === "foundation" || bld.kind === "ramp") return [0.46, 0.50, 0.56];
    return null;
  }

  _resolveActorColors(act) {
    const cust = act.customization || {};
    const slot = cust.colorSlot ?? 0;
    const sw =
      (cust.swatchId && this.swatchById.get(cust.swatchId)) ||
      (cust.swatchPath && this.swatchByPath.get(cust.swatchPath)) ||
      this.swatchBySlot.get(slot);
    const prim = hexToRgbNorm(cust.primaryColor || sw?.primary || "#FA9549");
    const sec = hexToRgbNorm(cust.secondaryColor || sw?.secondary || "#5F668C");
    const isPainted = Boolean(
      cust.explicitPaint ||
      cust.primaryColor ||
      cust.secondaryColor ||
      slot !== 0 ||
      (cust.swatchId && cust.swatchId !== "SwatchDesc_Slot0"),
    );
    return { prim, sec, isPainted };
  }

  _getRenderScale(act, bld, mesh) {
    const baseScale = act.scale || [1, 1, 1];
    if (act.beamLength != null && act.beamLength > 0 && bld?.kind === "beam" && !/Connector/i.test(bld.className || "")) {
      const mnX = Math.min(0, mesh?.boundsMin?.[0] ?? bld?.bounds?.min?.[0] ?? 0);
      const mxX = mesh?.boundsMax?.[0] ?? bld?.bounds?.max?.[0] ?? 100;
      const baseLen = Math.max(10, mxX - mnX);
      return [baseScale[0] * (act.beamLength / baseLen), baseScale[1], baseScale[2]];
    }
    return baseScale;
  }

  _getSplineMesh(kind, splinePoints, topTransform, wire, pos) {
    const gl = this.gl;
    const sig = JSON.stringify({ kind, splinePoints, topTransform, wire, pos });
    const hit = this.splineGpuCache.get(sig);
    if (hit) return hit;

    let verts = [];
    let tris = [];
    let edges = [];
    let color = kind === "pipe" ? [0.22, 0.72, 0.88, 1] : kind === "wire" ? [0.16, 0.18, 0.22, 1] : [0.85, 0.52, 0.18, 1];

    if ((kind === "belt" || kind === "pipe") && splinePoints && splinePoints.length >= 2) {
      const samples = [];
      for (let seg = 0; seg < splinePoints.length - 1; seg++) {
        const p0 = splinePoints[seg], p1 = splinePoints[seg + 1];
        const steps = 16;
        for (let s = 0; s <= steps; s++) {
          if (seg > 0 && s === 0) continue;
          const t = s / steps;
          const t2 = t * t, t3 = t2 * t;
          const h00 = 2 * t3 - 3 * t2 + 1;
          const h10 = t3 - 2 * t2 + t;
          const h01 = -2 * t3 + 3 * t2;
          const h11 = t3 - t2;
          const pt = [0, 1, 2].map((k) =>
            h00 * p0.pos[k] + h10 * (p0.leaveTangent?.[k] || 0) + h01 * p1.pos[k] + h11 * (p1.arriveTangent?.[k] || 0)
          );
          samples.push(pt);
        }
      }
      if (kind === "belt") {
        const halfW = 100;
        const thick = 35;
        for (let i = 0; i < samples.length; i++) {
          const p = samples[i];
          const prev = samples[Math.max(0, i - 1)];
          const next = samples[Math.min(samples.length - 1, i + 1)];
          let tx = next[0] - prev[0], ty = next[1] - prev[1];
          const tl = Math.hypot(tx, ty) || 1;
          tx /= tl; ty /= tl;
          const nx = -ty * halfW, ny = tx * halfW;
          const b = verts.length / 3;
          verts.push(p[0] - nx, p[1] - ny, p[2] + thick, p[0] + nx, p[1] + ny, p[2] + thick);
          verts.push(p[0] - nx, p[1] - ny, p[2], p[0] + nx, p[1] + ny, p[2]);
          if (i > 0) {
            const p0 = b - 4;
            tris.push(p0, p0 + 1, b + 1, p0, b + 1, b);
            tris.push(p0, b, b + 2, p0, b + 2, p0 + 2);
            tris.push(p0 + 1, p0 + 3, b + 3, p0 + 1, b + 3, b + 1);
            edges.push(p0, b, p0 + 1, b + 1);
          }
        }
      } else {
        const rad = 65;
        const sides = 8;
        for (let i = 0; i < samples.length; i++) {
          const p = samples[i];
          const prev = samples[Math.max(0, i - 1)];
          const next = samples[Math.min(samples.length - 1, i + 1)];
          let fx = next[0] - prev[0], fy = next[1] - prev[1], fz = next[2] - prev[2];
          const fl = Math.hypot(fx, fy, fz) || 1;
          fx /= fl; fy /= fl; fz /= fl;
          const ref = Math.abs(fz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
          let rx = fy * ref[2] - fz * ref[1], ry = fz * ref[0] - fx * ref[2], rz = fx * ref[1] - fy * ref[0];
          const rl = Math.hypot(rx, ry, rz) || 1;
          rx /= rl; ry /= rl; rz /= rl;
          const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
          const b = verts.length / 3;
          for (let s = 0; s < sides; s++) {
            const ang = (s / sides) * Math.PI * 2;
            const ca = Math.cos(ang) * rad, sa = Math.sin(ang) * rad;
            verts.push(p[0] + rx * ca + ux * sa, p[1] + ry * ca + uy * sa, p[2] + rz * ca + uz * sa);
          }
          if (i > 0) {
            const prevB = b - sides;
            for (let s = 0; s < sides; s++) {
              const s2 = (s + 1) % sides;
              tris.push(prevB + s, prevB + s2, b + s2, prevB + s, b + s2, b + s);
            }
          }
        }
      }
    } else if (kind === "lift" && topTransform?.pos) {
      const tz = topTransform.pos[2] || 400;
      const mnZ = Math.min(0, tz), mxZ = Math.max(0, tz) + 200;
      const box = this.meshLoader.getFallbackBox([-100, -100, mnZ], [100, 100, mxZ], [220, 140, 62, 255], 1);
      this.splineGpuCache.set(sig, box);
      return box;
    } else if (kind === "wire" && wire?.startPos && wire?.endPos) {
      const origin = pos || [0, 0, 0];
      const s = [wire.startPos[0] - origin[0], wire.startPos[1] - origin[1], wire.startPos[2] - origin[2]];
      const e = [wire.endPos[0] - origin[0], wire.endPos[1] - origin[1], wire.endPos[2] - origin[2]];
      const dist = Math.hypot(e[0] - s[0], e[1] - s[1], e[2] - s[2]);
      const sag = Math.min(220, Math.max(15, dist * 0.05));
      const steps = 12;
      const r = 8;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = s[0] + (e[0] - s[0]) * t;
        const py = s[1] + (e[1] - s[1]) * t;
        const pz = s[2] + (e[2] - s[2]) * t - 4 * sag * t * (1 - t);
        const b = verts.length / 3;
        verts.push(px - r, py - r, pz, px + r, py + r, pz, px, py, pz + r);
        if (i > 0) {
          const pb = b - 3;
          tris.push(pb, pb + 1, b + 1, pb, b + 1, b, pb + 1, pb + 2, b + 2, pb + 1, b + 2, b + 1);
          edges.push(pb + 2, b + 2);
        }
      }
    }

    if (verts.length === 0) {
      return this.meshLoader.getFallbackBox([-50, -50, 0], [50, 50, 100], [180, 180, 180, 255], 1);
    }
    const gpu = this.meshLoader._createGpuMesh(
      new Float32Array(verts),
      new Uint16Array(tris),
      new Uint16Array(edges),
      [{ color, role: 1, firstIndex: 0, indexCount: tris.length }],
      [-100, -100, -100],
      [100, 100, 100],
      false,
    );
    if (this.splineGpuCache.size > 400) this.splineGpuCache.clear();
    this.splineGpuCache.set(sig, gpu);
    return gpu;
  }

  _startLoop() {
    const tick = (now) => {
      const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;
      if (this.flyMode && this._stepFlyCam(dt)) {
        this.dirty = true;
      }
      if (this.dirty) {
        this.dirty = false;
        this._render();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stepFlyCam(dt) {
    let mx = 0, my = 0, mz = 0;
    if (this.keysDown.has("KeyW")) mx += 1;
    if (this.keysDown.has("KeyS")) mx -= 1;
    if (this.keysDown.has("KeyD")) my += 1;
    if (this.keysDown.has("KeyA")) my -= 1;
    if (this.keysDown.has("KeyE")) mz += 1;
    if (this.keysDown.has("KeyQ")) mz -= 1;
    if (!mx && !my && !mz) return false;
    const boost = this.keysDown.has("ShiftLeft") || this.keysDown.has("ShiftRight") ? 2.8 : 1.0;
    const speed = this.flySpeed * boost * dt;
    const basis = this._cameraBasis();
    for (let k = 0; k < 3; k++) {
      this.target[k] += (basis.fwd[k] * mx + basis.right[k] * my) * speed;
    }
    this.target[2] += mz * speed;
    return true;
  }

  _render() {
    const gl = this.gl;
    const ctx = this.ctx;
    if (!gl || !ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.glCanvas.getBoundingClientRect();
    const w = Math.max(100, Math.round(rect.width));
    const h = Math.max(100, Math.round(rect.height));
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (this.glCanvas.width !== pw || this.glCanvas.height !== ph) {
      this.glCanvas.width = pw;
      this.glCanvas.height = ph;
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0.045, 0.06, 0.095, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const basis = this._cameraBasis();
    const focal = this._focalPx(w, h);
    const isOrtho = this.projection === "ortho" ? 1 : 0;

    // 0. Draw Procedural Blurry Biome Skybox / Studio Backdrop
    this._drawBackground(gl, basis, w, h, focal, isOrtho);

    // 1. Draw Designer Floor Grid + Bounding Cage (Lines)
    this._drawDesignerGridAndCage(gl, basis, w, h, focal, isOrtho);

    // 2. Draw Alignment Guides
    if (this.alignGuides.length > 0) {
      for (const g of this.alignGuides) {
        this._drawLineVerts(gl, new Float32Array([...g.a, ...g.b]), g.color || [0.2, 0.95, 0.55, 0.9], basis, w, h, focal, isOrtho);
      }
    }

    // 3. Draw Actors + Ghosts
    gl.useProgram(this.meshProg);
    gl.uniform3fv(this.uMesh.uCamPos, basis.camPos);
    gl.uniform3fv(this.uMesh.uRight, basis.right);
    gl.uniform3fv(this.uMesh.uUp, basis.up);
    gl.uniform3fv(this.uMesh.uFwd, basis.fwd);
    gl.uniform2f(this.uMesh.uViewport, w, h);
    gl.uniform1f(this.uMesh.uFocal, focal);
    gl.uniform1f(this.uMesh.uDist, this.dist);
    gl.uniform1f(this.uMesh.uOrtho, isOrtho);
    gl.uniform1f(this.uMesh.uSliceZMax, this.zSliceMax);
    gl.uniform1f(this.uMesh.uMode, this.renderMode === "xray" ? 1 : 0);

    const drawInstance = (mesh, pos, quat, scale, colors, isSelected, ghostVal, signCfg, bld = null) => {
      if (!mesh) return;
      const mat = composeModelMatrix(pos, quat, scale);
      gl.useProgram(this.meshProg);
      gl.uniformMatrix4fv(this.uMesh.uModel, false, mat);
      gl.uniform1f(this.uMesh.uGhost, ghostVal || (isSelected ? 1 : 0));
      gl.uniform3fv(this.uMesh.uBoundsMin, mesh.boundsMin || [0, 0, 0]);
      gl.uniform3fv(this.uMesh.uBoundsMax, mesh.boundsMax || [1, 1, 1]);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);

      if (!mesh._paintMeta) {
        const hasRole1 = mesh.sections.some((s) => s.role === 1);
        let dominantPaintableIdx = 0;
        let maxTris = -1;
        for (let si = 0; si < mesh.sections.length; si++) {
          const s = mesh.sections[si];
          if (s.role === 4 || s.role === 5) continue;
          if (s.indexCount > maxTris) {
            maxTris = s.indexCount;
            dominantPaintableIdx = si;
          }
        }
        mesh._paintMeta = { hasRole1, dominantPaintableIdx };
      }
      const { hasRole1, dominantPaintableIdx } = mesh._paintMeta;
      const matDefault = !colors?.isPainted ? this._materialDefaultRgb(bld) : null;

      for (let si = 0; si < mesh.sections.length; si++) {
        const sec = mesh.sections[si];
        let rgba = [...sec.color];

        if (sec.role === 4 || sec.role === 5) {
          // Preserve glass transparency & sign screen shader
        } else if (colors?.isPainted) {
          if (hasRole1) {
            if (sec.role === 1) {
              rgba[0] = colors.prim[0]; rgba[1] = colors.prim[1]; rgba[2] = colors.prim[2];
            } else if (sec.role === 2 || sec.role === 0) {
              rgba[0] = colors.sec[0]; rgba[1] = colors.sec[1]; rgba[2] = colors.sec[2];
            } else if (sec.role === 3) {
              rgba[0] = sec.color[0] * 0.75 + colors.sec[0] * 0.25;
              rgba[1] = sec.color[1] * 0.75 + colors.sec[1] * 0.25;
              rgba[2] = sec.color[2] * 0.75 + colors.sec[2] * 0.25;
            }
          } else {
            if (si === dominantPaintableIdx || mesh.sections.length === 1) {
              rgba[0] = colors.prim[0]; rgba[1] = colors.prim[1]; rgba[2] = colors.prim[2];
            } else {
              rgba[0] = colors.sec[0]; rgba[1] = colors.sec[1]; rgba[2] = colors.sec[2];
            }
          }
        } else if (matDefault && (sec.role === 0 || sec.role === 1 || sec.role === 3)) {
          rgba[0] = matDefault[0]; rgba[1] = matDefault[1]; rgba[2] = matDefault[2];
        } else if (sec.role === 1 && colors?.prim && bld?.kind !== "pipe" && bld?.kind !== "wire") {
          rgba[0] = colors.prim[0]; rgba[1] = colors.prim[1]; rgba[2] = colors.prim[2];
        } else if (sec.role === 2 && colors?.sec) {
          rgba[0] = colors.sec[0]; rgba[1] = colors.sec[1]; rgba[2] = colors.sec[2];
        }

        if (sec.role === 5 && signCfg) {
          const rawTxt = (signCfg.texts || []).map((t) => String(t?.text ?? "").trim()).filter(Boolean).join("\n");
          if (rawTxt.length > 0 && !isPixelArtBlockGlyph(rawTxt)) {
            const tex = this._getSignTextTexture(signCfg, mesh);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.uniform1i(this.uMesh.uSignTex, 0);
            gl.uniform1f(this.uMesh.uSignMode, 2);
            gl.uniform1f(this.uMesh.uSignEmissive, signCfg.emissive ?? 1);
          } else {
            const fg = hexToRgbNorm(signCfg.fgColor || "#ffffff");
            const bg = hexToRgbNorm(signCfg.bgColor || "#1f2937");
            const ch = rawTxt[0] || "";
            const mask = glyphToQuadMask(ch);
            gl.uniform1f(this.uMesh.uSignMode, 1);
            gl.uniform3fv(this.uMesh.uSignFg, fg);
            gl.uniform3fv(this.uMesh.uSignBg, bg);
            gl.uniform1f(this.uMesh.uSignEmissive, signCfg.emissive ?? 1);
            gl.uniform1f(this.uMesh.uSignMask, mask);
          }
        } else {
          gl.uniform1f(this.uMesh.uSignMode, 0);
        }

        gl.uniform4fv(this.uMesh.uColor, rgba);
        gl.drawElements(gl.TRIANGLES, sec.indexCount, mesh.indexType, sec.firstIndex * mesh.indexBytes);
      }

      if ((this.renderMode === "shaded_edge" || isSelected) && mesh.ebo && mesh.edgeCount > 0 && !ghostVal) {
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(this.uLine.uModel, false, mat);
        gl.uniform3fv(this.uLine.uCamPos, basis.camPos);
        gl.uniform3fv(this.uLine.uRight, basis.right);
        gl.uniform3fv(this.uLine.uUp, basis.up);
        gl.uniform3fv(this.uLine.uFwd, basis.fwd);
        gl.uniform2f(this.uLine.uViewport, w, h);
        gl.uniform1f(this.uLine.uFocal, focal);
        gl.uniform1f(this.uLine.uDist, this.dist);
        gl.uniform1f(this.uLine.uOrtho, isOrtho);
        gl.uniform1f(this.uLine.uSliceZMax, this.zSliceMax);
        gl.uniform4fv(this.uLine.uColor, isSelected ? [1.0, 0.82, 0.2, 0.95] : [0.06, 0.08, 0.12, 0.65]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ebo);
        gl.drawElements(gl.LINES, mesh.edgeCount, mesh.indexType, 0);
      }
    };

    for (const act of this.actors) {
      if ((act.pos?.[2] ?? 0) > this.zSliceMax) continue;
      const bld = this._findBuildable(act);
      const colors = this._resolveActorColors(act);
      const isSel = this.selectedIds.has(act.id);

      let mesh;
      if (act.splinePoints && act.splinePoints.length >= 2) {
        mesh = this._getSplineMesh(bld?.kind === "pipe" ? "pipe" : "belt", act.splinePoints, null, null, act.pos);
      } else if (act.wire?.startPos && act.wire?.endPos) {
        mesh = this._getSplineMesh("wire", null, null, act.wire, act.pos);
      } else if (act.topTransform?.pos) {
        mesh = this._getSplineMesh("lift", null, act.topTransform, null, act.pos);
      } else {
        mesh = this.meshLoader.getMesh(bld);
      }
      const rScale = this._getRenderScale(act, bld, mesh);
      drawInstance(mesh, act.pos, act.quat, rScale, colors, isSel, 0, act.sign, bld);
    }

    // Draw Ghosts
    for (const gh of this.ghosts) {
      const mesh = this.meshLoader.getMesh(gh.buildable);
      const rScale = this._getRenderScale(gh, gh.buildable, mesh);
      drawInstance(mesh, gh.pos, gh.quat, rScale, null, false, gh.valid === false ? 3 : 2, gh.sign, gh.buildable);
    }

    // Draw Spline Preview
    if (this.splinePreview) {
      const sp = this.splinePreview;
      const spMesh = this._getSplineMesh(sp.kind, sp.points, sp.topTransform, sp.wire, sp.pos || [0, 0, 0]);
      drawInstance(spMesh, sp.pos || [0, 0, 0], [0, 0, 0, 1], [1, 1, 1], null, false, sp.valid === false ? 3 : 2, null);
    }

    // 4. 2D Overlay (Gizmo, Ports, Axis Triad, Marquee)
    this._renderOverlay(ctx, dpr, w, h, basis);
  }

  _drawBackground(gl, basis, w, h, focal, isOrtho) {
    if (!this.bgProg || !this.bgVbo) return;
    const b = this._getActiveBiome();
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.bgProg);
    gl.uniform3fv(this.uBg.uRight, basis.right);
    gl.uniform3fv(this.uBg.uUp, basis.up);
    gl.uniform3fv(this.uBg.uFwd, basis.fwd);
    gl.uniform2f(this.uBg.uViewport, w, h);
    gl.uniform1f(this.uBg.uFocal, focal);
    gl.uniform1f(this.uBg.uOrtho, isOrtho);
    gl.uniform1f(this.uBg.uStyle, b.style);
    gl.uniform3fv(this.uBg.uSkyTop, b.skyTop);
    gl.uniform3fv(this.uBg.uSkyHorizon, b.skyHorizon);
    gl.uniform3fv(this.uBg.uGroundNear, b.groundNear);
    gl.uniform3fv(this.uBg.uGroundFar, b.groundFar);
    gl.uniform3fv(this.uBg.uHillA, b.hillA);
    gl.uniform3fv(this.uBg.uHillB, b.hillB);
    gl.uniform3fv(this.uBg.uSunColor, b.sunColor);
    gl.uniform3fv(this.uBg.uSunDir, b.sunDir);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bgVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  _drawDesignerGridAndCage(gl, basis, w, h, focal, isOrtho) {
    const halfX = Math.max(400, this.dims[0] * 400);
    const halfY = Math.max(400, this.dims[1] * 400);
    const maxZ = Math.max(800, this.dims[2] * 800);
    const light = Boolean(this._getActiveBiome()?.lightGrid);

    // 800cm foundation lines centered at (0, 0)
    const major = [];
    for (let x = -halfX; x <= halfX; x += 800) major.push(x, -halfY, 0, x, halfY, 0);
    for (let y = -halfY; y <= halfY; y += 800) major.push(-halfX, y, 0, halfX, y, 0);
    this._drawLineVerts(
      gl,
      new Float32Array(major),
      light ? [0.10, 0.14, 0.20, 0.52] : [0.24, 0.34, 0.48, 0.72],
      basis,
      w,
      h,
      focal,
      isOrtho,
    );

    // 100cm sub-grid when zoomed closer
    if (this.dist < 6500 && halfX <= 4000 && halfY <= 4000) {
      const minor = [];
      for (let x = -halfX; x <= halfX; x += 100) {
        if (Math.abs(x) % 800 !== 0) minor.push(x, -halfY, 0, x, halfY, 0);
      }
      for (let y = -halfY; y <= halfY; y += 100) {
        if (Math.abs(y) % 800 !== 0) minor.push(-halfX, y, 0, halfX, y, 0);
      }
      this._drawLineVerts(
        gl,
        new Float32Array(minor),
        light ? [0.15, 0.20, 0.28, 0.32] : [0.14, 0.19, 0.28, 0.42],
        basis,
        w,
        h,
        focal,
        isOrtho,
      );
    }

    // Subtle origin crosshairs at (0, 0)
    const cross = new Float32Array([
      -Math.min(200, halfX), 0, 0.5, Math.min(200, halfX), 0, 0.5,
      0, -Math.min(200, halfY), 0.5, 0, Math.min(200, halfY), 0.5,
    ]);
    this._drawLineVerts(gl, cross, light ? [0.05, 0.42, 0.72, 0.85] : [0.45, 0.75, 0.95, 0.65], basis, w, h, focal, isOrtho);

    // Designer cage wireframe centered around (0, 0)
    const cage = new Float32Array([
      -halfX,-halfY,maxZ,  halfX,-halfY,maxZ,   halfX,-halfY,maxZ,  halfX,halfY,maxZ,
       halfX, halfY,maxZ, -halfX, halfY,maxZ,  -halfX, halfY,maxZ, -halfX,-halfY,maxZ,
      -halfX,-halfY,0,    -halfX,-halfY,maxZ,   halfX,-halfY,0,     halfX,-halfY,maxZ,
       halfX, halfY,0,     halfX, halfY,maxZ,  -halfX, halfY,0,    -halfX, halfY,maxZ,
    ]);
    this._drawLineVerts(gl, cage, light ? [0.76, 0.40, 0.04, 0.68] : [0.95, 0.62, 0.15, 0.45], basis, w, h, focal, isOrtho);
  }

  _drawLineVerts(gl, floatVerts, rgba, basis, w, h, focal, isOrtho) {
    if (!floatVerts.length) return;
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(this.uLine.uModel, false, IDENTITY_MAT);
    gl.uniform3fv(this.uLine.uCamPos, basis.camPos);
    gl.uniform3fv(this.uLine.uRight, basis.right);
    gl.uniform3fv(this.uLine.uUp, basis.up);
    gl.uniform3fv(this.uLine.uFwd, basis.fwd);
    gl.uniform2f(this.uLine.uViewport, w, h);
    gl.uniform1f(this.uLine.uFocal, focal);
    gl.uniform1f(this.uLine.uDist, this.dist);
    gl.uniform1f(this.uLine.uOrtho, isOrtho);
    gl.uniform1f(this.uLine.uSliceZMax, this.zSliceMax);
    gl.uniform4fv(this.uLine.uColor, rgba);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineScratchVbo);
    gl.bufferData(gl.ARRAY_BUFFER, floatVerts, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, floatVerts.length / 3);
  }

  _renderOverlay(ctx, dpr, w, h, basis) {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.gizmoHandles = [];

    // Draw port dots on selected or ghosted buildables
    const showPortsFor = [];
    for (const act of this.actors) {
      if (this.selectedIds.has(act.id)) showPortsFor.push({ pos: act.pos, quat: act.quat, bld: this._findBuildable(act) });
    }
    for (const gh of this.ghosts.slice(0, 1)) {
      showPortsFor.push({ pos: gh.pos, quat: gh.quat, bld: gh.buildable });
    }
    for (const item of showPortsFor) {
      const ports = item.bld?.ports || [];
      for (const p of ports) {
        const rp = transformPointByQuat(p.pos, item.quat);
        const wp = [item.pos[0] + rp[0], item.pos[1] + rp[1], item.pos[2] + rp[2]];
        const sp = this.project(wp, basis, w, h);
        if (!sp.visible) continue;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = portColor(p);
        ctx.fill();
        ctx.strokeStyle = "#080b11";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // Draw 3D Transform Gizmo at selection centroid
    if (this.selectedIds.size > 0 && this.callbacks.showGizmo?.()) {
      const largeHandles = this.isCoarsePointer || w <= 768;
      const selActors = this.actors.filter((a) => this.selectedIds.has(a.id));
      if (selActors.length > 0) {
        const cx = selActors.reduce((s, a) => s + a.pos[0], 0) / selActors.length;
        const cy = selActors.reduce((s, a) => s + a.pos[1], 0) / selActors.length;
        const cz = selActors.reduce((s, a) => s + a.pos[2], 0) / selActors.length;
        const origin = [cx, cy, cz];
        const o2d = this.project(origin, basis, w, h);
        if (o2d.visible) {
          const armLen = Math.max(180, Math.min(700, this.dist * 0.14));
          const axes = [
            { id: "axis_x", axisIdx: 0, vec: [armLen, 0, 0], color: "#ef4444", label: "X" },
            { id: "axis_y", axisIdx: 1, vec: [0, armLen, 0], color: "#22c55e", label: "Y" },
            { id: "axis_z", axisIdx: 2, vec: [0, 0, armLen], color: "#3b82f6", label: "Z" },
          ];
          const activeId = this.dragState?.mode?.startsWith("axis_") ? this.dragState.mode : this.hoveredGizmoId;
          for (const ax of axes) {
            const end = [origin[0] + ax.vec[0], origin[1] + ax.vec[1], origin[2] + ax.vec[2]];
            const e2d = this.project(end, basis, w, h);
            if (!e2d.visible) continue;
            const isActive = activeId === ax.id;
            ctx.beginPath();
            ctx.moveTo(o2d.x, o2d.y);
            ctx.lineTo(e2d.x, e2d.y);
            ctx.strokeStyle = ax.color;
            ctx.lineWidth = isActive ? 4.5 : 3;
            ctx.stroke();

            ctx.beginPath();
            const tipRadius = largeHandles ? (isActive ? 12 : 10) : (isActive ? 9 : 7);
            ctx.arc(e2d.x, e2d.y, tipRadius, 0, Math.PI * 2);
            ctx.fillStyle = ax.color;
            ctx.fill();
            if (isActive) {
              ctx.strokeStyle = "#ffffff";
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
            ctx.font = "bold 10px system-ui";
            ctx.fillStyle = "#fff";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(ax.label, e2d.x, e2d.y);

            if (this.dragState?.mode === ax.id && this.activeGizmoDragLabel) {
              const txt = this.activeGizmoDragLabel;
              const tw = ctx.measureText(txt).width + 12;
              const lx = e2d.x + 12;
              const ly = e2d.y - 16;
              ctx.fillStyle = "rgba(8, 12, 20, 0.9)";
              ctx.fillRect(lx, ly - 9, tw, 18);
              ctx.strokeStyle = ax.color;
              ctx.lineWidth = 1;
              ctx.strokeRect(lx, ly - 9, tw, 18);
              ctx.fillStyle = "#f8fafc";
              ctx.textAlign = "left";
              ctx.fillText(txt, lx + 6, ly);
            }

            this.gizmoHandles.push({
              id: ax.id,
              axisIdx: ax.axisIdx,
              x0: o2d.x,
              y0: o2d.y,
              x: e2d.x,
              y: e2d.y,
              r: largeHandles ? 16 : 14,
              origin,
              end,
              armLen,
            });
          }
        }
      }
    }

    // Box Marquee rectangle
    if (this.marqueeRect) {
      const m = this.marqueeRect;
      const x = Math.min(m.x0, m.x1);
      const y = Math.min(m.y0, m.y1);
      const rw = Math.abs(m.x1 - m.x0);
      const rh = Math.abs(m.y1 - m.y0);
      ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, rw, rh);
      ctx.strokeRect(x, y, rw, rh);
    }

    // Axis Triad bottom-right (elevated on narrow viewports to clear mobile context bar)
    const triX = w - 48;
    const triY = w <= 768 ? Math.max(76, h - 118) : h - 48;
    const triadAxes = [
      { v: [1, 0, 0], c: "#ef4444", l: "X" },
      { v: [0, 1, 0], c: "#22c55e", l: "Y" },
      { v: [0, 0, 1], c: "#3b82f6", l: "Z" },
    ];
    for (const ta of triadAxes) {
      const sx = (ta.v[0] * basis.right[0] + ta.v[1] * basis.right[1] + ta.v[2] * basis.right[2]) * 26;
      const sy = -(ta.v[0] * basis.up[0] + ta.v[1] * basis.up[1] + ta.v[2] * basis.up[2]) * 26;
      ctx.beginPath();
      ctx.moveTo(triX, triY);
      ctx.lineTo(triX + sx, triY + sy);
      ctx.strokeStyle = ta.c;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.fillStyle = ta.c;
      ctx.font = "bold 10px system-ui";
      ctx.fillText(ta.l, triX + sx * 1.25 - 3, triY + sy * 1.25 + 3);
    }

    ctx.restore();
  }

  _pointToSegDist(px, py, x0, y0, x1, y1) {
    const vx = x1 - x0;
    const vy = y1 - y0;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 1e-4) return Math.hypot(px - x0, py - y0);
    const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
    return Math.hypot(px - (x0 + vx * t), py - (y0 + vy * t));
  }

  _hitTestGizmo(sx, sy, isTouch = false) {
    const shaftR = isTouch ? 18 : 8;
    for (const h of this.gizmoHandles) {
      const tipR = isTouch ? Math.max(h.r, 28) : h.r;
      if (Math.hypot(sx - h.x, sy - h.y) <= tipR) return h;
      if (h.x0 != null && this._pointToSegDist(sx, sy, h.x0, h.y0, h.x, h.y) <= shaftR) return h;
    }
    return null;
  }

  _startGizmoDrag(gh, sx, sy, clientX, clientY) {
    const axisVec = [gh.axisIdx === 0 ? 1 : 0, gh.axisIdx === 1 ? 1 : 0, gh.axisIdx === 2 ? 1 : 0];
    const ray0 = this.screenRay(clientX, clientY);
    const t0 = this._closestAxisT(ray0, gh.origin, axisVec);
    const sdx = gh.x - gh.x0;
    const sdy = gh.y - gh.y0;
    const screenLen = Math.max(12, Math.hypot(sdx, sdy));
    this.dragState = {
      mode: gh.id,
      axisIdx: gh.axisIdx,
      sx, sy,
      origin0: [...gh.origin],
      axisVec,
      t0,
      screenDir: [sdx / screenLen, sdy / screenLen],
      cmPerPx: gh.armLen / screenLen,
    };
    this.activeGizmoDragLabel = "0 cm";
    this.callbacks.onGizmoStart?.();
    this.dirty = true;
  }

  _closestAxisT(ray, origin, axisVec) {
    const w0 = [origin[0] - ray.origin[0], origin[1] - ray.origin[1], origin[2] - ray.origin[2]];
    const b = axisVec[0] * ray.dir[0] + axisVec[1] * ray.dir[1] + axisVec[2] * ray.dir[2];
    const denom = 1 - b * b;
    if (denom <= 0.02) return null;
    const d = axisVec[0] * w0[0] + axisVec[1] * w0[1] + axisVec[2] * w0[2];
    const e = ray.dir[0] * w0[0] + ray.dir[1] * w0[1] + ray.dir[2] * w0[2];
    return (b * e - d) / denom;
  }

  _bindEvents() {
    const el = this.glCanvas;
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("mousedown", (e) => {
      if (e.button === 1) e.preventDefault();
    });
    el.addEventListener("auxclick", (e) => {
      if (e.button === 1) e.preventDefault();
    });

    el.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
    });
    el.addEventListener("webglcontextrestored", () => {
      this._initGL();
      this.meshLoader.clearCache();
      this.splineGpuCache.clear();
      this.signTexCache.clear();
      this.dirty = true;
    });

    el.addEventListener("pointerdown", (e) => {
      try {
        el.setPointerCapture(e.pointerId);
      } catch { }
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (e.pointerType === "touch") {
        this.activeTouches.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY, sx, sy });
        if (this.activeTouches.size === 2) {
          this._touchHadMulti = true;
          if (this.dragState?.mode?.startsWith("axis_")) {
            this.activeGizmoDragLabel = null;
            this.callbacks.onGizmoEnd?.();
          }
          this.dragState = null;
          this.marqueeRect = null;
          const [p0, p1] = [...this.activeTouches.values()];
          const mx0 = (p0.sx + p1.sx) * 0.5;
          const my0 = (p0.sy + p1.sy) * 0.5;
          const dist0 = Math.max(10, Math.hypot(p1.sx - p0.sx, p1.sy - p0.sy));
          this.pinchState = {
            mx0,
            my0,
            dist0,
            camDist0: this.dist,
            target0: [...this.target],
          };
          this.dirty = true;
          return;
        }
        if (this.activeTouches.size > 2) return;

        this._touchHadMulti = false;
        const gh = this._hitTestGizmo(sx, sy, true);
        if (gh) {
          this._startGizmoDrag(gh, sx, sy, e.clientX, e.clientY);
          return;
        }
        this.dragState = {
          mode: "touch1",
          pointerId: e.pointerId,
          sx,
          sy,
          clientX: e.clientX,
          clientY: e.clientY,
          yaw0: this.yaw,
          pitch0: this.pitch,
          moved: false,
          wantMarquee: Boolean(this.callbacks.wantsTouchMarquee?.()),
        };
        return;
      }

      // Alt + Left/Middle Click on an existing buildable = Instant Duplicate & Drag
      if ((e.button === 0 || e.button === 1) && e.altKey) {
        const hit = this.raycastScene(e.clientX, e.clientY);
        if (hit.actorHit && this.callbacks.onAltDuplicateStart) {
          if (e.button === 1) e.preventDefault();
          const ok = this.callbacks.onAltDuplicateStart(e, hit, this);
          if (ok !== false) {
            this.dragState = { mode: "alt_dup", sx, sy, moved: false, clientX: e.clientX, clientY: e.clientY };
            return;
          }
        }
      }

      // Right button or Alt+LMB (on empty space) = Orbit (or look in fly mode)
      if (e.button === 2 || (e.button === 0 && e.altKey)) {
        this.dragState = {
          mode: e.shiftKey ? "pan" : "orbit",
          sx, sy,
          yaw0: this.yaw,
          pitch0: this.pitch,
          target0: [...this.target],
        };
        return;
      }
      // Middle button = Sample tap or Pan drag
      if (e.button === 1) {
        e.preventDefault();
        this.dragState = { mode: "pan", isMiddle: true, moved: false, sx, sy, target0: [...this.target] };
        return;
      }
      if (e.button !== 0) return;

      // Check Gizmo handles (tip circle or shaft) and freeze immutable drag parameters
      const gh = this._hitTestGizmo(sx, sy, false);
      if (gh) {
        this._startGizmoDrag(gh, sx, sy, e.clientX, e.clientY);
        return;
      }

      this.dragState = { mode: "lmb", sx, sy, moved: false, clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
      this.callbacks.onPointerDown?.(e, this);
    });

    el.addEventListener("pointermove", (e) => {
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (e.pointerType === "touch") {
        if (!this.activeTouches.has(e.pointerId)) return;
        this.activeTouches.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY, sx, sy });

        if (this.activeTouches.size >= 2 && this.pinchState) {
          const [p0, p1] = [...this.activeTouches.values()];
          const mx = (p0.sx + p1.sx) * 0.5;
          const my = (p0.sy + p1.sy) * 0.5;
          const curDist = Math.max(10, Math.hypot(p1.sx - p0.sx, p1.sy - p0.sy));
          this.dist = Math.max(150, Math.min(45000, this.pinchState.camDist0 * (this.pinchState.dist0 / curDist)));
          const dx = mx - this.pinchState.mx0;
          const dy = my - this.pinchState.my0;
          const basis = this._cameraBasis();
          const scale = this.dist / this._focalPx(rect.width || 1, rect.height || 1);
          for (let k = 0; k < 3; k++) {
            this.target[k] = this.pinchState.target0[k] - basis.right[k] * dx * scale + basis.up[k] * dy * scale;
          }
          this.dirty = true;
          return;
        }
        if (this._touchHadMulti) return;

        if (this.dragState?.mode?.startsWith("axis_")) {
          const dx = sx - this.dragState.sx;
          const dy = sy - this.dragState.sy;
          const st = this.dragState;
          const ray = this.screenRay(e.clientX, e.clientY);
          const t = this._closestAxisT(ray, st.origin0, st.axisVec);
          let rawTotalCm;
          if (t != null && st.t0 != null) {
            rawTotalCm = t - st.t0;
          } else {
            rawTotalCm = (dx * st.screenDir[0] + dy * st.screenDir[1]) * st.cmPerPx;
          }
          rawTotalCm = Math.max(-25000, Math.min(25000, rawTotalCm));
          const appliedCm = this.callbacks.onGizmoDrag?.(st.axisIdx, rawTotalCm, e);
          this.activeGizmoDragLabel = appliedCm != null ? `${appliedCm >= 0 ? "+" : ""}${Math.round(appliedCm)} cm` : null;
          this.dirty = true;
          return;
        }

        if (this.dragState?.mode === "touch1") {
          const dx = sx - this.dragState.sx;
          const dy = sy - this.dragState.sy;
          if (!this.dragState.moved && Math.hypot(dx, dy) > 8) {
            this.dragState.moved = true;
          }
          if (this.dragState.moved) {
            if (this.dragState.wantMarquee) {
              this.marqueeRect = { x0: this.dragState.sx, y0: this.dragState.sy, x1: sx, y1: sy };
              this.dirty = true;
            } else {
              this.yaw = this.dragState.yaw0 + dx * 0.0075;
              this.pitch = Math.max(-1.55, Math.min(1.565, this.dragState.pitch0 + dy * 0.0075));
              this.dirty = true;
            }
          }
          return;
        }
        return;
      }

      if (!this.dragState) {
        const gh = this._hitTestGizmo(sx, sy, false);
        const nextHover = gh ? gh.id : null;
        if (nextHover !== this.hoveredGizmoId) {
          this.hoveredGizmoId = nextHover;
          el.style.cursor = nextHover ? "grab" : "";
          this.dirty = true;
        }
        this.callbacks.onPointerHover?.(e, this);
        return;
      }

      const dx = sx - this.dragState.sx;
      const dy = sy - this.dragState.sy;

      if (this.dragState.mode === "alt_dup") {
        if (!this.dragState.moved && Math.hypot(dx, dy) > 5) {
          this.dragState.moved = true;
        }
        if (this.dragState.moved) {
          this.callbacks.onAltDuplicateDrag?.(e, this, this.dragState);
        }
        return;
      }
      if (this.dragState.mode === "orbit") {
        this.yaw = this.dragState.yaw0 + dx * 0.0065;
        this.pitch = Math.max(-1.55, Math.min(1.565, this.dragState.pitch0 + dy * 0.0065));
        this.dirty = true;
        return;
      }
      if (this.dragState.mode === "pan") {
        if (this.dragState.isMiddle && !this.dragState.moved) {
          if (Math.hypot(dx, dy) <= 5) return;
          this.dragState.moved = true;
        }
        const basis = this._cameraBasis();
        const scale = this.dist / this._focalPx(rect.width || 1, rect.height || 1);
        for (let k = 0; k < 3; k++) {
          this.target[k] = this.dragState.target0[k] - basis.right[k] * dx * scale + basis.up[k] * dy * scale;
        }
        this.dirty = true;
        return;
      }
      if (this.dragState.mode.startsWith("axis_")) {
        const st = this.dragState;
        const ray = this.screenRay(e.clientX, e.clientY);
        const t = this._closestAxisT(ray, st.origin0, st.axisVec);
        let rawTotalCm;
        if (t != null && st.t0 != null) {
          rawTotalCm = t - st.t0;
        } else {
          rawTotalCm = (dx * st.screenDir[0] + dy * st.screenDir[1]) * st.cmPerPx;
        }
        rawTotalCm = Math.max(-25000, Math.min(25000, rawTotalCm));
        const appliedCm = this.callbacks.onGizmoDrag?.(st.axisIdx, rawTotalCm, e);
        this.activeGizmoDragLabel = appliedCm != null ? `${appliedCm >= 0 ? "+" : ""}${Math.round(appliedCm)} cm` : null;
        this.dirty = true;
        return;
      }

      if (this.dragState.mode === "lmb") {
        if (Math.hypot(dx, dy) > 5) this.dragState.moved = true;
        if (this.dragState.moved && this.callbacks.wantsMarquee?.()) {
          this.marqueeRect = { x0: this.dragState.sx, y0: this.dragState.sy, x1: sx, y1: sy };
          this.dirty = true;
        } else {
          this.callbacks.onPointerDrag?.(e, this, this.dragState);
        }
      }
    });

    const handlePointerEnd = (e) => {
      if (e.pointerType === "touch") {
        this.activeTouches.delete(e.pointerId);
        if (this.activeTouches.size < 2) {
          this.pinchState = null;
        }
        if (this.activeTouches.size === 0) {
          const st = this.dragState;
          const hadMulti = this._touchHadMulti;
          this.dragState = null;
          this._touchHadMulti = false;
          if (st?.mode?.startsWith("axis_")) {
            this.activeGizmoDragLabel = null;
            this.callbacks.onGizmoEnd?.();
            this.dirty = true;
          } else if (st?.mode === "touch1" && e.type === "pointerup" && !hadMulti) {
            if (this.marqueeRect) {
              const r = this.marqueeRect;
              this.marqueeRect = null;
              this.dirty = true;
              const hits = this._actorsInScreenRect(r);
              this.callbacks.onMarqueeSelect?.(hits, Boolean(this.callbacks.isTouchMultiSelect?.()));
            } else if (!st.moved) {
              this.callbacks.onPointerClick?.(e, this);
            }
          }
          if (this.marqueeRect) {
            this.marqueeRect = null;
            this.dirty = true;
          }
        }
        return;
      }

      if (!this.dragState) return;
      const st = this.dragState;
      this.dragState = null;

      if (e.type === "pointercancel") {
        if (st.mode === "alt_dup") {
          this.callbacks.onAltDuplicateCancel?.(e, this, st);
        } else if (st.mode.startsWith("axis_")) {
          this.activeGizmoDragLabel = null;
          el.style.cursor = this.hoveredGizmoId ? "grab" : "";
          this.callbacks.onGizmoEnd?.();
        }
        this.marqueeRect = null;
        this.dirty = true;
        return;
      }

      if (st.mode === "alt_dup") {
        this.callbacks.onAltDuplicateEnd?.(e, this, st);
        return;
      }
      if (st.mode === "pan" && st.isMiddle && !st.moved) {
        this.callbacks.onMiddleClick?.(e, this);
        return;
      }
      if (st.mode.startsWith("axis_")) {
        this.activeGizmoDragLabel = null;
        el.style.cursor = this.hoveredGizmoId ? "grab" : "";
        this.callbacks.onGizmoEnd?.();
        this.dirty = true;
        return;
      }
      if (st.mode === "lmb") {
        if (this.marqueeRect) {
          const r = this.marqueeRect;
          this.marqueeRect = null;
          this.dirty = true;
          const hits = this._actorsInScreenRect(r);
          this.callbacks.onMarqueeSelect?.(hits, st.shiftKey);
        } else if (!st.moved) {
          this.callbacks.onPointerClick?.(e, this);
        } else {
          this.callbacks.onPointerDragEnd?.(e, this, st);
        }
      }
    };

    el.addEventListener("pointerup", handlePointerEnd);
    el.addEventListener("pointercancel", handlePointerEnd);

    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const dir = e.deltaY < 0 ? 1 : -1;
        this.callbacks.onWheelSnapStep?.(dir, e);
        return;
      }
      if (e.shiftKey || e.altKey) {
        const dir = e.deltaY > 0 ? 1 : -1;
        this.callbacks.onWheelRotate?.(dir, e);
        return;
      }
      if (this.flyMode) {
        this.flySpeed = Math.max(200, Math.min(8000, this.flySpeed * (e.deltaY < 0 ? 1.18 : 0.85)));
        return;
      }
      const factor = e.deltaY > 0 ? 1.13 : 0.885;
      this.dist = Math.max(150, Math.min(45000, this.dist * factor));
      this.dirty = true;
    }, { passive: false });

    window.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
      this.keysDown.add(e.code);
    });
    window.addEventListener("keyup", (e) => {
      this.keysDown.delete(e.code);
    });
  }

  _actorsInScreenRect(m) {
    const rect = this.glCanvas.getBoundingClientRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    const basis = this._cameraBasis();
    const xMin = Math.min(m.x0, m.x1);
    const xMax = Math.max(m.x0, m.x1);
    const yMin = Math.min(m.y0, m.y1);
    const yMax = Math.max(m.y0, m.y1);
    const ids = [];
    for (const act of this.actors) {
      if ((act.pos?.[2] ?? 0) > this.zSliceMax) continue;
      const p = this.project(act.pos, basis, w, h);
      if (p.visible && p.x >= xMin && p.x <= xMax && p.y >= yMin && p.y <= yMax) {
        ids.push(act.id);
      }
    }
    return ids;
  }
}
