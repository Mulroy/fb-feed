// 0-Token Full-Catalog Parametric Architecture Compiler (public/bp_arch_compiler.js)
// Converts a compact high-level Architectural Scene Spec JSON into centered, 100% vanilla actors across the full buildable catalog.

import { yawDegToQuat, dirToBeamQuat } from "./bp_snapping.js?v=20261212_1109";
import { decodeAssetToken } from "./bp_sbp_codec.js?v=20261212_1109";

export const ARCH_SPEC_ENUMS = {
  deckStyle: ["coated", "concrete", "asphalt", "frame", "glass"],
  wallStyle: ["concrete", "steel", "pioneer"],
  roofStyle: [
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

export const DEFAULT_ARCH_SPEC = {
  name: "Concept Outpost Prototype",
  footprint: { baysX: 3, baysY: 2, floors: 1, frontPatioHalf: true },
  styles: {
    deck: "coated",
    wall: "concrete",
    roof: "stepped_overhang",
    corner: "painted_beam_chamfer",
    window: "full_frame",
    door: "side_steel",
    trimBeam: "painted",
    cladding: "accent_bands",
  },
  palette: {
    primary: "#E7ECEF",
    secondary: "#2B3440",
    accent: "#FA9549",
    deck: "#363E4A",
    glow: "#38F2FF",
    glowEmissive: 2.0,
  },
  facades: {
    front: ["window", "door", "window"],
    back: ["solid", "solid", "solid"],
    left: ["window", "solid"],
    right: ["window", "window"],
  },
  details: {
    baseGlowStrip: true,
    entryCanopy: true,
    entryStairs: "catwalk_stairs",
    railings: "modern",
    conduits: true,
    lighting: "all",
    roofGreebles: true,
    interiorConsole: true,
    roofSignLabel: "",
  },
  customPlacements: [],
};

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

export function normalizeArchSpec(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const fpSrc = src.footprint || {};
  const stSrc = src.styles || {};
  const palSrc = src.palette || {};
  const facSrc = src.facades || {};
  const detSrc = src.details || {};

  const baysX = clampInt(fpSrc.baysX, 1, 6, DEFAULT_ARCH_SPEC.footprint.baysX);
  const baysY = clampInt(fpSrc.baysY, 1, 6, DEFAULT_ARCH_SPEC.footprint.baysY);
  const floors = clampInt(fpSrc.floors, 1, 5, DEFAULT_ARCH_SPEC.footprint.floors);

  const defFront = baysX === 1
    ? ["door"]
    : baysX === 2
      ? ["window", "door"]
      : Array.from({ length: baysX }, (_, i) => (i === Math.floor(baysX / 2) ? "door" : "window"));

  const out = {
    name: String(src.name || DEFAULT_ARCH_SPEC.name).slice(0, 60).trim() || DEFAULT_ARCH_SPEC.name,
    footprint: {
      baysX,
      baysY,
      floors,
      frontPatioHalf: fpSrc.frontPatioHalf !== undefined ? Boolean(fpSrc.frontPatioHalf) : true,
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
      primary: normHex(palSrc.primary, DEFAULT_ARCH_SPEC.palette.primary),
      secondary: normHex(palSrc.secondary, DEFAULT_ARCH_SPEC.palette.secondary),
      accent: normHex(palSrc.accent, DEFAULT_ARCH_SPEC.palette.accent),
      deck: normHex(palSrc.deck, DEFAULT_ARCH_SPEC.palette.deck),
      glow: normHex(palSrc.glow, DEFAULT_ARCH_SPEC.palette.glow),
      glowEmissive: clampFloat(palSrc.glowEmissive, 0, 3, DEFAULT_ARCH_SPEC.palette.glowEmissive),
    },
    facades: {
      // Note: front/back span baysX (along Y in our building coords or vice-versa);
      // building width along Y = baysX foundations (so front/back face +-X and have baysX bays),
      // building depth along X = baysY foundations (so left/right face -+Y and have baysY bays).
      front: fitBayList(facSrc.front, baysX, defFront),
      back: fitBayList(facSrc.back, baysX, ["solid"]),
      left: fitBayList(facSrc.left, baysY, ["window", "solid"]),
      right: fitBayList(facSrc.right, baysY, ["window"]),
    },
    details: {
      baseGlowStrip: detSrc.baseGlowStrip !== undefined ? Boolean(detSrc.baseGlowStrip) : false,
      entryCanopy: detSrc.entryCanopy !== undefined ? Boolean(detSrc.entryCanopy) : true,
      entryStairs: pickEnum(detSrc.entryStairs, ARCH_SPEC_ENUMS.entryStairs, DEFAULT_ARCH_SPEC.details.entryStairs),
      railings: pickEnum(detSrc.railings, ARCH_SPEC_ENUMS.railings, DEFAULT_ARCH_SPEC.details.railings),
      conduits: detSrc.conduits !== undefined ? Boolean(detSrc.conduits) : true,
      lighting: pickEnum(detSrc.lighting, ARCH_SPEC_ENUMS.lighting, DEFAULT_ARCH_SPEC.details.lighting),
      roofGreebles: detSrc.roofGreebles !== undefined ? Boolean(detSrc.roofGreebles) : true,
      interiorConsole: detSrc.interiorConsole !== undefined ? Boolean(detSrc.interiorConsole) : false,
      roofSignLabel: String(detSrc.roofSignLabel || "").slice(0, 32).trim(),
    },
    customPlacements: Array.isArray(src.customPlacements) ? src.customPlacements.slice(0, 48) : [],
  };
  return out;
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

export function buildVisionPrompt({ currentSpec = null, isRefine = false } = {}) {
  const baseSchema = `{
  "name": "Short descriptive building name",
  "footprint": { "baysX": 1..5 (front width in 8m bays), "baysY": 1..4 (depth in 8m bays), "floors": 1..4, "frontPatioHalf": true|false },
  "styles": {
    "deck": "coated|concrete|asphalt|frame|glass",
    "wall": "concrete|steel|pioneer",
    "roof": "flat_metal|flat_tar|flat_glass|flat_concrete|sloped_1m_metal|sloped_2m_metal|sloped_4m_metal|sloped_2m_tar|sloped_2m_glass|gable_2m_metal|quarter_pipe_crown|stepped_overhang",
    "corner": "none|small_metal_pillar|small_concrete_pillar|small_frame_pillar|big_concrete_pillar|big_metal_pillar|painted_beam_chamfer|h_beam_columns|tilted_corner",
    "window": "full_frame|hex_frame|frame|panel|reinforced|single",
    "door": "center_concrete|side_concrete|center_steel|side_steel|automated_gate|pioneer_center",
    "trimBeam": "none|painted|metal|h_beam|concrete|shelf",
    "cladding": "none|accent_bands|smooth_panels|upper_frieze"
  },
  "palette": {
    "primary": "#RRGGBB main body color",
    "secondary": "#RRGGBB trim/structural frame color",
    "accent": "#RRGGBB highlight stripe/beam color",
    "deck": "#RRGGBB base pad/roof deck color",
    "glow": "#RRGGBB neon/strip/sign glow color",
    "glowEmissive": 0..3
  },
  "facades": {
    "front": ["array of length baysX using: solid, window, full_window, hex_window, panel_window, door, gate, conveyor_1, conveyor_2, conveyor_3, tilted"],
    "back": ["length baysX"],
    "left": ["length baysY"],
    "right": ["length baysY"]
  },
  "details": {
    "baseGlowStrip": true|false,
    "entryCanopy": true|false,
    "entryStairs": "none|catwalk_stairs|ramp_1m|ramp_2m",
    "railings": "none|modern|industrial|low_barrier|road_barrier",
    "conduits": true|false,
    "lighting": "none|ceiling|wall_flood|street|all",
    "roofGreebles": true|false,
    "interiorConsole": true|false,
    "roofSignLabel": "optional short sign text or empty string"
  }
}`;

  if (isRefine && currentSpec) {
    return [
      "Compare Image 1 (target concept reference) with Image 2 (current 3D CAD prototype).",
      "Adjust the Architectural Scene Spec JSON below so the 3D prototype matches the silhouette, roof shape, corner chamfers, windows/doors, cladding stripes, glow strips, conduits, stairs, railings, and exact hex colors much more closely.",
      "Current Spec:",
      JSON.stringify(currentSpec, null, 2),
      "",
      "Return ONLY valid JSON matching this schema (no markdown commentary):",
      baseSchema,
    ].join("\n");
  }

  return [
    "Analyze this building reference image and convert its architecture, materials, silhouette, openings, trim, and colors into a structured Architectural Scene Spec JSON for a modular factory CAD builder (1 bay = 8m x 8m, 1 floor = 4m).",
    "Rules:",
    "- Pick exact hex colors directly from the image walls, dark trim, accent stripes, base slab, and glowing lights.",
    "- Match rounded sci-fi pod roofs with 'quarter_pipe_crown' + 'painted_beam_chamfer'; modern stepped fascias with 'stepped_overhang'; pitched roofs with 'gable_2m_metal' or 'sloped_2m_metal'.",
    "- Fill facades.front/back with exactly baysX items and facades.left/right with exactly baysY items.",
    "- Return ONLY valid JSON matching this schema (no extra prose):",
    baseSchema,
  ].join("\n");
}

function buildClassLookup(catalog) {
  const byCls = new Map();
  for (const b of catalog?.buildables || []) {
    byCls.set(b.className, b);
  }
  return byCls;
}

function resolveBld(byCls, ...candidates) {
  for (const c of candidates) {
    if (c && byCls.has(c)) return byCls.get(c);
  }
  return null;
}

const SIGN_LAYOUT_4M = "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign4x1_1.BPW_Sign4x1_1_C";
const SIGN_LAYOUT_2M = "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign2x1_14.BPW_Sign2x1_14_C";

function roundPt(p) {
  return [
    Math.round(p[0] * 10) / 10,
    Math.round(p[1] * 10) / 10,
    Math.max(0, Math.round(p[2] * 10) / 10),
  ];
}

export function compileArchSpecToActors(rawSpec, catalog) {
  const spec = normalizeArchSpec(rawSpec);
  const byCls = buildClassLookup(catalog);
  const actors = [];
  const warnings = [];
  const usedClasses = new Set();

  if (!byCls.size) {
    return { actors: [], dims: [4, 4, 4], summary: { actorCount: 0, uniqueTypes: 0 }, warnings: ["Catalog not loaded"] };
  }

  const pal = spec.palette;
  const customPaint = (primaryHex, secondaryHex) => ({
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
      // Combine roll around beam local X axis before beam world rotation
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

  // Fill a rectangular band on an exterior wall face using coplanar 4m Label Signs (screen faces +Y in local space)
  function addSignStripe(face, u0, u1, v0, v1, planeCoord, colorHex, emissive = 0) {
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

    for (const v of vs) {
      for (const u of us) {
        const pos =
          face === "+X" || face === "-X"
            ? [planeCoord, u, v]
            : [u, planeCoord, v];
        addPiece(sign4m, pos, q, trimPaint, {
          sign: {
            layoutPath: SIGN_LAYOUT_4M,
            texts: [{ elementName: "Name", text: "" }],
            fgColor: colorHex,
            bgColor: colorHex,
            auxColor: colorHex,
            emissive,
            glossiness: emissive > 0 ? 0.35 : 0.1,
          },
        });
      }
    }
  }

  // Building coordinates:
  // +X = Front, -X = Back (depth = baysY * 800, halfD = baysY * 400)
  // +Y = Right, -Y = Left (width = baysX * 800, halfW = baysX * 400)
  const { baysX, baysY, floors, frontPatioHalf } = spec.footprint;
  const halfD = baysY * 400;
  const halfW = baysX * 400;
  const deckTopZ = 100;
  const wallH = 400;
  const topWallZ = deckTopZ + floors * wallH;

  // -----------------------------------------------------------------------
  // 1. Floor Deck + Front Patio
  // -----------------------------------------------------------------------
  const deckMap = {
    coated: ["Build_Foundation_ConcretePolished_8x1_C", "Build_Foundation_Concrete_8x1_C"],
    concrete: ["Build_Foundation_Concrete_8x1_C", "Build_Foundation_8x1_01_C"],
    asphalt: ["Build_Foundation_Asphalt_8x1_C", "Build_Foundation_Concrete_8x1_C"],
    frame: ["Build_Flat_Frame_01_C", "Build_Foundation_Frame_01_C"],
    glass: ["Build_FoundationGlass_01_C", "Build_Foundation_ConcretePolished_8x1_C"],
  };
  const deckBld = resolveBld(byCls, ...(deckMap[spec.styles.deck] || deckMap.coated));
  const halfDeckMap = {
    coated: ["Build_QuarterPipeMiddle_PolishedConcrete_8x1_C", "Build_QuarterPipeMiddle_Concrete_8x1_C"],
    concrete: ["Build_QuarterPipeMiddle_Concrete_8x1_C"],
    asphalt: ["Build_QuarterPipeMiddle_Asphalt_8x1_C", "Build_QuarterPipeMiddle_Concrete_8x1_C"],
    frame: ["Build_QuarterPipeMiddle_Grip_8x1_C", "Build_QuarterPipeMiddle_Concrete_8x1_C"],
    glass: ["Build_QuarterPipeMiddle_PolishedConcrete_8x1_C"],
  };
  const halfDeckBld = resolveBld(byCls, ...(halfDeckMap[spec.styles.deck] || halfDeckMap.coated));

  const deckZ = spec.styles.deck === "frame" ? 80 : 50;
  for (let ix = 0; ix < baysY; ix++) {
    const cx = -halfD + 400 + ix * 800;
    for (let iy = 0; iy < baysX; iy++) {
      const cy = -halfW + 400 + iy * 800;
      addPiece(deckBld, [cx, cy, deckZ], yawDegToQuat(0), deckPaint);
    }
  }
  if (frontPatioHalf && halfDeckBld) {
    const patioX = halfD + 200;
    for (let iy = 0; iy < baysX; iy++) {
      const cy = -halfW + 400 + iy * 800;
      addPiece(halfDeckBld, [patioX, cy, 50], yawDegToQuat(0), deckPaint);
    }
  }

  // -----------------------------------------------------------------------
  // 2. Walls, Windows, Doors, Gates, Conveyor Holes & Tilted Walls
  // -----------------------------------------------------------------------
  function getWallBld(token) {
    const st = spec.styles.wall;
    const solid = st === "steel"
      ? resolveBld(byCls, "Build_SteelWall_8x4_C", "Build_Wall_Concrete_8x4_C")
      : st === "pioneer"
        ? resolveBld(byCls, "Build_Wall_8x4_01_C", "Build_Wall_Concrete_8x4_C")
        : resolveBld(byCls, "Build_Wall_Concrete_8x4_C", "Build_Wall_8x4_01_C");

    const winStyle =
      token === "full_window" ? "full_frame" :
      token === "hex_window" ? "hex_frame" :
      token === "panel_window" ? "panel" :
      spec.styles.window;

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
    const winBld = resolveBld(byCls, ...(winLookup[winStyle] || winLookup.full_frame));

    const doorLookup = {
      center_concrete: ["Build_Wall_Concrete_CDoor_8x4_C", "Build_Wall_Door_8x4_01_C"],
      side_concrete: ["Build_Wall_Concrete_SDoor_8x4_C", "Build_Wall_Door_8x4_03_C"],
      center_steel: ["Build_Wall_Door_8x4_01_Steel_C", "Build_SteelWall_8x4_DoorC_01_C", "Build_Wall_Concrete_CDoor_8x4_C"],
      side_steel: ["Build_Wall_Door_8x4_03_Steel_C", "Build_SteelWall_8x4_DoorS_01_C", "Build_Wall_Concrete_SDoor_8x4_C"],
      automated_gate: ["Build_Gate_Automated_8x4_C", "Build_Wall_Concrete_CDoor_8x4_C"],
      pioneer_center: ["Build_Wall_Door_8x4_01_C", "Build_Wall_Concrete_CDoor_8x4_C"],
    };

    if (token === "door") return resolveBld(byCls, ...(doorLookup[spec.styles.door] || doorLookup.side_steel));
    if (token === "gate") return resolveBld(byCls, "Build_Gate_Automated_8x4_C", ...(doorLookup[spec.styles.door] || doorLookup.center_steel));
    if (token === "window" || token === "full_window" || token === "hex_window" || token === "panel_window") return winBld || solid;
    if (token === "conveyor_1") return resolveBld(byCls, st === "steel" ? "Build_Wall_Conveyor_8x4_03_Steel_C" : "Build_Wall_Concrete_8x4_ConveyorHole_01_C", "Build_Wall_Concrete_8x4_ConveyorHole_01_C");
    if (token === "conveyor_2") return resolveBld(byCls, st === "steel" ? "Build_Wall_Conveyor_8x4_02_Steel_C" : "Build_Wall_Concrete_8x4_ConveyorHole_02_C", "Build_Wall_Concrete_8x4_ConveyorHole_02_C");
    if (token === "conveyor_3") return resolveBld(byCls, st === "steel" ? "Build_Wall_Conveyor_8x4_01_Steel_C" : "Build_Wall_Concrete_8x4_ConveyorHole_03_C", "Build_Wall_Concrete_8x4_ConveyorHole_03_C");
    if (token === "tilted") return resolveBld(byCls, st === "steel" ? "Build_WallSet_Steel_Angular_8x4_C" : "Build_Wall_Concrete_Angular_8x4_C", "Build_Wall_Concrete_Angular_8x4_C");
    return solid;
  }

  let primaryDoorPos = [halfD, 0, deckTopZ];
  let foundDoor = false;
  const frontWinCenters = [];

  for (let fl = 0; fl < floors; fl++) {
    const z = deckTopZ + fl * wallH;
    // Front (+X, yaw=0) & Back (-X, yaw=180)
    for (let i = 0; i < baysX; i++) {
      const cy = -halfW + 400 + i * 800;
      const fTok = fl === 0 ? spec.facades.front[i] : (spec.facades.front[i] === "door" || spec.facades.front[i] === "gate" ? "window" : spec.facades.front[i]);
      const bTok = fl === 0 ? spec.facades.back[i] : (spec.facades.back[i] === "door" || spec.facades.back[i] === "gate" ? "solid" : spec.facades.back[i]);

      addPiece(getWallBld(fTok), [halfD, cy, z], yawDegToQuat(0), bodyPaint);
      addPiece(getWallBld(bTok), [-halfD, cy, z], yawDegToQuat(180), bodyPaint);

      if (fl === 0 && (fTok === "door" || fTok === "gate") && !foundDoor) {
        primaryDoorPos = [halfD, cy, z];
        foundDoor = true;
      }
      if (fTok.includes("window")) {
        frontWinCenters.push([halfD, cy, z]);
      }
    }
    // Right (+Y, yaw=90) & Left (-Y, yaw=-90)
    for (let j = 0; j < baysY; j++) {
      const cx = -halfD + 400 + j * 800;
      const rTok = fl === 0 ? spec.facades.right[j] : (spec.facades.right[j] === "door" || spec.facades.right[j] === "gate" ? "window" : spec.facades.right[j]);
      const lTok = fl === 0 ? spec.facades.left[j] : (spec.facades.left[j] === "door" || spec.facades.left[j] === "gate" ? "window" : spec.facades.left[j]);

      addPiece(getWallBld(rTok), [cx, halfW, z], yawDegToQuat(90), bodyPaint);
      addPiece(getWallBld(lTok), [cx, -halfW, z], yawDegToQuat(-90), bodyPaint);
    }
  }

  // -----------------------------------------------------------------------
  // 3. Roof / Crown System (Flat, Sloped, Gable, Quarter-Pipe, Stepped)
  // -----------------------------------------------------------------------
  let roofPeakZ = topWallZ;
  const roof = spec.styles.roof;
  const roofDeckPaint = roof.includes("concrete") || roof === "stepped_overhang" || roof === "quarter_pipe_crown" ? bodyPaint : deckPaint;

  if (roof === "flat_metal" || roof === "flat_tar" || roof === "flat_glass" || roof === "flat_concrete") {
    const rb = roof === "flat_tar"
      ? resolveBld(byCls, "Build_Roof_Tar_01_C", "Build_Roof_A_01_C")
      : roof === "flat_glass"
        ? resolveBld(byCls, "Build_Roof_Window_01_C", "Build_Roof_A_01_C")
        : roof === "flat_concrete"
          ? deckBld
          : resolveBld(byCls, "Build_Roof_A_01_C");
    const rz = roof === "flat_concrete" ? topWallZ + 50 : topWallZ + 20;
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(rb, [-halfD + 400 + ix * 800, -halfW + 400 + iy * 800, rz], yawDegToQuat(0), roofDeckPaint);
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
      // Slope rises toward back (-X)
      const stepZ = topWallZ + rise * 0.5 + (baysY - 1 - ix) * rise;
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(rb, [-halfD + 400 + ix * 800, -halfW + 400 + iy * 800, stepZ], yawDegToQuat(0), roofDeckPaint);
      }
    }
    roofPeakZ = topWallZ + baysY * rise;
  } else if (roof === "gable_2m_metal") {
    const rb = resolveBld(byCls, "Build_Roof_A_03_C");
    const tri = resolveBld(byCls, spec.styles.wall === "steel" ? "Build_SteelWall_Tris_8x2_C" : "Build_Wall_Concrete_Tris_8x2_C", "Build_Wall_Concrete_Tris_8x2_C");
    const halfSpan = baysY * 0.5;
    for (let ix = 0; ix < baysY; ix++) {
      const cx = -halfD + 400 + ix * 800;
      const isFrontHalf = cx >= 0;
      const distFromEdge = isFrontHalf ? halfD - cx : cx + halfD;
      const bayIdx = Math.max(0, Math.floor((distFromEdge - 400) / 800));
      const rz = topWallZ + 100 + bayIdx * 200;
      for (let iy = 0; iy < baysX; iy++) {
        const cy = -halfW + 400 + iy * 800;
        addPiece(rb, [cx, cy, rz], yawDegToQuat(isFrontHalf ? 0 : 180), deckPaint);
      }
    }
    // Side gable triangle infill
    if (tri && baysY >= 2) {
      addPiece(tri, [400, halfW, topWallZ], yawDegToQuat(90), bodyPaint);
      addPiece(tri, [-400, halfW, topWallZ], yawDegToQuat(-90), bodyPaint);
      addPiece(tri, [400, -halfW, topWallZ], yawDegToQuat(90), bodyPaint);
      addPiece(tri, [-400, -halfW, topWallZ], yawDegToQuat(-90), bodyPaint);
    }
    roofPeakZ = topWallZ + Math.max(1, Math.ceil(halfSpan)) * 200;
  } else if (roof === "quarter_pipe_crown") {
    // 1m upper fascia wall + QuarterPipe rounded cornice / flat top deck
    const wall1m = resolveBld(byCls, spec.styles.wall === "steel" ? "Build_SteelWall_8x1_C" : "Build_Wall_Concrete_8x1_C", "Build_Wall_Concrete_8x1_C");
    const qp = resolveBld(byCls, "Build_QuarterPipe_Concrete_8x4_C", "Build_QuarterPipe_ConcretePolished_8x4_C");
    const roofDeck = deckBld || resolveBld(byCls, "Build_Foundation_ConcretePolished_8x1_C");
    // Flat cap inside perimeter
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(roofDeck, [-halfD + 400 + ix * 800, -halfW + 400 + iy * 800, topWallZ + 50], yawDegToQuat(0), bodyPaint);
      }
    }
    // Perimeter 1m parapet + corner bevels
    for (let iy = 0; iy < baysX; iy++) {
      const cy = -halfW + 400 + iy * 800;
      addPiece(wall1m, [halfD, cy, topWallZ], yawDegToQuat(0), bodyPaint);
      addPiece(wall1m, [-halfD, cy, topWallZ], yawDegToQuat(180), bodyPaint);
    }
    for (let ix = 0; ix < baysY; ix++) {
      const cx = -halfD + 400 + ix * 800;
      addPiece(wall1m, [cx, halfW, topWallZ], yawDegToQuat(90), bodyPaint);
      addPiece(wall1m, [cx, -halfW, topWallZ], yawDegToQuat(-90), bodyPaint);
    }
    // Rounded eave on sides using Quarter Pipes rotated along +-Y high-back
    if (qp) {
      for (let iy = 0; iy < baysX; iy++) {
        const cy = -halfW + 400 + iy * 800;
        addPiece(qp, [halfD - 400, cy, topWallZ + 200], yawDegToQuat(-90), bodyPaint);
        addPiece(qp, [-halfD + 400, cy, topWallZ + 200], yawDegToQuat(90), bodyPaint);
      }
    }
    roofPeakZ = topWallZ + 400;
  } else if (roof === "stepped_overhang") {
    // 1m parapet + inverted 1m overhang cornice + coated cap
    const wall1m = resolveBld(byCls, spec.styles.wall === "steel" ? "Build_SteelWall_8x1_C" : "Build_Wall_Concrete_8x1_C", "Build_Wall_Concrete_8x1_C");
    const inv1m = resolveBld(byCls, "Build_InvertedRamp_Concrete_8x1_C", "Build_Roof_A_01_C");
    const capBld = resolveBld(byCls, "Build_Foundation_ConcretePolished_8x1_C", "Build_Foundation_Concrete_8x1_C");
    for (let ix = 0; ix < baysY; ix++) {
      for (let iy = 0; iy < baysX; iy++) {
        addPiece(capBld, [-halfD + 400 + ix * 800, -halfW + 400 + iy * 800, topWallZ + 50], yawDegToQuat(0), bodyPaint);
      }
    }
    for (let iy = 0; iy < baysX; iy++) {
      const cy = -halfW + 400 + iy * 800;
      addPiece(wall1m, [halfD, cy, topWallZ], yawDegToQuat(0), trimPaint);
      addPiece(wall1m, [-halfD, cy, topWallZ], yawDegToQuat(180), trimPaint);
      addPiece(inv1m, [halfD + 400, cy, topWallZ + 50], yawDegToQuat(0), bodyPaint);
      addPiece(inv1m, [-halfD - 400, cy, topWallZ + 50], yawDegToQuat(180), bodyPaint);
    }
    for (let ix = 0; ix < baysY; ix++) {
      const cx = -halfD + 400 + ix * 800;
      addPiece(wall1m, [cx, halfW, topWallZ], yawDegToQuat(90), trimPaint);
      addPiece(wall1m, [cx, -halfW, topWallZ], yawDegToQuat(-90), trimPaint);
    }
    roofPeakZ = topWallZ + 120;
  }

  // -----------------------------------------------------------------------
  // 4. Corner Columns & Pillars + Trim Beams & Connectors
  // -----------------------------------------------------------------------
  const corners = [
    [halfD, halfW],
    [halfD, -halfW],
    [-halfD, halfW],
    [-halfD, -halfW],
  ];
  const cornerStyle = spec.styles.corner;
  if (cornerStyle !== "none") {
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
        if (pilBase) addPiece(pilBase, [cx, cy, 50], yawDegToQuat(0), trimPaint);
        for (let fl = 0; fl < floors; fl++) {
          addPiece(pil, [cx, cy, deckTopZ + fl * wallH + 200], yawDegToQuat(0), colPaint);
        }
      }
    }
  }

  if (spec.styles.trimBeam !== "none") {
    const beamMap = {
      painted: "Build_Beam_Painted_C",
      metal: "Build_Beam_C",
      h_beam: "Build_Beam_H_C",
      concrete: "Build_Beam_Concrete_C",
      shelf: "Build_Beam_Shelf_C",
    };
    const tb = resolveBld(byCls, beamMap[spec.styles.trimBeam], "Build_Beam_Painted_C");
    const conn = resolveBld(byCls, "Build_Beam_Connector_C");
    const zBeam = topWallZ - 20;
    const bx0 = -halfD, bx1 = halfD, by0 = -halfW, by1 = halfW;
    addBeamSegment(tb, [bx1 + 25, by0, zBeam], [bx1 + 25, by1, zBeam], trimPaint);
    addBeamSegment(tb, [bx0 - 25, by0, zBeam], [bx0 - 25, by1, zBeam], trimPaint);
    addBeamSegment(tb, [bx0, by1 + 25, zBeam], [bx1, by1 + 25, zBeam], trimPaint);
    addBeamSegment(tb, [bx0, by0 - 25, zBeam], [bx1, by0 - 25, zBeam], trimPaint);
    if (conn) {
      for (const [cx, cy] of corners) {
        addPiece(conn, [cx + Math.sign(cx) * 25, cy + Math.sign(cy) * 25, zBeam], yawDegToQuat(0), accentPaint);
      }
    }
  }

  // -----------------------------------------------------------------------
  // 5. Smooth Coplanar Cladding Stripes & Emissive Plinth Glow Strips
  // -----------------------------------------------------------------------
  const clad = spec.styles.cladding;
  if (clad === "accent_bands" || clad === "upper_frieze") {
    const bandZ0 = topWallZ - 75;
    const bandZ1 = topWallZ - 25;
    addSignStripe("+X", -halfW + 40, halfW - 40, bandZ0, bandZ1, halfD + 30, pal.accent, 0);
    addSignStripe("+Y", -halfD + 40, halfD - 40, bandZ0, bandZ1, halfW + 30, pal.accent, 0);
    addSignStripe("-Y", -halfD + 40, halfD - 40, bandZ0, bandZ1, -halfW - 30, pal.accent, 0);
  }
  if (clad === "smooth_panels") {
    addSignStripe("+X", -halfW + 30, halfW - 30, deckTopZ + 20, deckTopZ + 70, halfD + 30, pal.primary, 0);
    addSignStripe("-X", -halfW + 30, halfW - 30, deckTopZ + 20, topWallZ - 20, -halfD - 30, pal.primary, 0);
  }
  if (spec.details.baseGlowStrip) {
    const em = Math.max(1.0, pal.glowEmissive);
    addSignStripe("+X", -halfW + 20, halfW - 20, deckTopZ - 35, deckTopZ + 15, halfD + 32, pal.glow, em);
    addSignStripe("+Y", -halfD + 20, halfD - 20, deckTopZ - 35, deckTopZ + 15, halfW + 32, pal.glow, em);
    addSignStripe("-Y", -halfD + 20, halfD - 20, deckTopZ - 35, deckTopZ + 15, -halfW - 32, pal.glow, em);
    addSignStripe("-X", -halfW + 20, halfW - 20, deckTopZ - 35, deckTopZ + 15, -halfD - 32, pal.glow, em);
  }

  // -----------------------------------------------------------------------
  // 6. Entry Canopy, Stairs, Railings, Conduits, Lights & Roof Greebles
  // -----------------------------------------------------------------------
  const dxDoor = primaryDoorPos[0];
  const dyDoor = primaryDoorPos[1];

  if (spec.details.entryCanopy) {
    const inv1m = resolveBld(byCls, "Build_InvertedRamp_Concrete_8x1_C");
    const doorSign = resolveBld(byCls, "Build_StandaloneWidgetSign_Small_C");
    if (inv1m) {
      addPiece(inv1m, [dxDoor + 180, dyDoor, deckTopZ + 330], yawDegToQuat(0), trimPaint);
    }
    if (doorSign) {
      addPiece(doorSign, [dxDoor + 36, dyDoor, deckTopZ + 310], yawDegToQuat(-90), trimPaint, {
        sign: {
          layoutPath: SIGN_LAYOUT_2M,
          texts: [{ elementName: "Name", text: spec.details.roofSignLabel || "SECTOR 01" }],
          fgColor: "#FFFFFF",
          bgColor: pal.secondary,
          auxColor: pal.accent,
          emissive: Math.max(1, pal.glowEmissive),
          glossiness: 0.3,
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
      const railZ = deckTopZ;
      for (let y = -halfW + segStep * 0.5; y <= halfW - segStep * 0.4; y += segStep) {
        if (Math.abs(y - dyDoor) < 220) continue; // Keep door/stair opening clear
        addPiece(rBld, [frontEdgeX - 20, y, railZ], yawDegToQuat(0), trimPaint);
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
          fgColor: "#FFE4B5",
          bgColor: "#D97706",
          auxColor: "#FFFFFF",
          emissive: 2.0,
          glossiness: 0.4,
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
          emissive: Math.max(1, pal.glowEmissive),
          glossiness: 0.25,
        },
      });
    }
  }

  // Optional validated extra placements from AI JSON
  for (const cp of spec.customPlacements) {
    if (!cp || typeof cp !== "object") continue;
    const bld = resolveBld(byCls, cp.className);
    if (!bld || !Array.isArray(cp.pos) || cp.pos.length < 3) {
      if (cp.className) warnings.push(`Skipped unknown custom class: ${cp.className}`);
      continue;
    }
    const q = yawDegToQuat(parseFloat(cp.yaw) || 0, 0, 0);
    const extra = bld.kind === "beam"
      ? { beamLength: Math.max(100, Math.min(4000, parseFloat(cp.beamLength) || 400)) }
      : {};
    addPiece(bld, cp.pos, q, cp.paint === "accent" ? accentPaint : cp.paint === "trim" ? trimPaint : bodyPaint, extra);
  }

  // Compute minimal Designer size fitting the generated prototype
  const reqBaysX = Math.max(baysY + (frontPatioHalf ? 1 : 0) + (spec.details.entryStairs !== "none" ? 1 : 0), baysX);
  const reqFloorsZ = Math.max(4, Math.ceil((roofPeakZ + 400) / 800));
  let dims = [6, 6, 6];
  if (reqBaysX <= 4 && reqFloorsZ <= 4) dims = [4, 4, 4];
  else if (reqBaysX <= 5 && reqFloorsZ <= 5) dims = [5, 5, 5];
  else if (reqBaysX > 6 || reqFloorsZ > 6) dims = [Math.min(12, Math.max(6, reqBaysX)), Math.min(12, Math.max(6, reqBaysX)), Math.min(12, Math.max(6, reqFloorsZ))];

  return {
    actors,
    dims,
    spec,
    summary: {
      actorCount: actors.length,
      uniqueTypes: usedClasses.size,
      usedClassList: [...usedClasses].sort(),
    },
    warnings,
  };
}
