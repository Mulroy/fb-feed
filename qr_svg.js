// Zero-dependency ISO/IEC 18004 QR Code Generator (Byte Mode, EC Level L, Versions 1-20)
// Pure JS ES module — renders crisp single-path inline SVG completely offline.

// [totalDataCw, ecCwPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw]
const LEVEL_L_BLOCKS = [
  null,
  [19, 7, 1, 19, 0, 0],     // V1
  [34, 10, 1, 34, 0, 0],    // V2
  [55, 15, 1, 55, 0, 0],    // V3
  [80, 20, 1, 80, 0, 0],    // V4
  [108, 26, 1, 108, 0, 0],  // V5
  [136, 18, 2, 68, 0, 0],   // V6
  [156, 20, 2, 78, 0, 0],   // V7
  [194, 24, 2, 97, 0, 0],   // V8
  [232, 30, 2, 116, 0, 0],  // V9
  [274, 18, 2, 68, 2, 69],  // V10
  [324, 20, 4, 81, 0, 0],   // V11
  [370, 24, 2, 92, 2, 93],  // V12
  [428, 26, 4, 107, 0, 0],  // V13
  [461, 30, 3, 115, 1, 116],// V14
  [523, 22, 5, 87, 1, 88],  // V15
  [589, 24, 5, 98, 1, 99],  // V16
  [647, 28, 1, 107, 5, 108],// V17
  [721, 30, 5, 120, 1, 121],// V18
  [795, 28, 3, 113, 4, 114],// V19
  [861, 28, 3, 107, 5, 108],// V20
];

const ALIGN_COORDS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
];

// BCH(15,5) format strings for Level L (ecBits=01), masks 0..7, masked with 0x5412
const FORMAT_INFO_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function pickVersion(byteLen) {
  for (let v = 1; v <= 20; v++) {
    const countBits = v <= 9 ? 8 : 16;
    const totalBits = 4 + countBits + byteLen * 8;
    const capBytes = LEVEL_L_BLOCKS[v][0];
    if (totalBits <= capBytes * 8) return v;
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 858 bytes for V20-L)`);
}

function buildCodewords(bytes, version) {
  const [totalDataCw, ecCwPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw] = LEVEL_L_BLOCKS[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode indicator (0100) + length
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const capBits = totalDataCw * 8;
  const termLen = Math.min(4, capBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = new Uint8Array(totalDataCw);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i * 8 + b];
    dataCw[i] = val;
  }
  for (let i = byteCount; i < totalDataCw; i++) {
    dataCw[i] = (i - byteCount) % 2 === 0 ? 0xec : 0x11;
  }

  // Split into blocks & compute RS EC
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < g1Blocks; i++) {
    const slice = dataCw.subarray(offset, offset + g1DataCw);
    blocks.push({ data: slice, ec: rsRemainder(slice, ecCwPerBlock) });
    offset += g1DataCw;
  }
  for (let i = 0; i < g2Blocks; i++) {
    const slice = dataCw.subarray(offset, offset + g2DataCw);
    blocks.push({ data: slice, ec: rsRemainder(slice, ecCwPerBlock) });
    offset += g2DataCw;
  }

  // Interleave data codewords, then EC codewords
  const maxDataLen = Math.max(g1DataCw, g2DataCw);
  const out = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.data.length) out.push(blk.data[i]);
    }
  }
  for (let i = 0; i < ecCwPerBlock; i++) {
    for (const blk of blocks) out.push(blk.ec[i]);
  }
  return out;
}

function versionInfoBits(version) {
  let d = version << 12;
  const gen = 0x1f25;
  for (let i = 5; i >= 0; i--) {
    if (d & (1 << (i + 12))) d ^= gen << i;
  }
  return (version << 12) | d;
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function computePenalty(mat, size) {
  let penalty = 0;

  // Rule 1: Runs of >= 5 identical modules in rows & columns
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (mat[r * size + c] === mat[r * size + c - 1]) {
        run++;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (mat[r * size + c] === mat[(r - 1) * size + c]) {
        run++;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mat[r * size + c];
      if (
        v === mat[r * size + c + 1] &&
        v === mat[(r + 1) * size + c] &&
        v === mat[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let r = 0; r < size; r++) {
    const rowOff = r * size;
    for (let c = 0; c <= size - 11; c++) {
      let m1 = true, m2 = true;
      for (let k = 0; k < 11; k++) {
        const val = mat[rowOff + c + k];
        if (val !== p1[k]) m1 = false;
        if (val !== p2[k]) m2 = false;
        if (!m1 && !m2) break;
      }
      if (m1 || m2) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      let m1 = true, m2 = true;
      for (let k = 0; k < 11; k++) {
        const val = mat[(r + k) * size + c];
        if (val !== p1[k]) m1 = false;
        if (val !== p2[k]) m2 = false;
        if (!m1 && !m2) break;
      }
      if (m1 || m2) penalty += 40;
    }
  }

  // Rule 4: Dark module balance around 50%
  let dark = 0;
  for (let i = 0; i < mat.length; i++) if (mat[i]) dark++;
  const pct = (dark * 100) / mat.length;
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return penalty;
}

function writeFormatInfo(mat, size, mask) {
  const bits = FORMAT_INFO_L[mask];
  const bitAt = (i) => (bits >>> i) & 1;

  // Around top-left finder
  for (let i = 0; i <= 5; i++) mat[8 * size + i] = bitAt(14 - i);
  mat[8 * size + 7] = bitAt(8);
  mat[8 * size + 8] = bitAt(7);
  mat[7 * size + 8] = bitAt(6);
  for (let i = 0; i <= 5; i++) mat[(5 - i) * size + 8] = bitAt(5 - i);

  // Bottom-left vertical + top-right horizontal
  for (let i = 0; i < 7; i++) mat[(size - 1 - i) * size + 8] = bitAt(14 - i);
  for (let i = 0; i < 8; i++) mat[8 * size + (size - 8 + i)] = bitAt(7 - i);
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  const version = pickVersion(bytes.length);
  const size = 17 + 4 * version;
  const codewords = buildCodewords(bytes, version);

  const base = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);

  const setFn = (r, c, val) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = val ? 1 : 0;
    reserved[r * size + c] = 1;
  };

  // Finder patterns + separators
  const placeFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (isBorder || isInner));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!reserved[6 * size + i]) setFn(6, i, i % 2 === 0);
    if (!reserved[i * size + 6]) setFn(i, 6, i % 2 === 0);
  }

  // Dark module
  setFn(4 * version + 9, 8, 1);

  // Alignment patterns (skip corners occupied by finders)
  const coords = ALIGN_COORDS[version];
  for (const ar of coords) {
    for (const ac of coords) {
      if (
        (ar <= 8 && ac <= 8) ||
        (ar <= 8 && ac >= size - 8) ||
        (ar >= size - 8 && ac <= 8)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Reserve format info areas
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8 * size + i] = 1;
      reserved[i * size + 8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8 * size + (size - 8 + i)] = 1;
    if (i < 7) reserved[(size - 1 - i) * size + 8] = 1;
  }

  // Version info for V7+
  if (version >= 7) {
    const vBits = versionInfoBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = i % 3;
      setFn(a, size - 11 + b, bit);
      setFn(size - 11 + b, a, bit);
    }
  }

  // Place data bits in standard 2-column zig-zag skipping column 6
  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = rightCol - dx;
        const idx = r * size + c;
        if (reserved[idx]) continue;
        if (bitIdx < totalBits) {
          const cw = codewords[bitIdx >>> 3];
          base[idx] = (cw >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        } else {
          base[idx] = 0;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 mask patterns and select lowest penalty
  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestMat = null;
  for (let m = 0; m < 8; m++) {
    const candidate = new Uint8Array(base);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (!reserved[idx] && maskCondition(m, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, size, m);
    const pen = computePenalty(candidate, size);
    if (pen < bestPenalty) {
      bestPenalty = pen;
      bestMask = m;
      bestMat = candidate;
    }
  }

  return { version, size, mask: bestMask, modules: bestMat };
}

export function renderQrSvg(text, { size = 188, quiet = 4, dark = "#0f172a", light = "#ffffff" } = {}) {
  const qr = encodeQrMatrix(text);
  const full = qr.size + quiet * 2;
  const parts = [];
  for (let r = 0; r < qr.size; r++) {
    let runStart = -1;
    for (let c = 0; c <= qr.size; c++) {
      const isDark = c < qr.size && qr.modules[r * qr.size + c] === 1;
      if (isDark && runStart < 0) {
        runStart = c;
      } else if (!isDark && runStart >= 0) {
        const len = c - runStart;
        parts.push(`M${runStart + quiet},${r + quiet}h${len}v1h-${len}z`);
        runStart = -1;
      }
    }
  }
  const d = parts.join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${full}" height="${full}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`;
}
