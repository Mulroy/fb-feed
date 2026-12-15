// Full-Catalog Parametric & Freeform Architecture Compiler (public/bp_arch_compiler.js)
// Converts AI-generated Freeform Plans (or legacy Box Specs) into centered, 100% vanilla actors across the full buildable catalog.

import { yawDegToQuat, dirToBeamQuat } from "./bp_snapping.js?v=20261215_1010";
import { decodeAssetToken } from "./bp_sbp_codec.js?v=20261215_1010";

export const ARCH_SPEC_ENUMS = {
  deckStyle: ["coated", "concrete", "asphalt", "frame", "glass"],
  wallStyle: ["concrete", "steel", "pioneer"],
  roofStyle: [
    "none",
    "flat_metal",
    "flat_tar",
    "flat_glass",
    "flat_concrete",
    "sloped_1m_metal",
    "sloped_2m_metal",
    "sloped_4m_metal",
    "sloped_2m_tar",
    "sloped_2m_glass",
    "gable_2m_metal",
    "quarter_pipe_crown",
    "stepped_overhang",
  ],
  cornerStyle: [
    "none",
    "small_metal_pillar",
    "small_concrete_pillar",
    "small_frame_pillar",
    "big_concrete_pillar",
    "big_metal_pillar",
    "painted_beam_chamfer",
    "h_beam_columns",
    "tilted_corner",
  ],
  windowStyle: ["full_frame", "hex_frame", "frame", "panel", "reinforced", "single"],
  doorStyle: ["center_concrete", "side_concrete", "center_steel", "side_steel", "automated_gate", "pioneer_center"],
  trimBeam: ["none", "painted", "metal", "h_beam", "concrete", "shelf"],
  claddingStyle: ["none", "accent_bands", "smooth_panels", "upper_frieze"],
  railings: ["none", "modern", "industrial", "low_barrier", "road_barrier"],
  entryStairs: ["none", "catwalk_stairs", "ramp_1m", "ramp_2m"],
  lighting: ["none", "ceiling", "wall_flood", "street", "all"],
  wingDeckStyle: ["none", "coated", "concrete", "asphalt", "frame", "glass"],
  wingWallStyle: ["concrete", "steel", "pioneer", "glass_curtain", "frame_open"],
  wingRoofStyle: [
    "none",
    "flat_metal",
    "flat_tar",
    "flat_glass",
    "flat_concrete",
    "sloped_1m_metal",
    "sloped_2m_metal",
    "sloped_4m_metal",
    "sloped_2m_tar",
    "sloped_2m_glass",
    "gable_2m_metal",
    "quarter_pipe_crown",
    "stepped_overhang",
    "open_terrace",
  ],
  beamStyle: ["painted", "metal", "h_beam", "concrete", "shelf", "cross", "cable", "cable_cluster"],
  bayToken: [
    "solid",
    "window",
    "full_window",
    "hex_window",
    "panel_window",
    "door",
    "gate",
    "conveyor_1",
    "conveyor_2",
    "conveyor_3",
    "tilted",
  ],
};

export const NEUTRAL_PALETTE = {
  primary: "#CCCCCC",
  secondary: "#555555",
  accent: "#888888",
  deck: "#666666",
  glow: "#FFFFFF",
  glowEmissive: 0,
};

export const DEFAULT_ARCH_SPEC = {
  name: "Custom Blueprint",
  footprint: { baysX: 2, baysY: 2, floors: 1, frontPatioHalf: false },
  styles: {
    deck: "concrete",
    wall: "concrete",
    roof: "flat_concrete",
    corner: "none",
    window: "full_frame",
    door: "center_concrete",
    trimBeam: "none",
    cladding: "none",
  },
  palette: { ...NEUTRAL_PALETTE },
  facades: {
    front: ["solid", "solid"],
    back: ["solid", "solid"],
    left: ["solid", "solid"],
    right: ["solid", "solid"],
  },
  details: {
    baseGlowStrip: false,
    entryCanopy: false,
    entryStairs: "none",
    railings: "none",
    conduits: false,
    lighting: "none",
    roofGreebles: false,
    interiorConsole: false,
    roofSignLabel: "",
  },
  customPlacements: [],
};

export function unwrapAiSpec(raw) {
  let obj = Array.isArray(raw) ? raw[0] : raw;
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    if (!obj.wings && !obj.footprint && !obj.styles && !obj.beams && !obj.parts && !obj.signBands) {
      const inner = obj.blueprint || obj.spec || obj.plan || obj.data;
      if (inner && typeof inner === "object") {
        obj = Array.isArray(inner) ? inner[0] : inner;
      }
    }
  }
  return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
}

export function isFreeformBlueprintPlan(raw) {
  const obj = unwrapAiSpec(raw);
  if (obj.mode === "freeform") return true;
  if (Array.isArray(obj.wings)) return true;
  if (Array.isArray(obj.beams) && obj.beams.length > 0) return true;
  if (Array.isArray(obj.parts) && obj.parts.length > 0) return true;
  if (Array.isArray(obj.signBands) && obj.signBands.length > 0) return true;
  return false;
}

function clampInt(v, mn, mx, def) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(mn, Math.min(mx, n));
}

function clampFloat(v, mn, mx, def) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(mn, Math.min(mx, n));
}

function normHex(h, fallback) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || "").trim());
  return m ? `#${m[1].toUpperCase()}` : fallback;
}

function normColorRef(val, fallback = "") {
  const s = String(val ?? "").trim();
  if (!s) return fallback;
  if (["primary", "secondary", "accent", "deck", "glow", "body", "trim"].includes(s)) return s;
  if (/^#?[0-9a-f]{6}$/i.test(s)) return normHex(s, fallback);
  return fallback;
}

function pickEnum(val, list, fallback) {
  const s = String(val || "").trim();
  return list.includes(s) ? s : fallback;
}

function fitBayList(arr, count, fallbackPattern) {
  const list = Array.isArray(arr) && arr.length ? arr : fallbackPattern;
  const out = [];
  for (let i = 0; i < count; i++) {
    const raw = list[i % list.length];
    out.push(ARCH_SPEC_ENUMS.bayToken.includes(raw) ? raw : "solid");
  }
  return out;
}

function snapStep(v, step, mn, mx, def) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return def;
  const clamped = Math.max(mn, Math.min(mx, n));
  return Math.round(clamped / step) * step;
}

function parseVec3(arr, fallback = null) {
  if (!Array.isArray(arr) || arr.length < 3) return fallback;
  const x = parseFloat(arr[0]);
  const y = parseFloat(arr[1]);
  const z = parseFloat(arr[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return fallback;
  return [x, y, z];
}

export function normalizeArchSpec(raw = {}) {
  const src = unwrapAiSpec(raw);
  const fpSrc = src.footprint || {};
  const stSrc = src.styles || {};
  const palSrc = src.palette || {};
  const facSrc = src.facades || {};
  const detSrc = src.details || {};

  const baysX = clampInt(fpSrc.baysX, 1, 16, DEFAULT_ARCH_SPEC.footprint.baysX);
  const baysY = clampInt(fpSrc.baysY, 1, 16, DEFAULT_ARCH_SPEC.footprint.baysY);
  const floors = clampInt(fpSrc.floors, 1, 12, DEFAULT_ARCH_SPEC.footprint.floors);

  return {
    name: String(src.name || DEFAULT_ARCH_SPEC.name).slice(0, 60).trim() || DEFAULT_ARCH_SPEC.name,
    footprint: {
      baysX,
      baysY,
      floors,
      frontPatioHalf: fpSrc.frontPatioHalf !== undefined ? Boolean(fpSrc.frontPatioHalf) : false,
    },
    styles: {
      deck: pickEnum(stSrc.deck, ARCH_SPEC_ENUMS.deckStyle, DEFAULT_ARCH_SPEC.styles.deck),
      wall: pickEnum(stSrc.wall, ARCH_SPEC_ENUMS.wallStyle, DEFAULT_ARCH_SPEC.styles.wall),
      roof: pickEnum(stSrc.roof, ARCH_SPEC_ENUMS.roofStyle, DEFAULT_ARCH_SPEC.styles.roof),
      corner: pickEnum(stSrc.corner, ARCH_SPEC_ENUMS.cornerStyle, DEFAULT_ARCH_SPEC.styles.corner),
      window: pickEnum(stSrc.window, ARCH_SPEC_ENUMS.windowStyle, DEFAULT_ARCH_SPEC.styles.window),
      door: pickEnum(stSrc.door, ARCH_SPEC_ENUMS.doorStyle, DEFAULT_ARCH_SPEC.styles.door),
      trimBeam: pickEnum(stSrc.trimBeam, ARCH_SPEC_ENUMS.trimBeam, DEFAULT_ARCH_SPEC.styles.trimBeam),
      cladding: pickEnum(stSrc.cladding, ARCH_SPEC_ENUMS.claddingStyle, DEFAULT_ARCH_SPEC.styles.cladding),
    },
    palette: {
      primary: normHex(palSrc.primary, NEUTRAL_PALETTE.primary),
      secondary: normHex(palSrc.secondary, NEUTRAL_PALETTE.secondary),
      accent: normHex(palSrc.accent, NEUTRAL_PALETTE.accent),
      deck: normHex(palSrc.deck, NEUTRAL_PALETTE.deck),
      glow: normHex(palSrc.glow, NEUTRAL_PALETTE.glow),
      glowEmissive: clampFloat(palSrc.glowEmissive, 0, 3, NEUTRAL_PALETTE.glowEmissive),
    },
    facades: {
      front: fitBayList(facSrc.front, baysX, ["solid"]),
      back: fitBayList(facSrc.back, baysX, ["solid"]),
      left: fitBayList(facSrc.left, baysY, ["solid"]),
      right: fitBayList(facSrc.right, baysY, ["solid"]),
    },
    details: {
      baseGlowStrip: detSrc.baseGlowStrip !== undefined ? Boolean(detSrc.baseGlowStrip) : false,
      entryCanopy: detSrc.entryCanopy !== undefined ? Boolean(detSrc.entryCanopy) : false,
      entryStairs: pickEnum(detSrc.entryStairs, ARCH_SPEC_ENUMS.entryStairs, "none"),
      railings: pickEnum(detSrc.railings, ARCH_SPEC_ENUMS.railings, "none"),
      conduits: detSrc.conduits !== undefined ? Boolean(detSrc.conduits) : false,
      lighting: pickEnum(detSrc.lighting, ARCH_SPEC_ENUMS.lighting, "none"),
      roofGreebles: detSrc.roofGreebles !== undefined ? Boolean(detSrc.roofGreebles) : false,
      interiorConsole: detSrc.interiorConsole !== undefined ? Boolean(detSrc.interiorConsole) : false,
      roofSignLabel: String(detSrc.roofSignLabel || "").slice(0, 32).trim(),
    },
    customPlacements: Array.isArray(src.customPlacements) ? src.customPlacements.slice(0, 48) : [],
  };
}

export function normalizeFreeformPlan(raw = {}) {
  const src = unwrapAiSpec(raw);
  const palSrc = src.palette || {};
  const palette = {
    primary: normHex(palSrc.primary, NEUTRAL_PALETTE.primary),
    secondary: normHex(palSrc.secondary, NEUTRAL_PALETTE.secondary),
    accent: normHex(palSrc.accent, NEUTRAL_PALETTE.accent),
    deck: normHex(palSrc.deck, NEUTRAL_PALETTE.deck),
    glow: normHex(palSrc.glow, NEUTRAL_PALETTE.glow),
    glowEmissive: clampFloat(palSrc.glowEmissive, 0, 3, NEUTRAL_PALETTE.glowEmissive),
  };

  const validSides = new Set(["front", "back", "left", "right"]);
  const rawWings = Array.isArray(src.wings) ? src.wings.slice(0, 24) : [];
  const wings = rawWings
    .filter((w) => w && typeof w === "object")
    .map((w, idx) => {
      // Unambiguous sizeX (X depth in 800cm bays) and sizeY (Y width in 800cm bays),
      // with backward compatibility for legacy baysY (X span) and baysX (Y span).
      const spanX = clampInt(w.sizeX !== undefined ? w.sizeX : w.baysY, 1, 16, 2);
      const spanY = clampInt(w.sizeY !== undefined ? w.sizeY : w.baysX, 1, 16, 2);
      const floors = clampInt(w.floors, 0, 12, 1);
      const facSrc = w.facades || {};
      const originVec = parseVec3(w.origin);
      const origin = originVec
        ? [originVec[0], originVec[1], Math.max(0, originVec[2])]
        : null;
      const rawRoof = String(w.roof || "").trim();
      const roof = rawRoof
        ? pickEnum(rawRoof, ARCH_SPEC_ENUMS.wingRoofStyle, "none")
        : "none";
      const openSides = Array.isArray(w.openSides)
        ? [...new Set(w.openSides.map((s) => String(s || "").trim().toLowerCase()).filter((s) => validSides.has(s)))]
        : [];
      const paintRole = normColorRef(w.paintRole, "primary") || "primary";

      return {
        id: String(w.id || `wing_${idx + 1}`).slice(0, 32).trim() || `wing_${idx + 1}`,
        origin,
        gx: snapStep(w.gx, 0.25, -12, 12, 0),
        gy: snapStep(w.gy, 0.25, -12, 12, 0),
        baseZ: snapStep(w.baseZ, 50, 0, 9600, 0),
        baysX: spanY,
        baysY: spanX,
        floors,
        deck: pickEnum(w.deck, ARCH_SPEC_ENUMS.wingDeckStyle, "concrete"),
        wall: pickEnum(w.wall, ARCH_SPEC_ENUMS.wingWallStyle, "concrete"),
        roof,
        corner: pickEnum(w.corner, ARCH_SPEC_ENUMS.cornerStyle, "none"),
        window: pickEnum(w.window, ARCH_SPEC_ENUMS.windowStyle, "full_frame"),
        door: pickEnum(w.door, ARCH_SPEC_ENUMS.doorStyle, "center_concrete"),
        trimBeam: pickEnum(w.trimBeam, ARCH_SPEC_ENUMS.trimBeam, "none"),
        cladding: pickEnum(w.cladding, ARCH_SPEC_ENUMS.claddingStyle, "none"),
        railings: pickEnum(w.railings, ARCH_SPEC_ENUMS.railings, "none"),
        paintRole,
        wallColor: normColorRef(w.wallColor, ""),
        deckColor: normColorRef(w.deckColor, ""),
        roofColor: normColorRef(w.roofColor, ""),
        trimColor: normColorRef(w.trimColor, ""),
        accentColor: normColorRef(w.accentColor, ""),
        openSides,
        frontPatioHalf: Boolean(w.frontPatioHalf),
        baseGlowStrip: Boolean(w.baseGlowStrip),
        facades: {
          front: fitBayList(facSrc.front, spanY, ["solid"]),
          back: fitBayList(facSrc.back, spanY, ["solid"]),
          left: fitBayList(facSrc.left, spanX, ["solid"]),
          right: fitBayList(facSrc.right, spanX, ["solid"]),
        },
      };
    });

  const beams = (Array.isArray(src.beams) ? src.beams.slice(0, 600) : [])
    .filter((b) => b && typeof b === "object")
    .map((b) => {
      const from = parseVec3(b.from);
      const to = parseVec3(b.to);
      if (!from || !to) return null;
      const rep = b.repeat && typeof b.repeat === "object" ? b.repeat : null;
      const repCount = rep ? clampInt(rep.count, 1, 64, 1) : 1;
      const repStep = rep ? parseVec3(rep.step, [0, 0, 0]) : [0, 0, 0];
      const rawCls = String(b.className || "").trim();
      const className = rawCls ? (rawCls.endsWith("_C") ? rawCls : `${rawCls}_C`) : "";
      return {
        style: pickEnum(b.style, ARCH_SPEC_ENUMS.beamStyle, "painted"),
        className,
        from,
        to,
        roll: clampFloat(b.roll, -180, 180, 0),
        paint: normColorRef(b.paint ?? b.color, "secondary") || "secondary",
        secondaryPaint: normColorRef(b.secondaryPaint ?? b.secondaryColor, ""),
        repeat: { count: repCount, step: repStep },
      };
    })
    .filter(Boolean);

  const validFaces = new Set(["+X", "-X", "+Y", "-Y"]);
  const signBands = (Array.isArray(src.signBands) ? src.signBands.slice(0, 200) : [])
    .filter((sb) => sb && typeof sb === "object")
    .map((sb) => {
      const face = String(sb.face || "+X").trim().toUpperCase();
      if (!validFaces.has(face)) return null;
      const u0 = parseFloat(sb.u0);
      const u1 = parseFloat(sb.u1);
      const v0 = parseFloat(sb.v0);
      const v1 = parseFloat(sb.v1);
      const plane = parseFloat(sb.plane);
      if (![u0, u1, v0, v1, plane].every(Number.isFinite)) return null;
      const colorRaw = String(sb.color || "primary").trim();
      const color = ["primary", "secondary", "accent", "deck", "glow"].includes(colorRaw)
        ? palette[colorRaw]
        : normHex(colorRaw, palette.primary);
      return {
        face,
        u0: Math.min(u0, u1),
        u1: Math.max(u0, u1),
        v0: Math.max(0, Math.min(v0, v1)),
        v1: Math.max(0, Math.max(v0, v1)),
        plane,
        color,
        emissive: clampFloat(sb.emissive, 0, 3, 0),
        text: String(sb.text || "").slice(0, 64).trim(),
      };
    })
    .filter(Boolean);

  const parts = (Array.isArray(src.parts) ? src.parts.slice(0, 1000) : [])
    .filter((p) => p && typeof p === "object")
    .map((p) => {
      const pos = parseVec3(p.pos);
      const rawCls = String(p.className || "").trim();
      if (!pos || !rawCls) return null;
      const className = rawCls.endsWith("_C") ? rawCls : `${rawCls}_C`;
      const rep = p.repeat && typeof p.repeat === "object" ? p.repeat : null;
      const count = rep ? clampInt(rep.count, 1, 64, 1) : 1;
      const step = rep ? parseVec3(rep.step, [0, 0, 0]) : [0, 0, 0];
      const gridRaw = p.grid && typeof p.grid === "object" ? p.grid : null;
      const grid = gridRaw
        ? {
            countX: clampInt(gridRaw.countX, 1, 32, 1),
            countY: clampInt(gridRaw.countY, 1, 32, 1),
            countZ: clampInt(gridRaw.countZ, 1, 16, 1),
            stepX: Number.isFinite(parseFloat(gridRaw.stepX)) ? parseFloat(gridRaw.stepX) : 0,
            stepY: Number.isFinite(parseFloat(gridRaw.stepY)) ? parseFloat(gridRaw.stepY) : 0,
            stepZ: Number.isFinite(parseFloat(gridRaw.stepZ)) ? parseFloat(gridRaw.stepZ) : 0,
          }
        : null;
      const yaw = Number.isFinite(parseFloat(p.yaw)) ? parseFloat(p.yaw) : 0;
      const beamLength = p.beamLength !== undefined ? clampFloat(p.beamLength, 100, 4000, 400) : null;
      const zAnchor = String(p.zAnchor || "").trim().toLowerCase() === "bottom" ? "bottom" : "pivot";
      const signRaw = p.sign && typeof p.sign === "object" ? p.sign : null;
      const sign = signRaw
        ? {
            bgColor: normColorRef(signRaw.bgColor ?? signRaw.color, ""),
            fgColor: normColorRef(signRaw.fgColor, ""),
            auxColor: normColorRef(signRaw.auxColor, ""),
            emissive: clampFloat(signRaw.emissive, 0, 3, 0),
            text: String(signRaw.text ?? p.label ?? "").slice(0, 64).trim(),
          }
        : null;

      return {
        className,
        pos: [pos[0], pos[1], Math.max(0, pos[2])],
        zAnchor,
        yaw,
        paint: normColorRef(p.paint ?? p.color, "primary") || "primary",
        secondaryPaint: normColorRef(p.secondaryPaint ?? p.secondaryColor, ""),
        repeat: { count, step },
        ...(grid ? { grid } : {}),
        label: String(p.label || "").slice(0, 64).trim(),
        ...(sign ? { sign } : {}),
        ...(beamLength !== null ? { beamLength } : {}),
      };
    })
    .filter(Boolean);

  return {
    mode: "freeform",
    name: String(src.name || "AI Custom Blueprint").slice(0, 64).trim() || "AI Custom Blueprint",
    designSummary: String(src.designSummary || "").slice(0, 500).trim(),
    palette,
    wings,
    beams,
    signBands,
    parts,
  };
}

export function extractJsonFromText(rawText) {
  const txt = String(rawText || "").trim();
  if (!txt) throw new Error("Empty text");
  let cleaned = txt;
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(txt);
  if (fenceMatch) cleaned = fenceMatch[1].trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  cleaned = cleaned.replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(cleaned);
}

let cachedCatalogRefKey = "";
let cachedCatalogRefText = "";

export function buildCatalogPromptReference(catalog) {
  const buildables = Array.isArray(catalog?.buildables) ? catalog.buildables : [];
  if (!buildables.length) return "(Catalog not loaded)";
  const cacheKey = `${buildables.length}:${buildables[0]?.className || ""}:${buildables[buildables.length - 1]?.className || ""}`;
  if (cacheKey === cachedCatalogRefKey && cachedCatalogRefText) {
    return cachedCatalogRefText;
  }

  const groups = new Map();
  const round10 = (v) => Math.round((Number(v) || 0) / 10) * 10;

  for (const b of buildables) {
    if (!b || b.isSpline || !b.className) continue;
    const cat = b.category || "Other";
    const sub = b.subCategory || "Other";
    const bd = b.bounds || {};
    const sz = bd.size || [0, 0, 0];
    const mn = bd.min || [0, 0, 0];
    const mx = bd.max || [0, 0, 0];
    const sig = `${round10(sz[0])}x${round10(sz[1])}x${round10(sz[2])} z:${round10(mn[2])}..${round10(mx[2])}`;
    const key = `${cat}/${sub}|${sig}`;
    if (!groups.has(key)) {
      groups.set(key, { cat, sub, sig, classes: [] });
    }
    groups.get(key).classes.push(b.className);
  }

  const lines = [...groups.values()]
    .sort((a, b) => `${a.cat}/${a.sub}|${a.sig}`.localeCompare(`${b.cat}/${b.sub}|${b.sig}`))
    .map((g) => `[${g.cat}/${g.sub} | ${g.sig}] ${g.classes.sort().join(", ")}`);

  cachedCatalogRefKey = cacheKey;
  cachedCatalogRefText = lines.join("\n");
  return cachedCatalogRefText;
}

export function buildVisionPrompt({ currentSpec = null, isRefine = false, userPrompt = "", hasImage = true } = {}) {
  const notes = String(userPrompt || "").trim();
  const baseSchema = `{
  "name": "Short descriptive building name",
  "footprint": { "baysX": 1..16, "baysY": 1..16, "floors": 1..12, "frontPatioHalf": false },
  "styles": {
    "deck": "coated|concrete|asphalt|frame|glass",
    "wall": "concrete|steel|pioneer",
    "roof": "none|flat_metal|flat_tar|flat_glass|flat_concrete|sloped_1m_metal|sloped_2m_metal|sloped_4m_metal|sloped_2m_tar|sloped_2m_glass|gable_2m_metal|quarter_pipe_crown|stepped_overhang",
    "corner": "none|small_metal_pillar|small_concrete_pillar|small_frame_pillar|big_concrete_pillar|big_metal_pillar|painted_beam_chamfer|h_beam_columns|tilted_corner",
    "window": "full_frame|hex_frame|frame|panel|reinforced|single",
    "door": "center_concrete|side_concrete|center_steel|side_steel|automated_gate|pioneer_center",
    "trimBeam": "none|painted|metal|h_beam|concrete|shelf",
    "cladding": "none|accent_bands|smooth_panels|upper_frieze"
  },
  "palette": {
    "primary": "#RRGGBB",
    "secondary": "#RRGGBB",
    "accent": "#RRGGBB",
    "deck": "#RRGGBB",
    "glow": "#RRGGBB",
    "glowEmissive": 0..3
  },
  "facades": {
    "front": ["array of length baysX using: solid, window, full_window, hex_window, panel_window, door, gate, tilted"],
    "back": ["length baysX"],
    "left": ["length baysY"],
    "right": ["length baysY"]
  },
  "details": {
    "baseGlowStrip": false,
    "entryCanopy": false,
    "entryStairs": "none|catwalk_stairs|ramp_1m|ramp_2m",
    "railings": "none|modern|industrial|low_barrier|road_barrier",
    "conduits": false,
    "lighting": "none|ceiling|wall_flood|street|all",
    "roofGreebles": false,
    "interiorConsole": false,
    "roofSignLabel": ""
  }
}`;

  const lines = [];
  if (isRefine && currentSpec && hasImage) {
    lines.push("Compare Image 1 (target reference) with the attached 3D render and adjust the JSON spec so the silhouette, scale, materials, openings, and exact colors match Image 1.");
  } else if (hasImage) {
    lines.push("Analyze this reference image faithfully and produce a JSON spec matching ONLY what is visible in the image (scale, silhouette, roof, materials, and exact #RRGGBB colors). Do not invent unrequested features or colors.");
  } else {
    lines.push(`Design a structure matching: ${notes || "Custom building"}`);
  }
  if (notes && (hasImage || isRefine)) lines.push(`User instructions: ${notes}`);
  if (isRefine && currentSpec) lines.push("Current Spec:", JSON.stringify(currentSpec, null, 2));
  lines.push("Return ONLY valid JSON matching this schema:", baseSchema);
  return lines.join("\n\n");
}

export function buildFreeformArchitectPrompt({
  catalog = null,
  currentPlan = null,
  isRefine = false,
  userPrompt = "",
  hasImage = true,
  multiAngle = false,
} = {}) {
  const notes = String(userPrompt || "").trim();
  const catalogRef = buildCatalogPromptReference(catalog);

  const schema = `{
  "mode": "freeform",
  "name": "Descriptive name of the subject",
  "designSummary": "Brief description of overall dimensions, materials, colors, and piece choices matching the subject",
  "palette": {
    "primary": "#RRGGBB",
    "secondary": "#RRGGBB",
    "accent": "#RRGGBB",
    "deck": "#RRGGBB",
    "glow": "#RRGGBB",
    "glowEmissive": 0
  },
  "parts": [
    {
      "className": "Exact_ClassName_C",
      "pos": [x_cm, y_cm, z_cm],
      "zAnchor": "bottom",
      "yaw": 0,
      "paint": "#RRGGBB",
      "secondaryPaint": "#RRGGBB",
      "grid": { "countX": 1, "countY": 1, "countZ": 1, "stepX": 800, "stepY": 800, "stepZ": 400 },
      "repeat": { "count": 1, "step": [0, 0, 0] },
      "beamLength": 400,
      "sign": { "bgColor": "#RRGGBB", "fgColor": "#RRGGBB", "emissive": 0, "text": "" }
    }
  ],
  "beams": [
    {
      "style": "painted|metal|h_beam|concrete|shelf|cross|cable|cable_cluster",
      "from": [x1, y1, z1],
      "to": [x2, y2, z2],
      "roll": 0,
      "paint": "#RRGGBB",
      "repeat": { "count": 1, "step": [0, 0, 0] }
    }
  ],
  "wings": [
    {
      "id": "optional_volume",
      "origin": [x_cm, y_cm, z_cm],
      "sizeX": 2,
      "sizeY": 3,
      "floors": 1,
      "deck": "none|coated|concrete|asphalt|frame|glass",
      "wall": "concrete|steel|pioneer|glass_curtain|frame_open",
      "roof": "none|flat_metal|flat_tar|flat_glass|flat_concrete|sloped_1m_metal|sloped_2m_metal|sloped_4m_metal|sloped_2m_tar|sloped_2m_glass|gable_2m_metal|quarter_pipe_crown|stepped_overhang|open_terrace",
      "corner": "none|small_metal_pillar|small_concrete_pillar|small_frame_pillar|big_concrete_pillar|big_metal_pillar|painted_beam_chamfer|h_beam_columns|tilted_corner",
      "window": "full_frame|hex_frame|frame|panel|reinforced|single",
      "door": "center_concrete|side_concrete|center_steel|side_steel|automated_gate|pioneer_center",
      "trimBeam": "none|painted|metal|h_beam|concrete|shelf",
      "cladding": "none|accent_bands|smooth_panels|upper_frieze",
      "railings": "none|modern|industrial|low_barrier|road_barrier",
      "wallColor": "#RRGGBB",
      "deckColor": "#RRGGBB",
      "roofColor": "#RRGGBB",
      "trimColor": "#RRGGBB",
      "accentColor": "#RRGGBB",
      "openSides": [],
      "facades": { "front": ["solid"], "back": ["solid"], "left": ["solid"], "right": ["solid"] }
    }
  ],
  "signBands": [
    { "face": "+X|-X|+Y|-Y", "u0": -400, "u1": 400, "v0": 100, "v1": 150, "plane": 430, "color": "#RRGGBB", "emissive": 0, "text": "" }
  ]
}`;

  const rules = [
    "DESIGN PRINCIPLES — STRICT IMAGE FIDELITY & FULL FREEDOM:",
    "- Reproduce ONLY what is actually in the reference image (or user prompt). There is NO fixed size, NO fixed color scheme, and NO obligation to use any specific buildable or template.",
    "- Do NOT add unrequested sci-fi tropes, neon glow strips, antennas, catwalks, corner pillars, overhangs, or doors if they are not visible in the image.",
    "- Choose freely from ANY category in the full catalog below (Foundations, Ramps, Inverted Ramps, Quarter Pipes, Walls, Tilted/Ramp/Window/Door Walls, Roofs, Pillars, Beams, Signs, Special, Pipes, Power, Production, Logistics).",
    "- Use exact #RRGGBB hex colors sampled directly from each part of the image! Every entry in `parts`, `beams`, `signBands`, and `wings` (via `wallColor`, `deckColor`, `roofColor`, `trimColor`, `accentColor`) supports direct #RRGGBB hex colors.",
    "- You may omit `wings` (`\"wings\": []`) completely and build 100% from `parts` + `beams` + `signBands` for bridges, towers, curves, arches, sculptures, machinery, gabled houses, or non-boxy structures — or combine `wings` (optional helper for rectangular rooms) with `parts` and `beams`.",
    "",
    "COORDINATE, BOUNDING-BOX & ORIENTATION RULES:",
    "- Units are centimeters (1 m = 100 cm). +X = Front, -X = Back, +Y = Right, -Y = Left, +Z = Up, ground = Z 0.",
    "- Each catalog entry below lists `[sizeX x sizeY x sizeZ z:zMin..zMax]` in cm.",
    "- Set `\"zAnchor\": \"bottom\"` on a `parts` entry so `pos[2]` places the BOTTOM of that piece's bounding box at `pos[2]` (e.g. `pos: [0,0,0], zAnchor: \"bottom\"` rests flush on Z=0 regardless of whether the mesh pivot is centered like foundations/pillars or bottom-aligned like walls).",
    "- Wall yaw (all walls are 50cm thick along local X, 800cm wide along local Y): Front (+X face) yaw=0, Back (-X face) yaw=180, Right (+Y face) yaw=90, Left (-Y face) yaw=-90.",
    "- Ramps / Inverted Ramps / Quarter Pipes: slope rises toward -X at yaw=0; rotate yaw in 90-degree steps (0, 90, 180, -90) to face any direction.",
    "- Signs used as colored panels or text boards: yaw=-90 faces +X, yaw=90 faces -X, yaw=0 faces +Y, yaw=180 faces -Y. Set `sign.emissive` to 0 for matte painted panels, or 1..3 only for actual glowing/lit areas.",
    "- Use `grid: { countX, countY, countZ, stepX, stepY, stepZ }` or `repeat: { count, step }` in `parts` to tile rows, walls, roofs, or stacks concisely without repeating dozens of JSON objects.",
    "- `beams` accept any 3D start/end `[x,y,z]` points (auto-split into valid 100-4000cm segments) and optional `repeat`.",
    "- Optional `wings[]`: `origin: [cx, cy, z]` centers a rectangular grid of `sizeX` (along X, 800cm each) x `sizeY` (along Y, 800cm each) x `floors` (400cm each). Every decorative wing field (`roof`, `corner`, `trimBeam`, `cladding`, `railings`) defaults to `\"none\"` unless you set it.",
    "",
    "FULL BUILDABLE CATALOG (use exact ClassName strings):",
    catalogRef,
  ].join("\n");

  if (isRefine && currentPlan && hasImage) {
    const viewDesc = multiAngle
      ? [
          "You are a 3D CAD architect refining a blueprint to match a target reference image.",
          "Attached images:",
          "- Image 1: TARGET REFERENCE IMAGE (what the blueprint must look like).",
          "- Image 2: Current 3D blueprint render (3/4 Hero view).",
          "- Image 3: Current 3D blueprint render (Front +X elevation).",
          "- Image 4: Current 3D blueprint render (Right +Y side elevation).",
          "Carefully inspect all mismatches between Image 1 and Images 2-4: silhouette/shape, proportions, scale, roof/top geometry, missing or extra parts, piece alignments/gaps, and #RRGGBB colors.",
          "Return a complete, updated Freeform Blueprint Plan JSON that fixes those mismatches.",
        ].join("\n")
      : [
          "Compare Image 1 (target reference) with Image 2 (current 3D blueprint render).",
          "Fix silhouette, proportions, scale, piece choices, alignments, and exact #RRGGBB colors so the 3D blueprint closely matches Image 1. Return a complete updated JSON plan.",
        ].join("\n");

    const parts = [viewDesc];
    if (notes) parts.push(`User instructions: ${notes}`);
    parts.push(rules, "Current Plan JSON:", JSON.stringify(currentPlan, null, 2), "Return ONLY valid JSON matching this schema (no markdown prose):", schema);
    return parts.join("\n\n");
  }

  if (isRefine && currentPlan && !hasImage) {
    const parts = [
      "Inspect the attached 3D render and Current Plan JSON below.",
      notes
        ? `Modify the Freeform Blueprint Plan JSON to fulfill these user instructions: ${notes}`
        : "Refine the proportions, piece alignment, structural detail, and colors based on the 3D render.",
      rules,
      "Current Plan JSON:",
      JSON.stringify(currentPlan, null, 2),
      "Return ONLY valid JSON matching this schema (no markdown prose):",
      schema,
    ];
    return parts.join("\n\n");
  }

  if (hasImage) {
    const parts = [
      "You are a 3D modular CAD architect. Study the uploaded reference image carefully: identify its true subject, proportions, architectural/structural form, surface materials, openings, and exact #RRGGBB colors, then build an accurate 3D representation using ONLY what is visible in the image.",
    ];
    if (notes) parts.push(`User instructions / overrides: ${notes}`);
    parts.push(rules, "Return ONLY valid JSON matching this schema (no markdown prose):", schema);
    return parts.join("\n\n");
  }

  return [
    "You are a 3D modular CAD architect. Build a bespoke 3D blueprint faithfully matching the user prompt below, choosing appropriate dimensions, materials, colors, and catalog pieces.",
    `User prompt: ${notes || "Simple timber-and-concrete workshop building"}`,
    rules,
    "Return ONLY valid JSON matching this schema (no markdown prose):",
    schema,
  ].join("\n\n");
}

function normalizeClassKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/_c$/i, "")
    .replace(/[^a-z0-9]/g, "");
}

function buildClassLookup(catalog) {
  const byCls = new Map();
  const byLower = new Map();
  const byNorm = new Map();
  for (const b of catalog?.buildables || []) {
    if (!b?.className) continue;
    byCls.set(b.className, b);
    byLower.set(b.className.toLowerCase(), b);
    const nk = normalizeClassKey(b.className);
    if (nk && !byNorm.has(nk)) byNorm.set(nk, b);
  }
  byCls._lower = byLower;
  byCls._norm = byNorm;
  return byCls;
}

export function resolveCatalogClass(byCls, rawName) {
  const s = String(rawName || "").trim();
  if (!s || !byCls) return null;
  if (byCls.has(s)) return byCls.get(s);
  const withC = s.endsWith("_C") ? s : `${s}_C`;
  if (byCls.has(withC)) return byCls.get(withC);
  if (byCls._lower) {
    const lowHit = byCls._lower.get(withC.toLowerCase()) || byCls._lower.get(s.toLowerCase());
    if (lowHit) return lowHit;
  }
  if (byCls._norm) {
    const normHit = byCls._norm.get(normalizeClassKey(s));
    if (normHit) return normHit;
  }
  return null;
}

function resolveBld(byCls, ...candidates) {
  for (const c of candidates) {
    const hit = resolveCatalogClass(byCls, c);
    if (hit) return hit;
  }
  return null;
}

const SIGN_LAYOUT_4M = "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign4x1_1.BPW_Sign4x1_1_C";
const SIGN_LAYOUT_2M = "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign2x1_14.BPW_Sign2x1_14_C";
const SIGN_LAYOUT_SQUARE = "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign1x1_2.BPW_Sign1x1_2_C";

function roundPt(p) {
  return [
    Math.round(p[0] * 10) / 10,
    Math.round(p[1] * 10) / 10,
    Math.round(p[2] * 10) / 10,
  ];
}

function createCompilerContext(byCls, pal) {
  const actors = [];
  const warnings = [];
  const usedClasses = new Set();

  const customPaint = (primaryHex, secondaryHex = pal.secondary) => ({
    colorSlot: 255,
    swatchId: "SwatchDesc_Custom",
    swatchPath: "/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Custom.SwatchDesc_Custom_C",
    primaryColor: primaryHex,
    secondaryColor: secondaryHex,
    explicitPaint: true,
  });

  const bodyPaint = customPaint(pal.primary, pal.secondary);
  const trimPaint = customPaint(pal.secondary, pal.primary);
  const accentPaint = customPaint(pal.accent, pal.secondary);
  const deckPaint = customPaint(pal.deck, pal.secondary);
  const glowPaint = customPaint(pal.glow, pal.secondary);

  function resolveColorHex(roleOrHex, fallbackHex = pal.primary) {
    const s = String(roleOrHex || "").trim();
    if (!s) return fallbackHex;
    if (s === "primary" || s === "body") return pal.primary;
    if (s === "secondary" || s === "trim") return pal.secondary;
    if (s === "accent") return pal.accent;
    if (s === "deck") return pal.deck;
    if (s === "glow") return pal.glow;
    if (/^#?[0-9a-f]{6}$/i.test(s)) return normHex(s, fallbackHex);
    return fallbackHex;
  }

  function resolvePaint(roleOrHex, fallback = bodyPaint, secondaryRoleOrHex = "") {
    const s = String(roleOrHex || "").trim();
    const secHex = secondaryRoleOrHex ? resolveColorHex(secondaryRoleOrHex, pal.secondary) : pal.secondary;
    if (!s) {
      return secondaryRoleOrHex ? customPaint(fallback?.primaryColor || pal.primary, secHex) : fallback;
    }
    if (!secondaryRoleOrHex) {
      if (s === "primary" || s === "body") return bodyPaint;
      if (s === "secondary" || s === "trim") return trimPaint;
      if (s === "accent") return accentPaint;
      if (s === "deck") return deckPaint;
      if (s === "glow") return glowPaint;
    }
    if (["primary", "body", "secondary", "trim", "accent", "deck", "glow"].includes(s) || /^#?[0-9a-f]{6}$/i.test(s)) {
      return customPaint(resolveColorHex(s, fallback?.primaryColor || pal.primary), secHex);
    }
    return fallback;
  }

  function addPiece(bld, pos, quat, paint = bodyPaint, extra = {}) {
    if (!bld) return null;
    usedClasses.add(bld.className);
    const act = {
      classPath: decodeAssetToken(bld.classPath),
      recipePath: decodeAssetToken(bld.recipePath),
      buildable: bld,
      pos: roundPt(pos),
      quat: [...quat],
      scale: [1, 1, 1],
      customization: paint ? { ...paint } : { colorSlot: 0 },
      dirty: true,
      ...extra,
    };
    actors.push(act);
    return act;
  }

  function addBeamSegment(bld, p0, p1, paint = accentPaint, rollDeg = 0) {
    if (!bld) return;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const totalLen = Math.hypot(dx, dy, dz);
    if (totalLen < 20) return;

    const dir = [dx / totalLen, dy / totalLen, dz / totalLen];
    let q = dirToBeamQuat(dir);
    if (rollDeg) {
      const hr = (rollDeg * Math.PI) / 360;
      const qr = [Math.sin(hr), 0, 0, Math.cos(hr)];
      const [ax, ay, az, aw] = q;
      const [bx, by, bz, bw] = qr;
      q = [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
      ];
    }

    const segs = Math.max(1, Math.ceil(totalLen / 4000));
    const segLen = Math.max(100, Math.min(4000, Math.round((totalLen / segs) * 10) / 10));
    for (let s = 0; s < segs; s++) {
      const start = [
        p0[0] + dir[0] * segLen * s,
        p0[1] + dir[1] * segLen * s,
        p0[2] + dir[2] * segLen * s,
      ];
      addPiece(bld, start, q, paint, { beamLength: segLen });
    }
  }

  function addSignStripe(face, u0, u1, v0, v1, planeCoord, colorHex, emissive = 0, text = "") {
    const sign4m = resolveBld(byCls, "Build_StandaloneWidgetSign_SmallVeryWide_C");
    if (!sign4m) return;
    const du = u1 - u0;
    const dv = v1 - v0;
    if (du < 80 || dv < 20) return;

    const q =
      face === "+X" ? yawDegToQuat(-90) :
      face === "-X" ? yawDegToQuat(90) :
      face === "+Y" ? yawDegToQuat(0) :
      yawDegToQuat(180);

    const su = 400;
    const sv = 50;
    const nu = du <= su + 1 ? 1 : Math.max(2, Math.ceil((du - su) / (su * 0.6)) + 1);
    const nv = dv <= sv + 1 ? 1 : Math.max(2, Math.ceil((dv - sv) / (sv * 0.6)) + 1);
    const us = nu === 1 ? [(u0 + u1) * 0.5] : Array.from({ length: nu }, (_, i) => u0 + su * 0.5 + (i * (du - su)) / (nu - 1));
    const vs = nv === 1 ? [(v0 + v1) * 0.5] : Array.from({ length: nv }, (_, j) => v0 + sv * 0.5 + (j * (dv - sv)) / (nv - 1));
    const midUi = Math.floor(us.length / 2);
    const midVj = Math.floor(vs.length / 2);
    const clampedEm = clampFloat(emissive, 0, 3, 0);

    vs.forEach((v, vj) => {
      us.forEach((u, ui) => {
        const pos =
          face === "+X" || face === "-X"
            ? [planeCoord, u, v]
            : [u, planeCoord, v];
        const tileText = text && ui === midUi && vj === midVj ? text : "";
        addPiece(sign4m, pos, q, trimPaint, {
          sign: {
            layoutPath: SIGN_LAYOUT_4M,
            texts: [{ elementName: "Name", text: tileText }],
            fgColor: tileText ? "#FFFFFF" : colorHex,
            bgColor: colorHex,
            auxColor: colorHex,
            emissive: clampedEm,
            glossiness: clampedEm > 0 ? 0.35 : 0.1,
          },
        });
      });
    });
  }

  return {
    byCls,
    pal,
    actors,
    warnings,
    usedClasses,
    bodyPaint,
    trimPaint,
    accentPaint,
    deckPaint,
    glowPaint,
    resolveColorHex,
    resolvePaint,
    addPiece,
    addBeamSegment,
    addSignStripe,
  };
}

function collectUsedColors(actors) {
  const seen = new Set();
  for (const act of actors) {
    const c1 = act?.customization?.primaryColor;
    if (c1 && /^#[0-9A-F]{6}$/i.test(c1)) seen.add(c1.toUpperCase());
    const bg = act?.sign?.bgColor;
    if (bg && /^#[0-9A-F]{6}$/i.test(bg)) seen.add(bg.toUpperCase());
    if (seen.size >= 12) break;
  }
  return [...seen];
}

function emitWingVolume(ctx, wing, offset = [0, 0, 0]) {
  const { byCls, pal, addPiece, addBeamSegment, addSignStripe } = ctx;
  const bodyPaint = wing.wallColor
    ? ctx.resolvePaint(wing.wallColor, ctx.bodyPaint)
    : ctx.resolvePaint(wing.paintRole, ctx.bodyPaint);
  const deckPaint = wing.deckColor ? ctx.resolvePaint(wing.deckColor, ctx.deckPaint) : ctx.deckPaint;
  const trimPaint = wing.trimColor ? ctx.resolvePaint(wing.trimColor, ctx.trimPaint) : ctx.trimPaint;
  const accentPaint = wing.accentColor ? ctx.resolvePaint(wing.accentColor, ctx.accentPaint) : ctx.accentPaint;
  const roofColorOverride = wing.roofColor ? ctx.resolvePaint(wing.roofColor, null) : null;
  const [ox, oy, oz] = offset;

  const baysX = wing.baysX;
  const baysY = wing.baysY;
  const floors = wing.floors;
  const frontPatioHalf = Boolean(wing.frontPatioHalf);
  const openSet = new Set(wing.openSides || []);

  const halfD = baysY * 400;
  const halfW = baysX * 400;
  const deckTopZ = oz + 100;
  const wallH = 400;
  const topWallZ = deckTopZ + floors * wallH;

  // 1. Floor Deck + Optional Front Half-Patio
  const deckMap = {
    coated: ["Build_Foundation_ConcretePolished_8x1_C", "Build_Foundation_Concrete_8x1_C"],
    concrete: ["Build_Foundation_Concrete_8x1_C", "Build_Foundation_8x1_01_C"],
    asphalt: ["Build_Foundation_Asphalt_8x1_C", "Build_Foundation_Concrete_8x1_C"],
    frame: ["Build_Flat_Frame_01_C", "Build_Foundation_Frame_01_C"],
    glass: ["Build_FoundationGlass_01_C", "Build_Foundation_ConcretePolished_8x1_C"],
  };
  const deckStyle = wing.deck || "concrete";
  const deckBld = deckStyle === "none" ? null : resolveBld(byCls, ...(deckMap[deckStyle] || deckMap.concrete));
  const halfDeckMap = {
    coated: ["Build_QuarterPipeMiddle_PolishedConcrete_8x1_C", "Build_QuarterPipeMiddle_Concrete_8x1_C"],
    concrete: ["Build_QuarterPipeMiddle_Concrete_8x1_C"],
    asphalt: ["Build_QuarterPipeMiddle_Asphalt_8x1_C", "Build_QuarterPipeMiddle_Concrete_8x1_C"],
    frame: ["Build_QuarterPipeMiddle_Grip_8x1_C", "Build_QuarterPipeMiddle_Concrete_8x1_C"],
    glass: ["Build_QuarterPipeMiddle_PolishedConcrete_8x1_C"],
  };
  const halfDeckBld = deckStyle === "none" ? null : resolveBld(byCls, ...(halfDeckMap[deckStyle] || halfDeckMap.concrete));

  const deckZ = oz + (deckStyle === "frame" ? 80 : 50);
  if (deckBld) {
    for (let ix = 0; ix < baysY; ix++) {
      const cx = ox - halfD + 400 + ix * 800;
      for (let iy = 0; iy < baysX; iy++) {
        const cy = oy - halfW + 400 + iy * 800;
        addPiece(deckBld, [cx, cy, deckZ], yawDegToQuat(0), deckPaint);
      }
    }
  }
  if (frontPatioHalf && halfDeckBld) {
    const patioX = ox + halfD + 200;
    for (let iy = 0; iy < baysX; iy++) {
      const cy = oy - halfW + 400 + iy * 800;
      addPiece(halfDeckBld, [patioX, cy, oz + 50], yawDegToQuat(0), deckPaint);
    }
  }

  // 2. Walls, Windows, Doors, Gates, Glass Curtains & Open Frames
  const st = wing.wall || "concrete";
  function getWallBld(token) {
    const solid =
      st === "glass_curtain"
        ? resolveBld(byCls, "Build_Wall_Window_Thin_8x4_01_C", "Build_Wall_Concrete_8x4_Window_02_C")
        : st === "frame_open"
          ? resolveBld(byCls, "Build_Wall_Frame_01_C", "Build_SteelWall_8x4_C")
          : st === "steel"
            ? resolveBld(byCls, "Build_SteelWall_8x4_C", "Build_Wall_Concrete_8x4_C")
            : st === "pioneer"
              ? resolveBld(byCls, "Build_Wall_8x4_01_C", "Build_Wall_Concrete_8x4_C")
              : resolveBld(byCls, "Build_Wall_Concrete_8x4_C", "Build_Wall_8x4_01_C");

    const winStyle =
      token === "full_window" ? "full_frame" :
      token === "hex_window" ? "hex_frame" :
      token === "panel_window" ? "panel" :
      (wing.window || "full_frame");

    const winLookup = {
      full_frame: ["Build_Wall_Window_Thin_8x4_01_C", "Build_Wall_Concrete_8x4_Window_02_C"],
      hex_frame: ["Build_Wall_Window_Thin_8x4_02_C", "Build_Wall_Concrete_8x4_Window_02_C"],
      frame: st === "steel"
        ? ["Build_SteelWall_8x4_Window_03_C", "Build_Wall_Concrete_8x4_Window_02_C"]
        : ["Build_Wall_Concrete_8x4_Window_02_C", "Build_Wall_Window_8x4_02_C"],
      panel: st === "steel"
        ? ["Build_SteelWall_8x4_Window_04_C", "Build_Wall_Concrete_8x4_Window_03_C"]
        : ["Build_Wall_Concrete_8x4_Window_03_C", "Build_Wall_Window_8x4_03_C"],
      reinforced: st === "steel"
        ? ["Build_SteelWall_8x4_Window_02_C", "Build_Wall_Concrete_8x4_Window_04_C"]
        : ["Build_Wall_Concrete_8x4_Window_04_C", "Build_Wall_Window_8x4_04_C"],
      single: st === "steel"
        ? ["Build_SteelWall_8x4_Window_01_C", "Build_Wall_Concrete_8x4_Window_01_C"]
        : ["Build_Wall_Concrete_8x4_Window_01_C", "Build_Wall_Window_8x4_01_C"],
    };
    const winBld = st === "frame_open" ? solid : resolveBld(byCls, ...(winLookup[winStyle] || winLookup.full_frame));

    const doorLookup = {
      center_concrete: ["Build_Wall_Concrete_CDoor_8x4_C", "Build_Wall_Door_8x4_01_C"],
      side_concrete: ["Build_Wall_Concrete_SDoor_8x4_C", "Build_Wall_Door_8x4_03_C"],
      center_steel: ["Build_Wall_Door_8x4_01_Steel_C", "Build_SteelWall_8x4_DoorC_01_C", "Build_Wall_Concrete_CDoor_8x4_C"],
      side_steel: ["Build_Wall_Door_8x4_03_Steel_C", "Build_SteelWall_8x4_DoorS_01_C", "Build_Wall_Concrete_SDoor_8x4_C"],
      automated_gate: ["Build_Gate_Automated_8x4_C", "Build_Wall_Concrete_CDoor_8x4_C"],
      pioneer_center: ["Build_Wall_Door_8x4_01_C", "Build_Wall_Concrete_CDoor_8x4_C"],
    };

    if (token === "door") return resolveBld(byCls, ...(doorLookup[wing.door] || doorLookup.center_concrete));
    if (token === "gate") return resolveBld(byCls, "Build_Gate_Automated_8x4_C", ...(doorLookup[wing.door] || doorLookup.center_steel));
    if (token === "window" || token === "full_window" || token === "hex_window" || token === "panel_window") return winBld || solid;
    if (token === "conveyor_1") return resolveBld(byCls, st === "steel" ? "Build_Wall_Conveyor_8x4_03_Steel_C" : "Build_Wall_Concrete_8x4_ConveyorHole_01_C", "Build_Wall_Concrete_8x4_ConveyorHole_01_C");
    if (token === "conveyor_2") return resolveBld(byCls, st === "steel" ? "Build_Wall_Conveyor_8x4_02_Steel_C" : "Build_Wall_Concrete_8x4_ConveyorHole_02_C", "Build_Wall_Concrete_8x4_ConveyorHole_02_C");
    if (token === "conveyor_3") return resolveBld(byCls, st === "steel" ? "Build_Wall_Conveyor_8x4_01_Steel_C" : "Build_Wall_Concrete_8x4_ConveyorHole_03_C", "Build_Wall_Concrete_8x4_ConveyorHole_03_C");
    if (token === "tilted") return resolveBld(byCls, st === "steel" ? "Build_WallSet_Steel_Angular_8x4_C" : "Build_Wall_Concrete_Angular_8x4_C", "Build_Wall_Concrete_Angular_8x4_C");
    return solid;
  }

  let primaryDoorPos = [ox + halfD, oy, deckTopZ];
  let foundDoor = false;
  const frontWinCenters = [];

  for (let fl = 0; fl < floors; fl++) {
    const z = deckTopZ + fl * wallH;
    for (let i = 0; i < baysX; i++) {
      const cy = oy - halfW + 400 + i * 800;
      if (!openSet.has("front")) {
        const fTok = fl === 0 ? wing.facades.front[i] : (wing.facades.front[i] === "door" || wing.facades.front[i] === "gate" ? "window" : wing.facades.front[i]);
        addPiece(getWallBld(fTok), [ox + halfD, cy, z], yawDegToQuat(0), bodyPaint);
        if (fl === 0 && (fTok === "door" || fTok === "gate") && !foundDoor) {
          primaryDoorPos = [ox + halfD, cy, z];
          foundDoor = true;
        }
        if (fTok.includes("window")) frontWinCenters.push([ox + halfD, cy, z]);
      }
      if (!openSet.has("back")) {
        const bTok = fl === 0 ? wing.facades.back[i] : (wing.facades.back[i] === "door" || wing.facades.back[i] === "gate" ? "solid" : wing.facades.back[i]);
        addPiece(getWallBld(bTok), [ox - halfD, cy, z], yawDegToQuat(180), bodyPaint);
      }
    }
    for (let j = 0; j < baysY; j++) {
      const cx = ox - halfD + 400 + j * 800;
      if (!openSet.has("right")) {
        const rTok = fl === 0 ? wing.facades.right[j] : (wing.facades.right[j] === "door" || wing.facades.right[j] === "gate" ? "window" : wing.facades.right[j]);
        addPiece(getWallBld(rTok), [cx, oy + halfW, z], yawDegToQuat(90), bodyPaint);
      }
      if (!openSet.has("left")) {
        const lTok = fl === 0 ? wing.facades.left[j] : (wing.facades.left[j] === "door" || wing.facades.left[j] === "gate" ? "window" : wing.facades.left[j]);
        addPiece(getWallBld(lTok), [cx, oy - halfW, z], yawDegToQuat(-90), bodyPaint);
      }
    }
  }

  function emitPerimeterRailings(railStyle, railZ, skipDoorY = null) {
    if (!railStyle || railStyle === "none") return;
    const railMap = {
      modern: "Build_Railing_01_C",
      industrial: "Build_Fence_01_C",
      low_barrier: "Build_Barrier_Low_01_C",
      road_barrier: "Build_Concrete_Barrier_01_C",
    };
    const rBld = resolveBld(byCls, railMap[railStyle], "Build_Railing_01_C");
    if (!rBld) return;
    const segStep = railStyle === "industrial" ? 800 : 400;
    if (!openSet.has("front")) {
      for (let y = oy - halfW + segStep * 0.5; y <= oy + halfW - segStep * 0.4; y += segStep) {
        if (skipDoorY !== null && Math.abs(y - skipDoorY) < 220) continue;
        addPiece(rBld, [ox + halfD - 20, y, railZ], yawDegToQuat(0), trimPaint);
      }
    }
    if (!openSet.has("back")) {
      for (let y = oy - halfW + segStep * 0.5; y <= oy + halfW - segStep * 0.4; y += segStep) {
        addPiece(rBld, [ox - halfD + 20, y, railZ], yawDegToQuat(180), trimPaint);
      }
    }
    if (!openSet.has("right")) {
      for (let x = ox - halfD + segStep * 0.5; x <= ox + halfD - segStep * 0.4; x += segStep) {
        addPiece(rBld, [x, oy + halfW - 20, railZ], yawDegToQuat(90), trimPaint);
      }
    }
    if (!openSet.has("left")) {
      for (let x = ox - halfD + segStep * 0.5; x <= ox + halfD - segStep * 0.4; x += segStep) {
        addPiece(rBld, [x, oy - halfW + 20, railZ], yawDegToQuat(-90), trimPaint);
      }
    }
  }

  if (floors === 0 && (wing.roof === "none" || !wing.roof)) {
    emitPerimeterRailings(wing.railings, deckTopZ);
  }

  // 3. Roof / Crown System
  let roofPeakZ = topWallZ;
  const roof = wing.roof || "none";
  const roofDeckPaint = roofColorOverride || (roof.includes("concrete") || roof === "stepped_overhang" || roof === "quarter_pipe_crown" || roof === "open_terrace" ? bodyPaint : deckPaint);

  if (roof === "open_terrace") {
    const capBld = resolveBld(byCls, "Build_Foundation_ConcretePolished_8x1_C", "Build_Foundation_Concrete_8x1_C");
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(capBld, [ox - halfD + 400 + ix * 800, oy - halfW + 400 + iy * 800, topWallZ + 50], yawDegToQuat(0), roofDeckPaint);
      }
    }
    if (wing.railings && wing.railings !== "none") {
      emitPerimeterRailings(wing.railings, topWallZ + 100);
    }
    roofPeakZ = topWallZ + 150;
  } else if (roof === "flat_metal" || roof === "flat_tar" || roof === "flat_glass" || roof === "flat_concrete") {
    const rb = roof === "flat_tar"
      ? resolveBld(byCls, "Build_Roof_Tar_01_C", "Build_Roof_A_01_C")
      : roof === "flat_glass"
        ? resolveBld(byCls, "Build_Roof_Window_01_C", "Build_Roof_A_01_C")
        : roof === "flat_concrete"
          ? (deckBld || resolveBld(byCls, "Build_Foundation_Concrete_8x1_C"))
          : resolveBld(byCls, "Build_Roof_A_01_C");
    const rz = roof === "flat_concrete" ? topWallZ + 50 : topWallZ + 20;
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(rb, [ox - halfD + 400 + ix * 800, oy - halfW + 400 + iy * 800, rz], yawDegToQuat(0), roofDeckPaint);
      }
    }
    roofPeakZ = topWallZ + (roof === "flat_concrete" ? 100 : 40);
  } else if (roof.startsWith("sloped_")) {
    const is1m = roof.includes("1m");
    const is4m = roof.includes("4m");
    const rise = is1m ? 100 : is4m ? 400 : 200;
    const rb = roof.includes("tar")
      ? resolveBld(byCls, "Build_Roof_Tar_03_C", "Build_Roof_A_03_C")
      : roof.includes("glass")
        ? resolveBld(byCls, "Build_Roof_Window_03_C", "Build_Roof_A_03_C")
        : resolveBld(byCls, is1m ? "Build_Roof_A_02_C" : is4m ? "Build_Roof_A_04_C" : "Build_Roof_A_03_C");
    for (let ix = 0; ix < baysY; ix++) {
      const stepZ = topWallZ + rise * 0.5 + (baysY - 1 - ix) * rise;
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(rb, [ox - halfD + 400 + ix * 800, oy - halfW + 400 + iy * 800, stepZ], yawDegToQuat(0), roofDeckPaint);
      }
    }
    roofPeakZ = topWallZ + baysY * rise;
  } else if (roof === "gable_2m_metal") {
    const rb = resolveBld(byCls, "Build_Roof_A_03_C");
    const tri = resolveBld(byCls, st === "steel" ? "Build_SteelWall_Tris_8x2_C" : "Build_Wall_Concrete_Tris_8x2_C", "Build_Wall_Concrete_Tris_8x2_C");
    const halfSpan = baysY * 0.5;
    for (let ix = 0; ix < baysY; ix++) {
      const lx = -halfD + 400 + ix * 800;
      const isFrontHalf = lx >= 0;
      const distFromEdge = isFrontHalf ? halfD - lx : lx + halfD;
      const bayIdx = Math.max(0, Math.floor((distFromEdge - 400) / 800));
      const rz = topWallZ + 100 + bayIdx * 200;
      for (let iy = 0; iy < baysX; iy++) {
        const cy = oy - halfW + 400 + iy * 800;
        addPiece(rb, [ox + lx, cy, rz], yawDegToQuat(isFrontHalf ? 0 : 180), roofDeckPaint);
      }
    }
    if (tri && baysY >= 2) {
      if (!openSet.has("right")) {
        addPiece(tri, [ox + 400, oy + halfW, topWallZ], yawDegToQuat(90), bodyPaint);
        addPiece(tri, [ox - 400, oy + halfW, topWallZ], yawDegToQuat(-90), bodyPaint);
      }
      if (!openSet.has("left")) {
        addPiece(tri, [ox + 400, oy - halfW, topWallZ], yawDegToQuat(90), bodyPaint);
        addPiece(tri, [ox - 400, oy - halfW, topWallZ], yawDegToQuat(-90), bodyPaint);
      }
    }
    roofPeakZ = topWallZ + Math.max(1, Math.ceil(halfSpan)) * 200;
  } else if (roof === "quarter_pipe_crown") {
    const wall1m = resolveBld(byCls, st === "steel" ? "Build_SteelWall_8x1_C" : "Build_Wall_Concrete_8x1_C", "Build_Wall_Concrete_8x1_C");
    const qp = resolveBld(byCls, "Build_QuarterPipe_Concrete_8x4_C", "Build_QuarterPipe_ConcretePolished_8x4_C");
    const roofDeck = deckBld || resolveBld(byCls, "Build_Foundation_ConcretePolished_8x1_C");
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(roofDeck, [ox - halfD + 400 + ix * 800, oy - halfW + 400 + iy * 800, topWallZ + 50], yawDegToQuat(0), roofDeckPaint);
      }
    }
    for (let iy = 0; iy < baysX; iy++) {
      const cy = oy - halfW + 400 + iy * 800;
      if (!openSet.has("front")) addPiece(wall1m, [ox + halfD, cy, topWallZ], yawDegToQuat(0), roofDeckPaint);
      if (!openSet.has("back")) addPiece(wall1m, [ox - halfD, cy, topWallZ], yawDegToQuat(180), roofDeckPaint);
    }
    for (let ix = 0; ix < baysY; ix++) {
      const cx = ox - halfD + 400 + ix * 800;
      if (!openSet.has("right")) addPiece(wall1m, [cx, oy + halfW, topWallZ], yawDegToQuat(90), roofDeckPaint);
      if (!openSet.has("left")) addPiece(wall1m, [cx, oy - halfW, topWallZ], yawDegToQuat(-90), roofDeckPaint);
    }
    if (qp) {
      for (let iy = 0; iy < baysX; iy++) {
        const cy = oy - halfW + 400 + iy * 800;
        if (!openSet.has("front")) addPiece(qp, [ox + halfD - 400, cy, topWallZ + 200], yawDegToQuat(-90), roofDeckPaint);
        if (!openSet.has("back")) addPiece(qp, [ox - halfD + 400, cy, topWallZ + 200], yawDegToQuat(90), roofDeckPaint);
      }
    }
    roofPeakZ = topWallZ + 400;
  } else if (roof === "stepped_overhang") {
    const wall1m = resolveBld(byCls, st === "steel" ? "Build_SteelWall_8x1_C" : "Build_Wall_Concrete_8x1_C", "Build_Wall_Concrete_8x1_C");
    const inv1m = resolveBld(byCls, "Build_InvertedRamp_Concrete_8x1_C", "Build_Roof_A_01_C");
    const capBld = resolveBld(byCls, "Build_Foundation_ConcretePolished_8x1_C", "Build_Foundation_Concrete_8x1_C");
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(capBld, [ox - halfD + 400 + ix * 800, oy - halfW + 400 + iy * 800, topWallZ + 50], yawDegToQuat(0), roofDeckPaint);
      }
    }
    for (let iy = 0; iy < baysX; iy++) {
      const cy = oy - halfW + 400 + iy * 800;
      if (!openSet.has("front")) {
        addPiece(wall1m, [ox + halfD, cy, topWallZ], yawDegToQuat(0), trimPaint);
        addPiece(inv1m, [ox + halfD + 400, cy, topWallZ + 50], yawDegToQuat(0), roofDeckPaint);
      }
      if (!openSet.has("back")) {
        addPiece(wall1m, [ox - halfD, cy, topWallZ], yawDegToQuat(180), trimPaint);
        addPiece(inv1m, [ox - halfD - 400, cy, topWallZ + 50], yawDegToQuat(180), roofDeckPaint);
      }
    }
    for (let ix = 0; ix < baysY; ix++) {
      const cx = ox - halfD + 400 + ix * 800;
      if (!openSet.has("right")) addPiece(wall1m, [cx, oy + halfW, topWallZ], yawDegToQuat(90), trimPaint);
      if (!openSet.has("left")) addPiece(wall1m, [cx, oy - halfW, topWallZ], yawDegToQuat(-90), trimPaint);
    }
    roofPeakZ = topWallZ + 120;
  }

  // 4. Corner Columns & Trim Beams (only when explicitly requested)
  const corners = [
    [ox + halfD, oy + halfW],
    [ox + halfD, oy - halfW],
    [ox - halfD, oy + halfW],
    [ox - halfD, oy - halfW],
  ];
  const cornerStyle = wing.corner || "none";
  if (cornerStyle !== "none" && floors > 0) {
    const colPaint = cornerStyle === "painted_beam_chamfer" ? accentPaint : trimPaint;
    if (cornerStyle === "painted_beam_chamfer" || cornerStyle === "h_beam_columns") {
      const colBeam = resolveBld(byCls, cornerStyle === "h_beam_columns" ? "Build_Beam_H_C" : "Build_Beam_Painted_C", "Build_Beam_Painted_C");
      const roll = cornerStyle === "painted_beam_chamfer" ? 45 : 0;
      for (const [cx, cy] of corners) {
        addBeamSegment(colBeam, [cx, cy, deckTopZ], [cx, cy, topWallZ + 40], colPaint, roll);
      }
    } else if (cornerStyle === "tilted_corner") {
      const tc = resolveBld(byCls, "Build_Wall_Concrete_8x4_Corner_01_C");
      const cyaws = [-45, -135, 45, 135];
      corners.forEach(([cx, cy], idx) => {
        for (let fl = 0; fl < floors; fl++) {
          addPiece(tc, [cx, cy, deckTopZ + fl * wallH], yawDegToQuat(cyaws[idx]), trimPaint);
        }
      });
    } else {
      const pilMap = {
        small_metal_pillar: "Build_Pillar_Small_Metal_C",
        small_concrete_pillar: "Build_Pillar_Small_Concrete_C",
        small_frame_pillar: "Build_Pillar_Small_Frame_C",
        big_concrete_pillar: "Build_PillarMiddle_Concrete_C",
        big_metal_pillar: "Build_PillarMiddle_C",
      };
      const pil = resolveBld(byCls, pilMap[cornerStyle], "Build_Pillar_Small_Metal_C");
      const pilBase = cornerStyle.startsWith("small_")
        ? resolveBld(byCls, "Build_PillarBase_Small_C")
        : resolveBld(byCls, "Build_PillarBase_C");
      for (const [cx, cy] of corners) {
        if (pilBase) addPiece(pilBase, [cx, cy, oz + 50], yawDegToQuat(0), trimPaint);
        for (let fl = 0; fl < floors; fl++) {
          addPiece(pil, [cx, cy, deckTopZ + fl * wallH + 200], yawDegToQuat(0), colPaint);
        }
      }
    }
  }

  if (wing.trimBeam && wing.trimBeam !== "none" && floors > 0) {
    const beamMap = {
      painted: "Build_Beam_Painted_C",
      metal: "Build_Beam_C",
      h_beam: "Build_Beam_H_C",
      concrete: "Build_Beam_Concrete_C",
      shelf: "Build_Beam_Shelf_C",
    };
    const tb = resolveBld(byCls, beamMap[wing.trimBeam], "Build_Beam_Painted_C");
    const conn = resolveBld(byCls, "Build_Beam_Connector_C");
    const zBeam = topWallZ - 20;
    const bx0 = ox - halfD, bx1 = ox + halfD, by0 = oy - halfW, by1 = oy + halfW;
    if (!openSet.has("front")) addBeamSegment(tb, [bx1 + 25, by0, zBeam], [bx1 + 25, by1, zBeam], trimPaint);
    if (!openSet.has("back")) addBeamSegment(tb, [bx0 - 25, by0, zBeam], [bx0 - 25, by1, zBeam], trimPaint);
    if (!openSet.has("right")) addBeamSegment(tb, [bx0, by1 + 25, zBeam], [bx1, by1 + 25, zBeam], trimPaint);
    if (!openSet.has("left")) addBeamSegment(tb, [bx0, by0 - 25, zBeam], [bx1, by0 - 25, zBeam], trimPaint);
    if (conn) {
      for (const [cx, cy] of corners) {
        addPiece(conn, [cx + Math.sign(cx - ox) * 25, cy + Math.sign(cy - oy) * 25, zBeam], yawDegToQuat(0), accentPaint);
      }
    }
  }

  // 5. Coplanar Cladding Stripes & Base Glow Strips (only when explicitly requested)
  const clad = wing.cladding || "none";
  const accentHex = accentPaint?.primaryColor || pal.accent;
  const primaryHex = bodyPaint?.primaryColor || pal.primary;
  if ((clad === "accent_bands" || clad === "upper_frieze") && floors > 0) {
    const bandZ0 = topWallZ - 75;
    const bandZ1 = topWallZ - 25;
    if (!openSet.has("front")) addSignStripe("+X", oy - halfW + 40, oy + halfW - 40, bandZ0, bandZ1, ox + halfD + 30, accentHex, 0);
    if (!openSet.has("right")) addSignStripe("+Y", ox - halfD + 40, ox + halfD - 40, bandZ0, bandZ1, oy + halfW + 30, accentHex, 0);
    if (!openSet.has("left")) addSignStripe("-Y", ox - halfD + 40, ox + halfD - 40, bandZ0, bandZ1, oy - halfW - 30, accentHex, 0);
  }
  if (clad === "smooth_panels" && floors > 0) {
    if (!openSet.has("front")) addSignStripe("+X", oy - halfW + 30, oy + halfW - 30, deckTopZ + 20, deckTopZ + 70, ox + halfD + 30, primaryHex, 0);
    if (!openSet.has("back")) addSignStripe("-X", oy - halfW + 30, oy + halfW - 30, deckTopZ + 20, topWallZ - 20, ox - halfD - 30, primaryHex, 0);
  }
  if (wing.baseGlowStrip) {
    const em = Math.max(1.0, pal.glowEmissive);
    if (!openSet.has("front")) addSignStripe("+X", oy - halfW + 20, oy + halfW - 20, deckTopZ - 35, deckTopZ + 15, ox + halfD + 32, pal.glow, em);
    if (!openSet.has("right")) addSignStripe("+Y", ox - halfD + 20, ox + halfD - 20, deckTopZ - 35, deckTopZ + 15, oy + halfW + 32, pal.glow, em);
    if (!openSet.has("left")) addSignStripe("-Y", ox - halfD + 20, ox + halfD - 20, deckTopZ - 35, deckTopZ + 15, oy - halfW - 32, pal.glow, em);
    if (!openSet.has("back")) addSignStripe("-X", oy - halfW + 20, oy + halfW - 20, deckTopZ - 35, deckTopZ + 15, ox - halfD - 32, pal.glow, em);
  }

  return { primaryDoorPos, foundDoor, frontWinCenters, roofPeakZ, topWallZ, deckTopZ, halfD, halfW, ox, oy, oz };
}

function computeDimsFromActors(actors, minFloorZ = 4) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxZ = 0;
  for (const a of actors) {
    const p = a.pos || [0, 0, 0];
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    maxZ = Math.max(maxZ, p[2]);
  }
  const spanX = Number.isFinite(minX) ? Math.ceil((maxX - minX + 800) / 800) : 4;
  const spanY = Number.isFinite(minY) ? Math.ceil((maxY - minY + 800) / 800) : 4;
  const reqXY = Math.max(spanX, spanY, 4);
  const reqZ = Math.max(minFloorZ, Math.ceil((maxZ + 400) / 800));
  if (reqXY <= 4 && reqZ <= 4) return [4, 4, 4];
  if (reqXY <= 5 && reqZ <= 5) return [5, 5, 5];
  if (reqXY <= 6 && reqZ <= 6) return [6, 6, 6];
  return [Math.min(16, Math.max(6, reqXY)), Math.min(16, Math.max(6, reqXY)), Math.min(16, Math.max(6, reqZ))];
}

function pickSignLayoutForClass(className) {
  const nm = String(className || "");
  if (/Square/i.test(nm)) return SIGN_LAYOUT_SQUARE;
  if (/VeryWide|Huge/i.test(nm)) return SIGN_LAYOUT_4M;
  return SIGN_LAYOUT_2M;
}

export function compileFreeformPlanToActors(rawPlan, catalog) {
  const plan = normalizeFreeformPlan(rawPlan);
  const byCls = buildClassLookup(catalog);
  if (!byCls.size) {
    return {
      actors: [],
      dims: [4, 4, 4],
      spec: plan,
      summary: {
        actorCount: 0,
        uniqueTypes: 0,
        usedClassList: [],
        usedColors: [],
        wingCount: 0,
        beamCount: 0,
        signBandCount: 0,
        partCount: 0,
        mode: "freeform",
      },
      warnings: ["Catalog not loaded"],
    };
  }

  const ctx = createCompilerContext(byCls, plan.palette);
  const { pal, actors, warnings, usedClasses, resolveColorHex, resolvePaint, addPiece, addBeamSegment, addSignStripe } = ctx;

  for (const wing of plan.wings) {
    const offset = wing.origin || [wing.gx * 800, wing.gy * 800, wing.baseZ];
    emitWingVolume(ctx, wing, offset);
  }

  const beamStyleMap = {
    painted: "Build_Beam_Painted_C",
    metal: "Build_Beam_C",
    h_beam: "Build_Beam_H_C",
    concrete: "Build_Beam_Concrete_C",
    shelf: "Build_Beam_Shelf_C",
    cross: "Build_Beam_Cross_C",
    cable: "Build_Beam_Cable_C",
    cable_cluster: "Build_Beam_Cable_Cluster_C",
  };
  let beamCount = 0;
  for (const bm of plan.beams) {
    const bld = bm.className
      ? resolveBld(byCls, bm.className, beamStyleMap[bm.style], "Build_Beam_Painted_C")
      : resolveBld(byCls, beamStyleMap[bm.style], "Build_Beam_Painted_C");
    if (!bld) {
      if (bm.className) warnings.push(`Skipped unknown beam class: ${bm.className}`);
      continue;
    }
    const paint = resolvePaint(bm.paint, ctx.trimPaint, bm.secondaryPaint);
    const repCount = bm.repeat?.count || 1;
    const repStep = bm.repeat?.step || [0, 0, 0];
    for (let i = 0; i < repCount; i++) {
      const p0 = [bm.from[0] + repStep[0] * i, bm.from[1] + repStep[1] * i, bm.from[2] + repStep[2] * i];
      const p1 = [bm.to[0] + repStep[0] * i, bm.to[1] + repStep[1] * i, bm.to[2] + repStep[2] * i];
      addBeamSegment(bld, p0, p1, paint, bm.roll);
      beamCount++;
    }
  }

  let signBandCount = 0;
  for (const sb of plan.signBands) {
    addSignStripe(sb.face, sb.u0, sb.u1, sb.v0, sb.v1, sb.plane, sb.color, sb.emissive, sb.text);
    signBandCount++;
  }

  const MAX_PARTS = 2500;
  let partCount = 0;
  for (const pt of plan.parts) {
    if (partCount >= MAX_PARTS) break;
    const bld = resolveCatalogClass(byCls, pt.className);
    if (!bld) {
      warnings.push(`Skipped unknown class: ${pt.className}`);
      continue;
    }
    const q = yawDegToQuat(pt.yaw);
    const paint = resolvePaint(pt.paint, ctx.bodyPaint, pt.secondaryPaint);
    const minZ = bld.bounds?.min?.[2];
    const zAnchorOffset = pt.zAnchor === "bottom" && Number.isFinite(minZ) ? -minZ : 0;

    const offsets = [];
    if (pt.grid) {
      const { countX, countY, countZ, stepX, stepY, stepZ } = pt.grid;
      for (let gz = 0; gz < countZ; gz++) {
        for (let gx = 0; gx < countX; gx++) {
          for (let gy = 0; gy < countY; gy++) {
            offsets.push([gx * stepX, gy * stepY, gz * stepZ]);
          }
        }
      }
    } else {
      const cnt = pt.repeat?.count || 1;
      const step = pt.repeat?.step || [0, 0, 0];
      for (let i = 0; i < cnt; i++) {
        offsets.push([step[0] * i, step[1] * i, step[2] * i]);
      }
    }

    for (const off of offsets) {
      if (partCount >= MAX_PARTS) break;
      const pos = [
        pt.pos[0] + off[0],
        pt.pos[1] + off[1],
        Math.max(0, pt.pos[2] + off[2] + zAnchorOffset),
      ];
      const extra = {};
      if (bld.kind === "beam" && !/Connector/i.test(bld.className || "")) {
        extra.beamLength = clampFloat(pt.beamLength, 100, 4000, 400);
      } else if (bld.kind === "sign" && (pt.sign || pt.label)) {
        const s = pt.sign || {};
        const bgHex = s.bgColor ? resolveColorHex(s.bgColor, paint?.primaryColor || pal.secondary) : (paint?.primaryColor || pal.secondary);
        const signText = String(s.text ?? pt.label ?? "").trim();
        const fgHex = s.fgColor ? resolveColorHex(s.fgColor, "#FFFFFF") : (signText ? "#FFFFFF" : bgHex);
        const auxHex = s.auxColor ? resolveColorHex(s.auxColor, bgHex) : bgHex;
        const em = s.emissive !== undefined ? clampFloat(s.emissive, 0, 3, 0) : (pt.label ? Math.max(1, pal.glowEmissive) : 0);
        extra.sign = {
          layoutPath: pickSignLayoutForClass(bld.className),
          texts: [{ elementName: "Name", text: signText }],
          fgColor: fgHex,
          bgColor: bgHex,
          auxColor: auxHex,
          emissive: em,
          glossiness: em > 0 ? 0.35 : 0.1,
        };
      } else if (bld.kind === "light") {
        extra.light = { colorSlot: 0, intensity: 1.6 };
      }
      addPiece(bld, pos, q, paint, extra);
      partCount++;
    }
  }

  // Center X/Y on 100cm grid and ensure Z >= 0
  if (actors.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity;
    for (const a of actors) {
      minX = Math.min(minX, a.pos[0]); maxX = Math.max(maxX, a.pos[0]);
      minY = Math.min(minY, a.pos[1]); maxY = Math.max(maxY, a.pos[1]);
      minZ = Math.min(minZ, a.pos[2]);
    }
    const shiftX = -Math.round(((minX + maxX) * 0.5) / 100) * 100;
    const shiftY = -Math.round(((minY + maxY) * 0.5) / 100) * 100;
    const shiftZ = minZ < 0 ? -minZ : 0;
    if (shiftX !== 0 || shiftY !== 0 || shiftZ !== 0) {
      for (const a of actors) {
        a.pos = roundPt([a.pos[0] + shiftX, a.pos[1] + shiftY, Math.max(0, a.pos[2] + shiftZ)]);
      }
    }
  }

  const dims = computeDimsFromActors(actors);
  const usedColors = collectUsedColors(actors);
  return {
    actors,
    dims,
    spec: plan,
    summary: {
      actorCount: actors.length,
      uniqueTypes: usedClasses.size,
      usedClassList: [...usedClasses].sort(),
      usedColors,
      wingCount: plan.wings.length,
      beamCount,
      signBandCount,
      partCount,
      mode: "freeform",
    },
    warnings,
  };
}

export function compileArchSpecToActors(rawSpec, catalog) {
  if (isFreeformBlueprintPlan(rawSpec)) {
    return compileFreeformPlanToActors(rawSpec, catalog);
  }

  const spec = normalizeArchSpec(rawSpec);
  const byCls = buildClassLookup(catalog);
  if (!byCls.size) {
    return { actors: [], dims: [4, 4, 4], summary: { actorCount: 0, uniqueTypes: 0, usedColors: [] }, warnings: ["Catalog not loaded"] };
  }

  const ctx = createCompilerContext(byCls, spec.palette);
  const { pal, actors, warnings, usedClasses, trimPaint, accentPaint, deckPaint, bodyPaint, addPiece } = ctx;
  const { baysX, baysY, floors, frontPatioHalf } = spec.footprint;

  const vol = emitWingVolume(ctx, {
    baysX,
    baysY,
    floors,
    deck: spec.styles.deck,
    wall: spec.styles.wall,
    roof: spec.styles.roof,
    corner: spec.styles.corner,
    window: spec.styles.window,
    door: spec.styles.door,
    trimBeam: spec.styles.trimBeam,
    cladding: spec.styles.cladding,
    railings: spec.details.railings,
    paintRole: "primary",
    openSides: [],
    frontPatioHalf,
    baseGlowStrip: spec.details.baseGlowStrip,
    facades: spec.facades,
  }, [0, 0, 0]);

  const { primaryDoorPos, frontWinCenters, roofPeakZ, topWallZ, deckTopZ, halfD, halfW } = vol;
  const dxDoor = primaryDoorPos[0];
  const dyDoor = primaryDoorPos[1];

  if (spec.details.entryCanopy) {
    const inv1m = resolveBld(byCls, "Build_InvertedRamp_Concrete_8x1_C");
    const doorSign = resolveBld(byCls, "Build_StandaloneWidgetSign_Small_C");
    if (inv1m) addPiece(inv1m, [dxDoor + 180, dyDoor, deckTopZ + 330], yawDegToQuat(0), trimPaint);
    if (doorSign) {
      addPiece(doorSign, [dxDoor + 36, dyDoor, deckTopZ + 310], yawDegToQuat(-90), trimPaint, {
        sign: {
          layoutPath: SIGN_LAYOUT_2M,
          texts: [{ elementName: "Name", text: spec.details.roofSignLabel || "" }],
          fgColor: "#FFFFFF",
          bgColor: pal.secondary,
          auxColor: pal.accent,
          emissive: Math.max(0, pal.glowEmissive),
          glossiness: 0.25,
        },
      });
    }
  }

  const frontEdgeX = frontPatioHalf ? halfD + 400 : halfD;
  if (spec.details.entryStairs !== "none") {
    if (spec.details.entryStairs === "catwalk_stairs") {
      const cw = resolveBld(byCls, "Build_CatwalkStairs_C");
      if (cw) addPiece(cw, [frontEdgeX + 200, dyDoor, 0], yawDegToQuat(180), trimPaint);
    } else {
      const rBld = resolveBld(byCls, spec.details.entryStairs === "ramp_2m" ? "Build_Ramp_Concrete_8x2_C" : "Build_Ramp_Concrete_8x1_C");
      if (rBld) addPiece(rBld, [frontEdgeX + 400, dyDoor, 50], yawDegToQuat(0), deckPaint);
    }
  }

  if (spec.details.railings !== "none") {
    const railMap = {
      modern: "Build_Railing_01_C",
      industrial: "Build_Fence_01_C",
      low_barrier: "Build_Barrier_Low_01_C",
      road_barrier: "Build_Concrete_Barrier_01_C",
    };
    const rBld = resolveBld(byCls, railMap[spec.details.railings], "Build_Railing_01_C");
    if (rBld) {
      const segStep = spec.details.railings === "industrial" ? 800 : 400;
      for (let y = -halfW + segStep * 0.5; y <= halfW - segStep * 0.4; y += segStep) {
        if (Math.abs(y - dyDoor) < 220) continue;
        addPiece(rBld, [frontEdgeX - 20, y, deckTopZ], yawDegToQuat(0), trimPaint);
      }
    }
  }

  if (spec.details.conduits) {
    const pipeSup = resolveBld(byCls, "Build_PipelineSupportWall_C");
    const wallOutlet = resolveBld(byCls, "Build_PowerPoleWall_C");
    const pipeBld = resolveBld(byCls, "Build_Pipeline_C", "Build_Pipeline_NoIndicator_C");
    const conduitY = Math.max(-halfW + 140, Math.min(halfW - 140, dyDoor - 320));
    const supLow = [halfD + 26, conduitY, deckTopZ + 90];
    const supHigh = [halfD + 26, conduitY, deckTopZ + 290];
    if (pipeSup) {
      addPiece(pipeSup, supLow, yawDegToQuat(0), trimPaint);
      addPiece(pipeSup, supHigh, yawDegToQuat(0), trimPaint);
    }
    if (pipeBld) {
      const p0 = [supLow[0] + 150, supLow[1], supLow[2]];
      const p1 = [supHigh[0] + 150, supHigh[1], supHigh[2]];
      addPiece(pipeBld, p0, [0, 0, 0, 1], accentPaint, {
        splinePoints: [
          { pos: [0, 0, 0], arriveTangent: [0, 0, 100], leaveTangent: [0, 0, 100] },
          { pos: [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], arriveTangent: [0, 0, 100], leaveTangent: [0, 0, 100] },
        ],
      });
    }
    if (wallOutlet) {
      addPiece(wallOutlet, [halfD + 28, Math.min(halfW - 80, dyDoor + 220), deckTopZ + 170], yawDegToQuat(0), accentPaint);
    }
  }

  if (spec.details.lighting !== "none") {
    const lm = spec.details.lighting;
    if (lm === "ceiling" || lm === "all") {
      const cl = resolveBld(byCls, "Build_CeilingLight_C");
      if (cl) addPiece(cl, [0, 0, topWallZ - 10], yawDegToQuat(0), trimPaint, { light: { colorSlot: 0, intensity: 1.5 } });
    }
    if (lm === "wall_flood" || lm === "all") {
      const wf = resolveBld(byCls, "Build_FloodlightWall_C");
      if (wf) addPiece(wf, [halfD + 25, 0, topWallZ - 40], yawDegToQuat(0), trimPaint, { light: { colorSlot: 0, intensity: 1.8 } });
    }
    if (lm === "street" || lm === "all") {
      const sl = resolveBld(byCls, "Build_StreetLight_C");
      if (sl) addPiece(sl, [frontEdgeX - 80, -halfW + 100, deckTopZ], yawDegToQuat(0), trimPaint, { light: { colorSlot: 0, intensity: 1.4 } });
    }
  }

  if (spec.details.roofGreebles) {
    const junc = resolveBld(byCls, "Build_PipelineJunction_Cross_C");
    const ladder = resolveBld(byCls, "Build_Ladder_C");
    const catwalk = resolveBld(byCls, "Build_CatwalkStraight_C");
    const pole = resolveBld(byCls, "Build_PowerPoleMk1_C");
    if (junc) addPiece(junc, [-halfD + 400, -halfW + 400, roofPeakZ + 100], yawDegToQuat(0), trimPaint);
    if (pole) addPiece(pole, [-halfD + 300, halfW - 300, roofPeakZ + 50], yawDegToQuat(0), trimPaint);
    if (catwalk) addPiece(catwalk, [0, 0, roofPeakZ + 20], yawDegToQuat(0), trimPaint);
    if (ladder) addPiece(ladder, [-halfD - 30, 0, deckTopZ], yawDegToQuat(90), trimPaint);
  }

  if (spec.details.interiorConsole && frontWinCenters.length > 0) {
    const monSign = resolveBld(byCls, "Build_StandaloneWidgetSign_Medium_C", "Build_StandaloneWidgetSign_Small_C");
    const desk = resolveBld(byCls, "Build_Wall_Concrete_8x1_C");
    const [wx, wy, wz] = frontWinCenters[0];
    if (desk) addPiece(desk, [wx - 160, wy, wz], yawDegToQuat(0), trimPaint);
    if (monSign) {
      addPiece(monSign, [wx - 190, wy, wz + 165], yawDegToQuat(-90), trimPaint, {
        sign: {
          layoutPath: SIGN_LAYOUT_2M,
          texts: [{ elementName: "Name", text: "STATUS // ONLINE" }],
          fgColor: "#FFFFFF",
          bgColor: pal.secondary,
          auxColor: pal.accent,
          emissive: 1.5,
          glossiness: 0.3,
        },
      });
    }
  }

  if (spec.details.roofSignLabel) {
    const bigSign = resolveBld(byCls, "Build_StandaloneWidgetSign_Large_C", "Build_StandaloneWidgetSign_SmallVeryWide_C");
    if (bigSign) {
      addPiece(bigSign, [halfD + 35, 0, topWallZ + 180], yawDegToQuat(-90), trimPaint, {
        sign: {
          layoutPath: SIGN_LAYOUT_2M,
          texts: [{ elementName: "Name", text: spec.details.roofSignLabel }],
          fgColor: pal.primary,
          bgColor: pal.secondary,
          auxColor: pal.accent,
          emissive: Math.max(0, pal.glowEmissive),
          glossiness: 0.25,
        },
      });
    }
  }

  for (const cp of spec.customPlacements) {
    if (!cp || typeof cp !== "object") continue;
    const bld = resolveCatalogClass(byCls, cp.className);
    if (!bld || !Array.isArray(cp.pos) || cp.pos.length < 3) {
      if (cp.className) warnings.push(`Skipped unknown custom class: ${cp.className}`);
      continue;
    }
    const q = yawDegToQuat(parseFloat(cp.yaw) || 0, 0, 0);
    const extra = bld.kind === "beam"
      ? { beamLength: Math.max(100, Math.min(4000, parseFloat(cp.beamLength) || 400)) }
      : {};
    addPiece(bld, cp.pos, q, resolvePaint(cp.paint, bodyPaint), extra);
  }

  const reqBaysX = Math.max(baysY + (frontPatioHalf ? 1 : 0) + (spec.details.entryStairs !== "none" ? 1 : 0), baysX);
  const reqFloorsZ = Math.max(4, Math.ceil((roofPeakZ + 400) / 800));
  let dims = [6, 6, 6];
  if (reqBaysX <= 4 && reqFloorsZ <= 4) dims = [4, 4, 4];
  else if (reqBaysX <= 5 && reqFloorsZ <= 5) dims = [5, 5, 5];
  else if (reqBaysX > 6 || reqFloorsZ > 6) dims = [Math.min(16, Math.max(6, reqBaysX)), Math.min(16, Math.max(6, reqBaysX)), Math.min(16, Math.max(6, reqFloorsZ))];

  return {
    actors,
    dims,
    spec,
    summary: {
      actorCount: actors.length,
      uniqueTypes: usedClasses.size,
      usedClassList: [...usedClasses].sort(),
      usedColors: collectUsedColors(actors),
      mode: "box",
    },
    warnings,
  };
}
