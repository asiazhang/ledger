export interface QrMatrix {
  size: number;
  modules: boolean[][];
}

const EC_M_BLOCKS: ReadonlyArray<ReadonlyArray<number>> = [
  [],
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
  [30, 1, 50, 4, 51],
  [22, 6, 36, 2, 37],
  [22, 8, 37, 1, 38],
  [24, 4, 40, 5, 41],
  [24, 5, 41, 5, 42],
  [28, 7, 45, 3, 46],
  [28, 10, 46, 1, 47],
  [26, 9, 43, 4, 44],
  [26, 3, 44, 11, 45],
  [26, 3, 41, 13, 42],
  [26, 17, 42, 0, 0],
  [28, 17, 46, 0, 0],
  [28, 4, 47, 14, 48],
  [28, 6, 45, 14, 46],
  [28, 8, 47, 13, 48],
];

const ALIGNMENT_COORDS: ReadonlyArray<ReadonlyArray<number>> = [
  [],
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
  [6, 28, 50, 72, 94],
  [6, 26, 50, 74, 98],
  [6, 30, 54, 78, 102],
  [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j += 1) {
      rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
    }
  }
  return rem;
}

function encodeUtf8(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function totalDataBytes(version: number): number {
  const [, c1, d1, c2, d2] = EC_M_BLOCKS[version]!;
  return c1! * d1! + c2! * d2!;
}

function chooseVersion(byteLen: number): number {
  for (let v = 1; v < EC_M_BLOCKS.length; v += 1) {
    const countBits = v <= 9 ? 8 : 16;
    const totalBits = totalDataBytes(v) * 8;
    if (4 + countBits + byteLen * 8 <= totalBits) {
      return v;
    }
  }
  throw new Error("QR payload exceeds supported version capacity");
}

function buildDataCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const dataCap = totalDataBytes(version);
  const countBits = version <= 9 ? 8 : 16;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i]!, 8);
  }
  const capBits = dataCap * 8;
  const term = Math.min(4, capBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = new Uint8Array(dataCap);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | bits[i + j]!;
    }
    codewords[i >> 3] = byte;
  }
  const padBytes = [0xec, 0x11];
  let idx = bits.length >> 3;
  let padIdx = 0;
  while (idx < dataCap) {
    codewords[idx++] = padBytes[padIdx % 2]!;
    padIdx += 1;
  }
  return codewords;
}

function interleaveBlocks(data: Uint8Array, version: number): Uint8Array {
  const [ecPerBlock, c1, d1, c2, d2] = EC_M_BLOCKS[version]!;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < c1!; i += 1) {
    const block = data.slice(offset, offset + d1!);
    offset += d1!;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, ecPerBlock!));
  }
  for (let i = 0; i < c2!; i += 1) {
    const block = data.slice(offset, offset + d2!);
    offset += d2!;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, ecPerBlock!));
  }
  const maxDataLen = Math.max(d1!, d2!);
  const total = data.length + (c1! + c2!) * ecPerBlock!;
  const result = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) result[pos++] = block[i]!;
    }
  }
  for (let i = 0; i < ecPerBlock!; i += 1) {
    for (const block of ecBlocks) {
      result[pos++] = block[i]!;
    }
  }
  return result;
}

function bchRemainder(value: number, poly: number, degree: number): number {
  let v = value << degree;
  while (31 - Math.clz32(v) >= degree) {
    v ^= poly << (31 - Math.clz32(v) - degree);
  }
  return v;
}

function computeFormatBits(mask: number): number {
  const data = (0b00 << 3) | mask;
  const rem = bchRemainder(data, 0x537, 10);
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  const rem = bchRemainder(version, 0x1f25, 12);
  return (version << 12) | rem;
}

function createGrid(size: number): { modules: boolean[][]; reserved: boolean[][] } {
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  return { modules, reserved };
}

function placeFinder(
  modules: boolean[][],
  reserved: boolean[][],
  row: number,
  col: number,
  size: number,
): void {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      modules[rr]![cc] = inOuter && (onBorder || inCenter);
      reserved[rr]![cc] = true;
    }
  }
}

function placeAlignment(
  modules: boolean[][],
  reserved: boolean[][],
  centerR: number,
  centerC: number,
): void {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const dist = Math.max(Math.abs(r), Math.abs(c));
      modules[centerR + r]![centerC + c] = dist !== 1;
      reserved[centerR + r]![centerC + c] = true;
    }
  }
}

function setupFunctionPatterns(version: number): {
  size: number;
  modules: boolean[][];
  reserved: boolean[][];
} {
  const size = 17 + version * 4;
  const { modules, reserved } = createGrid(size);
  placeFinder(modules, reserved, 0, 0, size);
  placeFinder(modules, reserved, 0, size - 7, size);
  placeFinder(modules, reserved, size - 7, 0, size);

  const coords = ALIGNMENT_COORDS[version]!;
  for (let i = 0; i < coords.length; i += 1) {
    for (let j = 0; j < coords.length; j += 1) {
      const isTopLeft = i === 0 && j === 0;
      const isTopRight = i === 0 && j === coords.length - 1;
      const isBottomLeft = i === coords.length - 1 && j === 0;
      if (isTopLeft || isTopRight || isBottomLeft) continue;
      placeAlignment(modules, reserved, coords[i]!, coords[j]!);
    }
  }

  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    modules[6]![i] = dark;
    reserved[6]![i] = true;
    modules[i]![6] = dark;
    reserved[i]![6] = true;
  }

  modules[4 * version + 9]![8] = true;
  reserved[4 * version + 9]![8] = true;

  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8]![size - 1 - i] = true;
    reserved[size - 1 - i]![8] = true;
  }

  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((vBits >> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      modules[b]![a] = dark;
      reserved[b]![a] = true;
      modules[a]![b] = dark;
      reserved[a]![b] = true;
    }
  }

  return { size, modules, reserved };
}

function placeFormatBits(modules: boolean[][], size: number, mask: number): void {
  const fBits = computeFormatBits(mask);
  for (let i = 0; i < 15; i += 1) {
    const dark = ((fBits >> i) & 1) === 1;
    if (i < 6) {
      modules[i]![8] = dark;
    } else if (i < 8) {
      modules[i + 1]![8] = dark;
    } else {
      modules[size - 15 + i]![8] = dark;
    }
    if (i < 8) {
      modules[8]![size - i - 1] = dark;
    } else if (i < 9) {
      modules[8]![15 - i] = dark;
    } else {
      modules[8]![14 - i] = dark;
    }
  }
}

function placeData(
  modules: boolean[][],
  reserved: boolean[][],
  size: number,
  stream: Uint8Array,
): void {
  const totalBits = stream.length * 8;
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (reserved[row]![c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((stream[bitIdx >> 3]! >> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx += 1;
        }
        modules[row]![c] = dark;
      }
    }
    upward = !upward;
  }
}

function maskMatches(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyMask(
  base: boolean[][],
  reserved: boolean[][],
  size: number,
  mask: number,
): boolean[][] {
  const copy = base.map((row) => row.slice());
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!reserved[r]![c] && maskMatches(mask, r, c)) {
        copy[r]![c] = !copy[r]![c];
      }
    }
  }
  placeFormatBits(copy, size, mask);
  return copy;
}

function scorePenalty(modules: boolean[][], size: number): number {
  let penalty = 0;
  const checkLine = (isRow: boolean) => {
    for (let i = 0; i < size; i += 1) {
      let runVal = isRow ? modules[i]![0]! : modules[0]![i]!;
      let runLen = 1;
      for (let j = 1; j < size; j += 1) {
        const cur = isRow ? modules[i]![j]! : modules[j]![i]!;
        if (cur === runVal) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runVal = cur;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
  };
  checkLine(true);
  checkLine(false);

  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r]![c]!;
      if (modules[r]![c + 1] === v && modules[r + 1]![c] === v && modules[r + 1]![c + 1] === v) {
        penalty += 3;
      }
    }
  }

  const pattern1 = [true, false, true, true, true, false, true, false, false, false, false];
  const pattern2 = [false, false, false, false, true, false, true, true, true, false, true];
  const matchPattern = (get: (idx: number) => boolean, limit: number) => {
    for (let start = 0; start <= limit - 11; start += 1) {
      let m1 = true;
      let m2 = true;
      for (let k = 0; k < 11; k += 1) {
        const v = get(start + k);
        if (v !== pattern1[k]) m1 = false;
        if (v !== pattern2[k]) m2 = false;
        if (!m1 && !m2) break;
      }
      if (m1 || m2) penalty += 40;
    }
  };
  for (let i = 0; i < size; i += 1) {
    matchPattern((k) => modules[i]![k]!, size);
    matchPattern((k) => modules[k]![i]!, size);
  }

  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r]![c]) darkCount += 1;
    }
  }
  const percent = (darkCount * 100) / (size * size);
  const k = Math.floor(Math.abs(percent - 50) / 5);
  penalty += k * 10;
  return penalty;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = encodeUtf8(text);
  const version = chooseVersion(bytes.length);
  const data = buildDataCodewords(bytes, version);
  const stream = interleaveBlocks(data, version);
  const { size, modules, reserved } = setupFunctionPatterns(version);
  placeData(modules, reserved, size, stream);
  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestModules = modules;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(modules, reserved, size, mask);
    const penalty = scorePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  if (bestMask < 0) return { size, modules: bestModules };
  return { size, modules: bestModules };
}
