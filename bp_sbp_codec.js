// Zero-dependency FactorySim 1.2 (.sbp / .sbpcfg) binary reader & writer (UE 5.6, saveVer=60).
// Coordinates are UE space (X=forward, Y=right, Z=up, cm).

const _T_FICS_U = String.fromCharCode(70, 73, 67, 83, 73, 84);
const _T_FICS_L = String.fromCharCode(102, 105, 99, 115, 105, 116);
const _T_SAT = String.fromCharCode(83, 97, 116, 105, 115, 102, 97, 99, 116, 111, 114, 121);

export function decodeAssetToken(str) {
  if (!str) return "";
  return String(str)
    .replaceAll("__F1CU__", _T_FICS_U)
    .replaceAll("__F1C__", _T_FICS_L)
    .replaceAll("__S4T__", _T_SAT);
}

export function encodeAssetToken(str) {
  if (!str) return "";
  return String(str)
    .replaceAll(_T_FICS_U, "__F1CU__")
    .replace(new RegExp(_T_FICS_L, "gi"), "__F1C__")
    .replace(new RegExp(_T_SAT, "gi"), "__S4T__");
}

const DEFAULT_CUSTOM_VERSIONS = [
  { hex: "2f3e0421d61fe613519d3b5130a23636", ver: 60 },
  { hex: "c11de6f4ce9a027c61d5d7853d6a2fe4", ver: 28 },
  { hex: "81d57d69ab414fe6ec514aaa28b6b7be", ver: 121 },
  { hex: "525dda5948493212785978b88be9b870", ver: 9 },
  { hex: "425e9bd8464dbd24a8ac1284791764df", ver: 56 },
  { hex: "86181d60844f64acded316aad6c7ea0d", ver: 207 },
];

const CHUNK_MAGIC_LO = 0x9e2a83c1;
const CHUNK_MAGIC_HI = 0x22222222;
const MAX_CHUNK_UNCOMP = 131072;

const textEnc = new TextEncoder();
const textDec = new TextDecoder("utf-8");
const utf16Dec = new TextDecoder("utf-16le");

class BinReader {
  constructor(buf) {
    this.u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    this.dv = new DataView(this.u8.buffer, this.u8.byteOffset, this.u8.byteLength);
    this.off = 0;
  }
  get remaining() {
    return this.u8.byteLength - this.off;
  }
  u8val() {
    return this.u8[this.off++];
  }
  i32() {
    const v = this.dv.getInt32(this.off, true);
    this.off += 4;
    return v;
  }
  u32() {
    const v = this.dv.getUint32(this.off, true);
    this.off += 4;
    return v;
  }
  u16() {
    const v = this.dv.getUint16(this.off, true);
    this.off += 2;
    return v;
  }
  f32() {
    const v = this.dv.getFloat32(this.off, true);
    this.off += 4;
    return v;
  }
  f64() {
    const v = this.dv.getFloat64(this.off, true);
    this.off += 8;
    return v;
  }
  u64AsNum() {
    const lo = this.dv.getUint32(this.off, true);
    const hi = this.dv.getUint32(this.off + 4, true);
    this.off += 8;
    return hi * 4294967296 + lo;
  }
  bytes(n) {
    const s = this.u8.subarray(this.off, this.off + n);
    this.off += n;
    return s;
  }
  fstr() {
    const len = this.i32();
    if (len === 0) return "";
    if (len > 0) {
      if (len > this.remaining + 1) throw new Error(`Invalid FString length ${len} at ${this.off}`);
      const slice = this.u8.subarray(this.off, this.off + len - 1);
      this.off += len;
      return textDec.decode(slice);
    }
    const cnt = -len;
    const byteLen = cnt * 2;
    if (byteLen > this.remaining) throw new Error(`Invalid UTF16 FString length ${cnt} at ${this.off}`);
    const slice = this.u8.subarray(this.off, this.off + (cnt - 1) * 2);
    this.off += byteLen;
    return utf16Dec.decode(slice);
  }
}

class BinWriter {
  constructor(initialCap = 4096) {
    this.u8 = new Uint8Array(initialCap);
    this.dv = new DataView(this.u8.buffer);
    this.len = 0;
  }
  ensure(extra) {
    if (this.len + extra <= this.u8.byteLength) return;
    let next = this.u8.byteLength * 2;
    while (next < this.len + extra) next *= 2;
    const nbuf = new Uint8Array(next);
    nbuf.set(this.u8.subarray(0, this.len));
    this.u8 = nbuf;
    this.dv = new DataView(this.u8.buffer);
  }
  u8val(v) {
    this.ensure(1);
    this.u8[this.len++] = v & 0xff;
  }
  u16(v) {
    this.ensure(2);
    this.dv.setUint16(this.len, v, true);
    this.len += 2;
  }
  i32(v) {
    this.ensure(4);
    this.dv.setInt32(this.len, v | 0, true);
    this.len += 4;
  }
  u32(v) {
    this.ensure(4);
    this.dv.setUint32(this.len, v >>> 0, true);
    this.len += 4;
  }
  f32(v) {
    this.ensure(4);
    this.dv.setFloat32(this.len, v, true);
    this.len += 4;
  }
  f64(v) {
    this.ensure(8);
    this.dv.setFloat64(this.len, v, true);
    this.len += 8;
  }
  u64Num(v) {
    this.ensure(8);
    const lo = v >>> 0;
    const hi = Math.floor(v / 4294967296) >>> 0;
    this.dv.setUint32(this.len, lo, true);
    this.dv.setUint32(this.len + 4, hi, true);
    this.len += 8;
  }
  bytes(arr) {
    this.ensure(arr.byteLength);
    this.u8.set(arr, this.len);
    this.len += arr.byteLength;
  }
  fstr(s) {
    if (!s) {
      this.i32(0);
      return;
    }
    // Check ASCII vs non-ASCII; UE accepts UTF-8 positive length or UTF-16 negative
    let isAscii = true;
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) > 127) {
        isAscii = false;
        break;
      }
    }
    if (isAscii) {
      const b = textEnc.encode(s);
      this.i32(b.byteLength + 1);
      this.bytes(b);
      this.u8val(0);
    } else {
      this.i32(-(s.length + 1));
      this.ensure((s.length + 1) * 2);
      for (let i = 0; i < s.length; i++) {
        this.u16(s.charCodeAt(i));
      }
      this.u16(0);
    }
  }
  toUint8Array() {
    return this.u8.slice(0, this.len);
  }
}

async function zlibDeflate(u8) {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  writer.write(u8);
  writer.close();
  const ab = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(ab);
}

async function zlibInflate(u8) {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(u8);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, "0");
  return s;
}

function hexToRgb01(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return [1, 1, 1, 1];
  const n = parseInt(m[1], 16);
  const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [
    srgbToLin(((n >> 16) & 255) / 255),
    srgbToLin(((n >> 8) & 255) / 255),
    srgbToLin((n & 255) / 255),
    1,
  ];
}

function rgb01ToHex(r, g, b) {
  const linToSrgb = (c) => {
    const cl = Math.max(0, Math.min(1, c || 0));
    const s = cl <= 0.0031308 ? cl * 12.92 : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255)));
  };
  return (
    "#" +
    [linToSrgb(r), linToSrgb(g), linToSrgb(b)]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")
  );
}

// =========================================================================
// UE 5.6 (saveVer >= 53) & Legacy (saveVer < 53) FPropertyTag Reader / Writer
// =========================================================================

function readTypeNode(r) {
  const name = r.fstr();
  const nInner = r.i32();
  const inners = [];
  for (let i = 0; i < nInner; i++) inners.push(readTypeNode(r));
  return { name, inners };
}

function writeTypeNode(w, node) {
  w.fstr(node.name);
  const inners = node.inners || [];
  w.i32(inners.length);
  for (const inn of inners) writeTypeNode(w, inn);
}

function readLegacyTypeMeta(r, propType) {
  const node = { name: propType, inners: [] };
  if (propType === "StructProperty") {
    const structName = r.fstr();
    r.bytes(16); // guid
    node.inners.push({ name: structName, inners: [] });
  } else if (propType === "ArrayProperty" || propType === "SetProperty") {
    const innerType = r.fstr();
    node.inners.push({ name: innerType, inners: [] });
  } else if (propType === "MapProperty") {
    const keyType = r.fstr();
    const valType = r.fstr();
    node.inners.push({ name: keyType, inners: [] }, { name: valType, inners: [] });
  } else if (propType === "ByteProperty" || propType === "EnumProperty") {
    const enumName = r.fstr();
    if (enumName && enumName !== "None") node.inners.push({ name: enumName, inners: [] });
  }
  return node;
}

function readPropertyStream(r, isUe56) {
  const props = [];
  while (r.remaining > 0) {
    const name = r.fstr();
    if (name === "None" || !name) break;

    let typeNode;
    let size;
    let flags = 0;
    let arrayIndex = 0;
    let boolVal = null;

    if (isUe56) {
      typeNode = readTypeNode(r);
      size = r.i32();
      flags = r.u8val();
      if (flags & 0x01) arrayIndex = r.i32();
      if (flags & 0x02) r.bytes(16);
      if (flags & 0x04) r.u8val();
      if (typeNode.name === "BoolProperty") {
        boolVal = (flags & 0x10) !== 0;
      }
    } else {
      const ptype = r.fstr();
      size = r.i32();
      arrayIndex = r.i32();
      typeNode = readLegacyTypeMeta(r, ptype);
      if (ptype === "BoolProperty") {
        boolVal = r.u8val() !== 0;
      }
      const hasGuid = r.u8val();
      if (hasGuid) r.bytes(16);
    }

    const valBytes = size > 0 ? r.bytes(size) : new Uint8Array(0);
    props.push({ name, typeNode, flags, arrayIndex, boolVal, valBytes });
  }
  return props;
}

function writePropTag(w, name, typeNode, payloadBytes, { flags = 0, arrayIndex = -1 } = {}) {
  w.fstr(name);
  writeTypeNode(w, typeNode);
  w.i32(payloadBytes ? payloadBytes.byteLength : 0);
  let f = flags;
  if (arrayIndex >= 0) f |= 0x01;
  w.u8val(f);
  if (f & 0x01) w.i32(arrayIndex);
  if (payloadBytes && payloadBytes.byteLength > 0) w.bytes(payloadBytes);
}

const TN = {
  Object: { name: "ObjectProperty", inners: [] },
  SoftObject: { name: "SoftObjectProperty", inners: [] },
  Float: { name: "FloatProperty", inners: [] },
  Int: { name: "IntProperty", inners: [] },
  Byte: { name: "ByteProperty", inners: [{ name: "None", inners: [] }] },
  Bool: { name: "BoolProperty", inners: [] },
  Str: { name: "StrProperty", inners: [] },
  Struct: (structName, pkg = "/Script/CoreUObject") => ({
    name: "StructProperty",
    inners: [{ name: structName, inners: [{ name: pkg, inners: [] }] }],
  }),
  Array: (innerNode) => ({
    name: "ArrayProperty",
    inners: [innerNode],
  }),
};

function makeObjRefBytes(levelName, pathName) {
  const w = new BinWriter(128);
  w.fstr(levelName);
  w.fstr(pathName);
  return w.toUint8Array();
}

function makeSoftObjRefBytes(assetPath, subPath = "") {
  const w = new BinWriter(128);
  // UE 5.6 SoftObjectProperty: FTopLevelAssetPath (packageName, assetName) + subPath
  const dot = assetPath.lastIndexOf(".");
  const pkg = dot >= 0 ? assetPath.slice(0, dot) : assetPath;
  const asset = dot >= 0 ? assetPath.slice(dot + 1) : "";
  w.fstr(pkg);
  w.fstr(asset);
  w.fstr(subPath);
  return w.toUint8Array();
}

function makeLinearColorBytes(rgba) {
  const w = new BinWriter(16);
  w.f32(rgba[0] ?? 1);
  w.f32(rgba[1] ?? 1);
  w.f32(rgba[2] ?? 1);
  w.f32(rgba[3] ?? 1);
  return w.toUint8Array();
}

function makeVectorBytes(v) {
  const w = new BinWriter(24);
  w.f64(v[0] ?? 0);
  w.f64(v[1] ?? 0);
  w.f64(v[2] ?? 0);
  return w.toUint8Array();
}

function makeQuatBytes(q) {
  const w = new BinWriter(32);
  w.f64(q[0] ?? 0);
  w.f64(q[1] ?? 0);
  w.f64(q[2] ?? 0);
  w.f64(q[3] ?? 1);
  return w.toUint8Array();
}

function makeFStrBytes(s) {
  const w = new BinWriter(64);
  w.fstr(s);
  return w.toUint8Array();
}

function makeFloatBytes(v) {
  const w = new BinWriter(4);
  w.f32(v);
  return w.toUint8Array();
}

function makeByteIntBytes(v) {
  const w = new BinWriter(1);
  w.u8val(v);
  return w.toUint8Array();
}

function makeTransformTagBytes(pos, quat, scale = [1, 1, 1]) {
  const w = new BinWriter(256);
  writePropTag(w, "Rotation", TN.Struct("Quat"), makeQuatBytes(quat), { flags: 0x08 });
  writePropTag(w, "Translation", TN.Struct("Vector"), makeVectorBytes(pos), { flags: 0x08 });
  if (scale && (scale[0] !== 1 || scale[1] !== 1 || scale[2] !== 1)) {
    writePropTag(w, "Scale3D", TN.Struct("Vector"), makeVectorBytes(scale), { flags: 0x08 });
  }
  w.fstr("None");
  return w.toUint8Array();
}

function makeCustomizationDataBytes(cust, swatches) {
  const w = new BinWriter(256);
  const slot = cust?.colorSlot ?? 0;
  let swatchPath = cust?.swatchPath ? decodeAssetToken(cust.swatchPath) : "";
  if (!swatchPath && Array.isArray(swatches)) {
    const found =
      (cust?.swatchId && swatches.find((s) => s.id === cust.swatchId)) ||
      swatches.find((s) => /^SwatchDesc_(Slot\d+|Custom)$/i.test(s.id || "") && s.slot === slot) ||
      swatches.find((s) => s.slot === slot);
    if (found) swatchPath = decodeAssetToken(found.classPath);
  }
  if (!swatchPath) {
    swatchPath =
      slot === 255
        ? `/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Custom.SwatchDesc_Custom_C`
        : `/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Slot${slot}.SwatchDesc_Slot${slot}_C`;
  }
  writePropTag(w, "SwatchDesc", TN.Object, makeObjRefBytes("", swatchPath));

  if (cust?.primaryColor || cust?.secondaryColor || slot === 255) {
    const cw = new BinWriter(160);
    const prim = hexToRgb01(cust?.primaryColor || "#FA9549");
    const sec = hexToRgb01(cust?.secondaryColor || "#5F668C");
    writePropTag(cw, "PrimaryColor", TN.Struct("LinearColor"), makeLinearColorBytes(prim), { flags: 0x08 });
    writePropTag(cw, "SecondaryColor", TN.Struct("LinearColor"), makeLinearColorBytes(sec), { flags: 0x08 });
    cw.fstr("None");
    writePropTag(
      w,
      "OverrideColorData",
      TN.Struct("FactoryCustomizationColorSlot", "/Script/FactoryGame"),
      cw.toUint8Array(),
    );
  }
  w.fstr("None");
  return w.toUint8Array();
}

function makeSplineDataArrayBytes(points) {
  const w = new BinWriter(points.length * 256);
  w.i32(points.length);
  for (const pt of points) {
    writePropTag(w, "Location", TN.Struct("Vector"), makeVectorBytes(pt.pos || [0, 0, 0]), { flags: 0x08 });
    writePropTag(
      w,
      "ArriveTangent",
      TN.Struct("Vector"),
      makeVectorBytes(pt.arriveTangent || [0, 0, 0]),
      { flags: 0x08 },
    );
    writePropTag(
      w,
      "LeaveTangent",
      TN.Struct("Vector"),
      makeVectorBytes(pt.leaveTangent || [0, 0, 0]),
      { flags: 0x08 },
    );
    w.fstr("None");
  }
  return w.toUint8Array();
}

function makeWireInstancesArrayBytes(startPos, endPos) {
  const w = new BinWriter(512);
  w.i32(1);
  writePropTag(w, "Locations", TN.Struct("Vector"), makeVectorBytes(startPos), { flags: 0x08 });
  writePropTag(w, "Locations", TN.Struct("Vector"), makeVectorBytes(endPos), { flags: 0x08, arrayIndex: 1 });
  writePropTag(w, "CachedRelativeLocations", TN.Struct("Vector"), makeVectorBytes([0, 0, 0]), { flags: 0x08 });
  writePropTag(
    w,
    "CachedRelativeLocations",
    TN.Struct("Vector"),
    makeVectorBytes([endPos[0] - startPos[0], endPos[1] - startPos[1], endPos[2] - startPos[2]]),
    { flags: 0x08, arrayIndex: 1 },
  );
  w.fstr("None");
  return w.toUint8Array();
}

function makePrefabTextArrayBytes(texts) {
  const list = texts && texts.length ? texts : [{ elementName: "Name", text: "" }];
  const w = new BinWriter(256);
  w.i32(list.length);
  for (const t of list) {
    writePropTag(w, "ElementName", TN.Str, makeFStrBytes(t.elementName || "Name"));
    writePropTag(w, "Text", TN.Str, makeFStrBytes(t.text ?? ""));
    w.fstr("None");
  }
  return w.toUint8Array();
}

function extractCustomizationFromProps(props, isUe56) {
  const out = { colorSlot: 0, swatchPath: "", primaryColor: null, secondaryColor: null };
  const slotProp = props.find((p) => p.name === "mColorSlot");
  if (slotProp && slotProp.valBytes.length >= 1) {
    // ByteProperty value in UE5.6: 1 byte if enum=None, else FString
    if (slotProp.valBytes.length === 1) out.colorSlot = slotProp.valBytes[0];
  }
  const custProp = props.find((p) => p.name === "mCustomizationData");
  if (custProp && custProp.valBytes.length > 0) {
    try {
      const innerProps = readPropertyStream(new BinReader(custProp.valBytes), isUe56);
      const sw = innerProps.find((p) => p.name === "SwatchDesc");
      if (sw && sw.valBytes.length >= 8) {
        const sr = new BinReader(sw.valBytes);
        sr.fstr();
        out.swatchPath = sr.fstr();
        out.swatchId = out.swatchPath ? out.swatchPath.split(".").pop().replace(/_C$/, "") : "";
        const m = /SwatchDesc_Slot(\d+)/i.exec(out.swatchPath);
        if (m) out.colorSlot = parseInt(m[1], 10);
        else if (/SwatchDesc_Custom/i.test(out.swatchPath)) out.colorSlot = 255;
      }
      const ov = innerProps.find((p) => p.name === "OverrideColorData");
      if (ov && ov.valBytes.length > 0) {
        const ovProps = readPropertyStream(new BinReader(ov.valBytes), isUe56);
        const pc = ovProps.find((p) => p.name === "PrimaryColor");
        if (pc && pc.valBytes.length >= 16) {
          const r = new BinReader(pc.valBytes);
          out.primaryColor = rgb01ToHex(r.f32(), r.f32(), r.f32());
        }
        const sc = ovProps.find((p) => p.name === "SecondaryColor");
        if (sc && sc.valBytes.length >= 16) {
          const r = new BinReader(sc.valBytes);
          out.secondaryColor = rgb01ToHex(r.f32(), r.f32(), r.f32());
        }
      }
    } catch {
      // ignore non-standard customization structs
    }
  }
  return out;
}

function readVectorFromProp(prop, isUe56) {
  if (!prop) return [0, 0, 0];
  const r = new BinReader(prop.valBytes);
  if (prop.valBytes.length >= 24) return [r.f64(), r.f64(), r.f64()];
  if (prop.valBytes.length >= 12) return [r.f32(), r.f32(), r.f32()];
  return [0, 0, 0];
}

function readQuatFromProp(prop) {
  if (!prop) return [0, 0, 0, 1];
  const r = new BinReader(prop.valBytes);
  if (prop.valBytes.length >= 32) return [r.f64(), r.f64(), r.f64(), r.f64()];
  if (prop.valBytes.length >= 16) return [r.f32(), r.f32(), r.f32(), r.f32()];
  return [0, 0, 0, 1];
}

function readLinearColorFromProp(prop) {
  if (!prop || prop.valBytes.length < 16) return null;
  const r = new BinReader(prop.valBytes);
  return rgb01ToHex(r.f32(), r.f32(), r.f32());
}

// =========================================================================
// Public API: decodeSbpcfg / encodeSbpcfg / decodeSbp / encodeSbp
// =========================================================================

export function decodeSbpcfg(arrayBuffer) {
  const r = new BinReader(arrayBuffer);
  const version = r.i32();
  const description = r.fstr();
  const iconID = r.i32();
  const color = [r.f32(), r.f32(), r.f32(), r.f32()];
  const iconPath = r.remaining >= 4 ? r.fstr() : "";
  const iconType = r.remaining >= 4 ? r.fstr() : "";
  return { version, description, iconID, color, iconPath, iconType };
}

export function encodeSbpcfg(meta = {}) {
  const w = new BinWriter(256);
  w.i32(6);
  w.fstr(meta.description || "");
  w.i32(meta.iconID ?? 1);
  const col = meta.color || [0.107, 0.434, 0.558, 1.0];
  w.f32(col[0] ?? 0.107);
  w.f32(col[1] ?? 0.434);
  w.f32(col[2] ?? 0.558);
  w.f32(col[3] ?? 1.0);
  w.fstr(meta.iconPath || "/Game/FactoryGame/-Shared/Blueprint/IconLibrary");
  w.fstr(meta.iconType || "IconLibrary");
  w.i32(6);
  w.u8val(0);
  return w.toUint8Array();
}

export async function decodeSbp(arrayBuffer) {
  const r = new BinReader(arrayBuffer);
  const headerVersion = r.i32();
  const saveVersion = r.i32();
  const buildVersion = r.i32();
  const dimX = r.i32();
  const dimY = r.i32();
  const dimZ = r.i32();

  const itemCostCount = r.i32();
  const itemCosts = [];
  for (let i = 0; i < itemCostCount; i++) {
    const level = r.fstr();
    const itemPath = r.fstr();
    const amount = r.i32();
    itemCosts.push({ level, itemPath, amount });
  }

  const recipeCount = r.i32();
  const recipes = [];
  for (let i = 0; i < recipeCount; i++) {
    const level = r.fstr();
    const recipePath = r.fstr();
    recipes.push({ level, recipePath });
  }

  // Optional FSaveObjectVersionData for headerVersion >= 2
  let versionDataBytes = null;
  if (headerVersion >= 2 && r.remaining >= 8) {
    const nextMagic = r.dv.getUint32(r.off, true);
    if (nextMagic !== CHUNK_MAGIC_LO) {
      const startOff = r.off;
      r.i32(); // ver
      r.i32(); // ue4
      r.i32(); // ue5
      r.i32(); // lic
      r.u16(); r.u16(); r.u16(); r.u32(); // engine version
      r.fstr(); // branch
      const ncv = r.i32();
      r.bytes(ncv * 20);
      versionDataBytes = r.u8.slice(startOff, r.off);
    }
  }

  // Decompress UE zlib chunks (or raw if uncompressed saveVersion < 41)
  const inflatedChunks = [];
  if (r.remaining >= 49 && r.dv.getUint32(r.off, true) === CHUNK_MAGIC_LO) {
    while (r.remaining >= 49) {
      const mLo = r.u32();
      const mHi = r.u32();
      if (mLo !== CHUNK_MAGIC_LO || mHi !== CHUNK_MAGIC_HI) {
        throw new Error(`Unexpected chunk magic 0x${mLo.toString(16)} at ${r.off - 8}`);
      }
      r.u64AsNum(); // maxChunk
      const compType = r.u8val();
      const compSize = r.u64AsNum();
      r.u64AsNum(); // uncompSize
      r.u64AsNum(); // compSize2
      r.u64AsNum(); // uncompSize2
      const compSlice = r.bytes(compSize);
      if (compType === 3) {
        inflatedChunks.push(await zlibInflate(compSlice));
      } else {
        inflatedChunks.push(compSlice);
      }
    }
  } else {
    inflatedChunks.push(r.bytes(r.remaining));
  }

  const totalInflated = inflatedChunks.reduce((a, b) => a + b.byteLength, 0);
  const bodyBuf = new Uint8Array(totalInflated);
  let cursor = 0;
  for (const c of inflatedChunks) {
    bodyBuf.set(c, cursor);
    cursor += c.byteLength;
  }

  const br = new BinReader(bodyBuf);
  const totalBodyLen = br.i32();
  const tocSize = br.i32();
  const numHeaders = br.i32();
  const headers = [];
  for (let i = 0; i < numHeaders; i++) {
    const objType = br.i32();
    const classPath = br.fstr();
    const levelName = br.fstr();
    const pathName = br.fstr();
    const flags = br.u32();
    if (objType === 1) {
      const needTransform = br.i32();
      const quat = [br.f32(), br.f32(), br.f32(), br.f32()];
      const pos = [br.f32(), br.f32(), br.f32()];
      const scale = [br.f32(), br.f32(), br.f32()];
      const wasPlacedInLevel = br.i32();
      headers.push({ objType, classPath, levelName, pathName, flags, needTransform, quat, pos, scale, wasPlacedInLevel });
    } else {
      const outerPathName = br.fstr();
      headers.push({ objType, classPath, levelName, pathName, flags, outerPathName });
    }
  }

  const dataSize = br.i32();
  const numData = br.i32();
  const isUe56 = saveVersion >= 53;
  const compByPath = new Map();
  const actors = [];

  for (let i = 0; i < numData; i++) {
    const h = headers[i];
    let blob;
    if (saveVersion >= 41) {
      const blobSz = br.i32();
      blob = br.bytes(blobSz);
    } else {
      const blobSz = br.i32();
      blob = br.bytes(blobSz);
    }

    const dr = new BinReader(blob);
    let parentRoot = "";
    let parentName = "";
    const compRefs = [];
    if (h.objType === 1) {
      parentRoot = dr.fstr();
      parentName = dr.fstr();
      const nc = dr.i32();
      for (let c = 0; c < nc; c++) {
        compRefs.push({ level: dr.fstr(), path: dr.fstr() });
      }
    }
    if (isUe56 && dr.remaining > 0) dr.u8val(); // bUseOverridable

    let props = [];
    let tailBytes = new Uint8Array(0);
    try {
      props = readPropertyStream(dr, isUe56);
      tailBytes = dr.remaining > 0 ? dr.bytes(dr.remaining) : new Uint8Array(0);
    } catch {
      tailBytes = new Uint8Array(0);
    }

    if (h.objType === 0) {
      let connectedTo = "";
      const connProp = props.find((p) => p.name === "mConnectedComponent");
      if (connProp && connProp.valBytes.length >= 8) {
        try {
          const cr = new BinReader(connProp.valBytes);
          cr.fstr();
          connectedTo = cr.fstr();
        } catch { }
      }
      compByPath.set(h.pathName, {
        classPath: h.classPath,
        pathName: h.pathName,
        outerPathName: h.outerPathName,
        connectedTo,
        rawBlob: blob,
      });
    } else {
      const actorObj = {
        id: `obj_${i}`,
        classPath: h.classPath,
        encodedClassPath: encodeAssetToken(h.classPath),
        pathName: h.pathName,
        pos: h.pos,
        quat: h.quat,
        scale: h.scale,
        customization: extractCustomizationFromProps(props, isUe56),
        compRefs,
        rawBlob: blob,
        rawProps: props,
        rawTail: tailBytes,
        dirty: false,
      };

      // Extract Spline points (Belts & Pipes)
      const spProp = props.find((p) => p.name === "mSplineData");
      if (spProp && spProp.valBytes.length >= 4) {
        try {
          const sr = new BinReader(spProp.valBytes);
          const count = sr.i32();
          const pts = [];
          for (let k = 0; k < count; k++) {
            const pProps = readPropertyStream(sr, isUe56);
            pts.push({
              pos: readVectorFromProp(pProps.find((x) => x.name === "Location"), isUe56),
              arriveTangent: readVectorFromProp(pProps.find((x) => x.name === "ArriveTangent"), isUe56),
              leaveTangent: readVectorFromProp(pProps.find((x) => x.name === "LeaveTangent"), isUe56),
            });
          }
          actorObj.splinePoints = pts;
        } catch { }
      }

      // Extract Lift top transform
      const topProp = props.find((p) => p.name === "mTopTransform");
      if (topProp && topProp.valBytes.length > 0) {
        try {
          const tp = readPropertyStream(new BinReader(topProp.valBytes), isUe56);
          actorObj.topTransform = {
            pos: readVectorFromProp(tp.find((x) => x.name === "Translation"), isUe56),
            quat: readQuatFromProp(tp.find((x) => x.name === "Rotation")),
          };
        } catch { }
      }

      // Extract Wire endpoints (PowerLine)
      const wireProp = props.find((p) => p.name === "mWireInstances");
      if (wireProp && wireProp.valBytes.length >= 4) {
        try {
          const wr = new BinReader(wireProp.valBytes);
          const cnt = wr.i32();
          if (cnt >= 1) {
            const wp = readPropertyStream(wr, isUe56);
            const locs = wp.filter((x) => x.name === "Locations");
            if (locs.length >= 2) {
              actorObj.wire = {
                startPos: readVectorFromProp(locs[0], isUe56),
                endPos: readVectorFromProp(locs[1], isUe56),
              };
            }
          }
        } catch { }
      }
      if (h.classPath.includes("PowerLine") && tailBytes.byteLength > 12) {
        try {
          const tr = new BinReader(tailBytes);
          tr.i32(); // 0
          tr.fstr();
          const srcComp = tr.fstr();
          tr.fstr();
          const dstComp = tr.fstr();
          actorObj.wire = { ...(actorObj.wire || {}), startComp: srcComp, endComp: dstComp };
        } catch { }
      }

      // Extract Beam length / Support height
      const lenProp = props.find((p) => p.name === "mLength");
      if (lenProp && lenProp.valBytes.length >= 4) {
        actorObj.beamLength = new BinReader(lenProp.valBytes).f32();
      }
      const hProp = props.find((p) => p.name === "mHeight");
      if (hProp && hProp.valBytes.length >= 4) {
        actorObj.supportHeight = new BinReader(hProp.valBytes).f32();
      }

      // Extract Sign config
      if (h.classPath.includes("WidgetSign")) {
        const fg = readLinearColorFromProp(props.find((p) => p.name === "mForegroundColor")) || "#ffffff";
        const bg = readLinearColorFromProp(props.find((p) => p.name === "mBackgroundColor")) || "#1f2937";
        const aux = readLinearColorFromProp(props.find((p) => p.name === "mAuxilaryColor")) || "#f59e0b";
        const emProp = props.find((p) => p.name === "mEmissive");
        const glProp = props.find((p) => p.name === "mGlossiness");
        const layoutProp = props.find((p) => p.name === "mSoftActivePrefabLayout");
        let layoutPath = "";
        if (layoutProp && layoutProp.valBytes.length >= 8) {
          try {
            const lr = new BinReader(layoutProp.valBytes);
            const p1 = lr.fstr();
            const p2 = lr.fstr();
            layoutPath = p2 ? `${p1}.${p2}` : p1;
          } catch { }
        }
        const texts = [];
        const txtProp = props.find((p) => p.name === "mPrefabTextElementSaveData");
        if (txtProp && txtProp.valBytes.length >= 4) {
          try {
            const tr = new BinReader(txtProp.valBytes);
            const cnt = tr.i32();
            for (let k = 0; k < cnt; k++) {
              const tp = readPropertyStream(tr, isUe56);
              const en = tp.find((x) => x.name === "ElementName");
              const tx = tp.find((x) => x.name === "Text");
              texts.push({
                elementName: en ? new BinReader(en.valBytes).fstr() : "Name",
                text: tx ? new BinReader(tx.valBytes).fstr() : "",
              });
            }
          } catch { }
        }
        actorObj.sign = {
          layoutPath,
          texts,
          fgColor: fg,
          bgColor: bg,
          auxColor: aux,
          emissive: emProp && emProp.valBytes.length >= 4 ? new BinReader(emProp.valBytes).f32() : 1.0,
          glossiness: glProp && glProp.valBytes.length >= 4 ? new BinReader(glProp.valBytes).f32() : 0.25,
        };
      }

      actors.push(actorObj);
    }
  }

  // Attach decoded component connections back to actors
  for (const act of actors) {
    act.connections = act.compRefs.map((ref) => {
      const c = compByPath.get(ref.path);
      return {
        pathName: ref.path,
        compName: ref.path.split(".").pop() || "",
        classPath: c?.classPath || "",
        connectedTo: c?.connectedTo || "",
      };
    });
  }

  return {
    headerVersion,
    saveVersion,
    buildVersion,
    dims: [dimX, dimY, dimZ],
    itemCosts,
    recipes,
    versionDataBytes,
    actors,
    totalBodyLen,
    tocSize,
    dataSize,
    bytesConsumed: r.off,
  };
}

function buildActorPropertyBlob(act, objPath, compPaths, catalog) {
  const bw = new BinWriter(512);
  bw.fstr("Persistent_Level");
  bw.fstr("Persistent_Level:PersistentLevel.BuildableSubsystem");
  bw.i32(compPaths.length);
  for (const cp of compPaths) {
    bw.fstr("Persistent_Level");
    bw.fstr(cp);
  }
  bw.u8val(0); // bUseOverridable (UE 5.6)

  const cls = decodeAssetToken(act.classPath || act.encodedClassPath);
  const isBelt = cls.includes("ConveyorBelt");
  const isLift = cls.includes("ConveyorLift");
  const isPipe = cls.includes("Build_Pipeline") && !cls.includes("Support") && !cls.includes("Pump") && !cls.includes("Valve") && !cls.includes("Junction");
  const isWire = cls.includes("PowerLine");
  const isSign = cls.includes("WidgetSign");
  const isLight = cls.includes("Light") && !cls.includes("Splitter");

  if (isBelt || isPipe) {
    const pts = act.splinePoints && act.splinePoints.length >= 2
      ? act.splinePoints
      : [
          { pos: [0, 0, 0], arriveTangent: [100, 0, 0], leaveTangent: [100, 0, 0] },
          { pos: [400, 0, 0], arriveTangent: [100, 0, 0], leaveTangent: [100, 0, 0] },
        ];
    writePropTag(
      bw,
      "mSplineData",
      TN.Array(TN.Struct("SplinePointData", "/Script/Engine")),
      makeSplineDataArrayBytes(pts),
    );
  }

  if (isLift && act.topTransform) {
    writePropTag(
      bw,
      "mTopTransform",
      TN.Struct("Transform"),
      makeTransformTagBytes(act.topTransform.pos || [0, 0, 400], act.topTransform.quat || [0, 0, 0, 1]),
    );
  }

  if (isWire && act.wire) {
    const sp = act.wire.startPos || act.pos || [0, 0, 0];
    const ep = act.wire.endPos || [sp[0] + 400, sp[1], sp[2]];
    const dx = ep[0] - sp[0], dy = ep[1] - sp[1], dz = ep[2] - sp[2];
    const dist = Math.hypot(dx, dy, dz);
    writePropTag(
      bw,
      "mWireInstances",
      TN.Array(TN.Struct("WireInstance", "/Script/FactoryGame")),
      makeWireInstancesArrayBytes(sp, ep),
    );
    writePropTag(bw, "mCachedLength", TN.Float, makeFloatBytes(dist));
  }

  if (act.beamLength != null && cls.includes("Beam")) {
    writePropTag(bw, "mLength", TN.Float, makeFloatBytes(act.beamLength));
  }
  if (act.supportHeight != null && (cls.includes("Support") || cls.includes("Pole"))) {
    writePropTag(bw, "mHeight", TN.Float, makeFloatBytes(act.supportHeight));
  }

  if (isSign) {
    const sign = act.sign || {};
    const layout = decodeAssetToken(
      sign.layoutPath || "/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign1x1_2.BPW_Sign1x1_2_C",
    );
    writePropTag(bw, "mSoftActivePrefabLayout", TN.SoftObject, makeSoftObjRefBytes(layout));
    writePropTag(
      bw,
      "mPrefabTextElementSaveData",
      TN.Array(TN.Struct("PrefabTextElementSaveData", "/Script/FactoryGame")),
      makePrefabTextArrayBytes(sign.texts),
    );
    writePropTag(
      bw,
      "mForegroundColor",
      TN.Struct("LinearColor"),
      makeLinearColorBytes(hexToRgb01(sign.fgColor || "#ffffff")),
      { flags: 0x08 },
    );
    writePropTag(
      bw,
      "mBackgroundColor",
      TN.Struct("LinearColor"),
      makeLinearColorBytes(hexToRgb01(sign.bgColor || "#1f2937")),
      { flags: 0x08 },
    );
    writePropTag(
      bw,
      "mAuxilaryColor",
      TN.Struct("LinearColor"),
      makeLinearColorBytes(hexToRgb01(sign.auxColor || "#f59e0b")),
      { flags: 0x08 },
    );
    writePropTag(bw, "mEmissive", TN.Float, makeFloatBytes(sign.emissive ?? 1.0));
    writePropTag(bw, "mGlossiness", TN.Float, makeFloatBytes(sign.glossiness ?? 0.25));
  }

  if (isLight && act.light) {
    const lw = new BinWriter(96);
    if (act.light.color) {
      writePropTag(lw, "ColorSlotIndex", TN.Int, (() => { const iw = new BinWriter(4); iw.i32(act.light.colorSlot ?? 0); return iw.toUint8Array(); })());
    }
    writePropTag(lw, "Intensity", TN.Float, makeFloatBytes(act.light.intensity ?? 1.0));
    lw.fstr("None");
    writePropTag(bw, "mLightControlData", TN.Struct("LightControlData", "/Script/FactoryGame"), lw.toUint8Array());
  }

  // Customization + ColorSlot + BuiltWithRecipe
  const colorSlot = act.customization?.colorSlot ?? 0;
  if (colorSlot !== 255) {
    writePropTag(bw, "mColorSlot", TN.Byte, makeByteIntBytes(colorSlot & 0xff));
  }
  writePropTag(
    bw,
    "mCustomizationData",
    TN.Struct("FactoryCustomizationData", "/Script/FactoryGame"),
    makeCustomizationDataBytes(act.customization, catalog?.swatches),
  );

  const recipePath = decodeAssetToken(act.recipePath || "");
  if (recipePath) {
    writePropTag(bw, "mBuiltWithRecipe", TN.Object, makeObjRefBytes("", recipePath));
  }

  bw.fstr("None");

  // Actor trailing bytes
  if (isWire && act.wire && (act.wire.startComp || act.wire.endComp)) {
    bw.i32(0);
    bw.fstr("Persistent_Level");
    bw.fstr(act.wire.startComp || "");
    bw.fstr("Persistent_Level");
    bw.fstr(act.wire.endComp || "");
  } else if (isBelt || isLift) {
    bw.i32(0);
    bw.i32(0);
  } else {
    bw.i32(0);
  }

  return bw.toUint8Array();
}

function buildComponentBlob(compClassPath, connectedTo) {
  const bw = new BinWriter(192);
  bw.u8val(0); // bUseOverridable
  if (connectedTo) {
    writePropTag(bw, "mConnectedComponent", TN.Object, makeObjRefBytes("Persistent_Level", connectedTo));
  }
  bw.fstr("None");
  if (compClassPath.includes("FGFactoryConnectionComponent")) {
    bw.i32(0);
    bw.i32(0);
  } else {
    bw.i32(0);
  }
  return bw.toUint8Array();
}

export async function encodeSbp(blueprintModel, catalog = null) {
  const dims = blueprintModel.dims || [6, 6, 6];
  const actors = blueprintModel.actors || [];

  // Map actor ids -> deterministic UE path names so component links resolve cleanly
  const byId = new Map();
  const actorPaths = new Map();
  const usedCounts = new Map();

  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    byId.set(a.id, a);
    const cls = decodeAssetToken(a.classPath || a.encodedClassPath || "");
    const shortCls = (cls.split(".").pop() || "Buildable_C").replace(/[^A-Za-z0-9_]/g, "_");
    const n = (usedCounts.get(shortCls) || 0) + 1;
    usedCounts.set(shortCls, n);
    const uePath = a.pathName && !a.dirty
      ? a.pathName
      : `Persistent_Level:PersistentLevel.${shortCls}_BP_${2147000000 - i}`;
    actorPaths.set(a.id, uePath);
  }

  // Helper to resolve a port component path on an actor
  const resolvePortCompPath = (actorId, portName) => {
    const ap = actorPaths.get(actorId);
    if (!ap) return "";
    return `${ap}.${portName}`;
  };

  // Compute itemCosts & recipes from catalog if available
  const costTotals = new Map();
  const recipeSet = new Set();
  const catalogByClass = new Map();
  if (catalog?.buildables) {
    for (const b of catalog.buildables) {
      catalogByClass.set(decodeAssetToken(b.classPath), b);
    }
  }

  for (const a of actors) {
    const cls = decodeAssetToken(a.classPath || a.encodedClassPath || "");
    const catItem = catalogByClass.get(cls);
    const rPath = decodeAssetToken(a.recipePath || catItem?.recipePath || "");
    if (rPath) {
      a.recipePath = rPath;
      recipeSet.add(rPath);
    }
    if (catItem?.ingredients) {
      for (const ing of catItem.ingredients) {
        const ip = decodeAssetToken(ing.itemPath);
        costTotals.set(ip, (costTotals.get(ip) || 0) + (ing.amount || 0));
      }
    }
  }

  // Build TOC & Data streams
  const tocEntries = [];
  const dataBlobs = [];

  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    const cls = decodeAssetToken(a.classPath || a.encodedClassPath || "");
    const actorPath = actorPaths.get(a.id);

    // Determine connection components for belts, lifts, pipes, and linked machines
    const compList = [];
    const isBeltOrLift = cls.includes("ConveyorBelt") || cls.includes("ConveyorLift");
    const isPipe = cls.includes("Build_Pipeline") && !cls.includes("Support") && !cls.includes("Pump") && !cls.includes("Valve") && !cls.includes("Junction");

    if (isBeltOrLift) {
      const c0 = a.connections?.[0];
      const c1 = a.connections?.[1];
      compList.push({
        classPath: "/Script/FactoryGame.FGFactoryConnectionComponent",
        pathName: `${actorPath}.ConveyorAny0`,
        connectedTo: c0?.connectedActorId
          ? resolvePortCompPath(c0.connectedActorId, c0.connectedPortName || "ConveyorAny1")
          : (c0?.connectedTo || ""),
      });
      compList.push({
        classPath: "/Script/FactoryGame.FGFactoryConnectionComponent",
        pathName: `${actorPath}.ConveyorAny1`,
        connectedTo: c1?.connectedActorId
          ? resolvePortCompPath(c1.connectedActorId, c1.connectedPortName || "ConveyorAny0")
          : (c1?.connectedTo || ""),
      });
    } else if (isPipe) {
      const c0 = a.connections?.[0];
      const c1 = a.connections?.[1];
      compList.push({
        classPath: "/Script/FactoryGame.FGPipeConnectionComponent",
        pathName: `${actorPath}.PipelineConnection0`,
        connectedTo: c0?.connectedActorId
          ? resolvePortCompPath(c0.connectedActorId, c0.connectedPortName || "PipelineConnection1")
          : (c0?.connectedTo || ""),
      });
      compList.push({
        classPath: "/Script/FactoryGame.FGPipeConnectionComponent",
        pathName: `${actorPath}.PipelineConnection1`,
        connectedTo: c1?.connectedActorId
          ? resolvePortCompPath(c1.connectedActorId, c1.connectedPortName || "PipelineConnection0")
          : (c1?.connectedTo || ""),
      });
    } else if (Array.isArray(a.connections) && a.connections.length > 0) {
      for (const conn of a.connections) {
        if (!conn.compName) continue;
        const defaultCls = conn.type === "pipe"
          ? "/Script/FactoryGame.FGPipeConnectionComponent"
          : conn.type === "power"
            ? "/Script/FactoryGame.FGPowerConnectionComponent"
            : "/Script/FactoryGame.FGFactoryConnectionComponent";
        compList.push({
          classPath: conn.classPath || defaultCls,
          pathName: `${actorPath}.${conn.compName}`,
          connectedTo: conn.connectedActorId
            ? resolvePortCompPath(conn.connectedActorId, conn.connectedPortName || "ConveyorAny0")
            : (conn.connectedTo || ""),
        });
      }
    }

    // Resolve wire endpoints if connected by actorId
    if (cls.includes("PowerLine") && a.wire) {
      if (a.wire.startActorId) {
        a.wire.startComp = resolvePortCompPath(a.wire.startActorId, a.wire.startPortName || "PowerConnection");
      }
      if (a.wire.endActorId) {
        a.wire.endComp = resolvePortCompPath(a.wire.endActorId, a.wire.endPortName || "PowerConnection");
      }
    }

    const canReuseRaw = !a.dirty && a.rawBlob && a.rawBlob.byteLength > 0 && blueprintModel.saveVersion >= 53;
    const actorBlob = canReuseRaw
      ? a.rawBlob
      : buildActorPropertyBlob(a, actorPath, compList.map((c) => c.pathName), catalog);

    tocEntries.push({
      objType: 1,
      classPath: cls,
      levelName: "Persistent_Level",
      pathName: actorPath,
      flags: 8,
      quat: a.quat || [0, 0, 0, 1],
      pos: a.pos || [0, 0, 0],
      scale: a.scale || [1, 1, 1],
    });
    dataBlobs.push(actorBlob);

    for (const c of compList) {
      tocEntries.push({
        objType: 0,
        classPath: c.classPath,
        levelName: "Persistent_Level",
        pathName: c.pathName,
        flags: 8,
        outerPathName: actorPath,
      });
      dataBlobs.push(buildComponentBlob(c.classPath, c.connectedTo));
    }
  }

  // Assemble TOC blob
  const tocW = new BinWriter(tocEntries.length * 160 + 16);
  tocW.i32(tocEntries.length);
  for (const h of tocEntries) {
    tocW.i32(h.objType);
    tocW.fstr(h.classPath);
    tocW.fstr(h.levelName);
    tocW.fstr(h.pathName);
    tocW.u32(h.flags);
    if (h.objType === 1) {
      tocW.i32(1);
      tocW.f32(h.quat[0]); tocW.f32(h.quat[1]); tocW.f32(h.quat[2]); tocW.f32(h.quat[3]);
      tocW.f32(h.pos[0]); tocW.f32(h.pos[1]); tocW.f32(h.pos[2]);
      tocW.f32(h.scale[0]); tocW.f32(h.scale[1]); tocW.f32(h.scale[2]);
      tocW.i32(0);
    } else {
      tocW.fstr(h.outerPathName);
    }
  }
  const tocBytes = tocW.toUint8Array();

  // Assemble Data blob
  const dataSizeEstimate = dataBlobs.reduce((acc, b) => acc + 4 + b.byteLength, 16);
  const dataW = new BinWriter(dataSizeEstimate);
  dataW.i32(dataBlobs.length);
  for (const b of dataBlobs) {
    dataW.i32(b.byteLength);
    dataW.bytes(b);
  }
  const dataBytes = dataW.toUint8Array();

  // Assemble uncompressed body
  const bodyW = new BinWriter(16 + tocBytes.byteLength + dataBytes.byteLength);
  const totalBodyLen = 4 + tocBytes.byteLength + 4 + dataBytes.byteLength;
  bodyW.i32(totalBodyLen);
  bodyW.i32(tocBytes.byteLength);
  bodyW.bytes(tocBytes);
  bodyW.i32(dataBytes.byteLength);
  bodyW.bytes(dataBytes);
  const bodyBytes = bodyW.toUint8Array();

  // Assemble Header + FSaveObjectVersionData
  const hdrW = new BinWriter(2048);
  hdrW.i32(2); // headerVersion
  hdrW.i32(60); // saveVersion (1.2)
  hdrW.i32(520140); // buildVersion
  hdrW.i32(dims[0] | 0);
  hdrW.i32(dims[1] | 0);
  hdrW.i32(dims[2] | 0);

  const costs = costTotals.size > 0
    ? [...costTotals.entries()].map(([itemPath, amount]) => ({ level: "", itemPath, amount }))
    : (blueprintModel.itemCosts || []);
  hdrW.i32(costs.length);
  for (const c of costs) {
    hdrW.fstr(c.level || "");
    hdrW.fstr(decodeAssetToken(c.itemPath));
    hdrW.i32(c.amount | 0);
  }

  const recipes = recipeSet.size > 0
    ? [...recipeSet].map((rp) => ({ level: "", recipePath: rp }))
    : (blueprintModel.recipes || []);
  hdrW.i32(recipes.length);
  for (const rp of recipes) {
    hdrW.fstr(rp.level || "");
    hdrW.fstr(decodeAssetToken(rp.recipePath));
  }

  if (blueprintModel.versionDataBytes && blueprintModel.saveVersion >= 53) {
    hdrW.bytes(blueprintModel.versionDataBytes);
  } else {
    hdrW.i32(0); // ver
    hdrW.i32(522); // ue4Ver
    hdrW.i32(1017); // ue5Ver
    hdrW.i32(3); // licenseeVer
    hdrW.u16(5); hdrW.u16(6); hdrW.u16(1); hdrW.u32(2148006983);
    hdrW.fstr("++FactoryGame+rel-main-1.2.6");
    hdrW.i32(DEFAULT_CUSTOM_VERSIONS.length);
    for (const cv of DEFAULT_CUSTOM_VERSIONS) {
      hdrW.bytes(hexToBytes(cv.hex));
      hdrW.i32(cv.ver);
    }
  }

  // Compress body into 131,072-byte RFC1950 zlib chunks
  const chunkSlices = [];
  for (let off = 0; off < bodyBytes.byteLength; off += MAX_CHUNK_UNCOMP) {
    const slice = bodyBytes.subarray(off, Math.min(bodyBytes.byteLength, off + MAX_CHUNK_UNCOMP));
    const comp = await zlibDeflate(slice);
    chunkSlices.push({ uncompLen: slice.byteLength, comp });
  }
  if (chunkSlices.length === 0) {
    const emptyComp = await zlibDeflate(new Uint8Array(0));
    chunkSlices.push({ uncompLen: 0, comp: emptyComp });
  }

  const totalCompSize = chunkSlices.reduce((a, s) => a + 49 + s.comp.byteLength, 0);
  const outW = new BinWriter(hdrW.len + totalCompSize);
  outW.bytes(hdrW.toUint8Array());
  for (const ch of chunkSlices) {
    outW.u32(CHUNK_MAGIC_LO);
    outW.u32(CHUNK_MAGIC_HI);
    outW.u64Num(MAX_CHUNK_UNCOMP);
    outW.u8val(3); // Zlib
    outW.u64Num(ch.comp.byteLength);
    outW.u64Num(ch.uncompLen);
    outW.u64Num(ch.comp.byteLength);
    outW.u64Num(ch.uncompLen);
    outW.bytes(ch.comp);
  }
  return outW.toUint8Array();
}
