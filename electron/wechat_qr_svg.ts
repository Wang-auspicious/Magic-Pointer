// Pure TypeScript ISO/IEC 18004 Byte-mode QR Code SVG encoder (EC Level M, V1–V10).

interface QrVersionSpec {
  version: number;
  dataCodewords: number;
  ecPerBlock: number;
  group1Blocks: number;
  group1Data: number;
  group2Blocks: number;
  group2Data: number;
  alignment: number[];
}

const QR_M_SPECS: QrVersionSpec[] = [
  {version: 1, dataCodewords: 16, ecPerBlock: 10, group1Blocks: 1, group1Data: 16, group2Blocks: 0, group2Data: 0, alignment: []},
  {version: 2, dataCodewords: 28, ecPerBlock: 16, group1Blocks: 1, group1Data: 28, group2Blocks: 0, group2Data: 0, alignment: [6, 18]},
  {version: 3, dataCodewords: 44, ecPerBlock: 26, group1Blocks: 1, group1Data: 44, group2Blocks: 0, group2Data: 0, alignment: [6, 22]},
  {version: 4, dataCodewords: 64, ecPerBlock: 18, group1Blocks: 2, group1Data: 32, group2Blocks: 0, group2Data: 0, alignment: [6, 26]},
  {version: 5, dataCodewords: 86, ecPerBlock: 24, group1Blocks: 2, group1Data: 43, group2Blocks: 0, group2Data: 0, alignment: [6, 30]},
  {version: 6, dataCodewords: 108, ecPerBlock: 16, group1Blocks: 4, group1Data: 27, group2Blocks: 0, group2Data: 0, alignment: [6, 34]},
  {version: 7, dataCodewords: 124, ecPerBlock: 18, group1Blocks: 4, group1Data: 31, group2Blocks: 0, group2Data: 0, alignment: [6, 22, 38]},
  {version: 8, dataCodewords: 154, ecPerBlock: 22, group1Blocks: 2, group1Data: 38, group2Blocks: 2, group2Data: 39, alignment: [6, 24, 42]},
  {version: 9, dataCodewords: 182, ecPerBlock: 22, group1Blocks: 3, group1Data: 36, group2Blocks: 2, group2Data: 37, alignment: [6, 26, 46]},
  {version: 10, dataCodewords: 216, ecPerBlock: 26, group1Blocks: 4, group1Data: 43, group2Blocks: 1, group2Data: 44, alignment: [6, 28, 50]},
];

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function reedSolomonDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

function selectSpec(byteLength: number): QrVersionSpec {
  for (const spec of QR_M_SPECS) {
    const countBits = spec.version >= 10 ? 16 : 8;
    const totalBits = 4 + countBits + byteLength * 8;
    if (totalBits <= spec.dataCodewords * 8) {
      return spec;
    }
  }
  throw new Error(`QR payload too long (${byteLength} bytes).`);
}

function encodeCodewords(payload: Uint8Array, spec: QrVersionSpec): number[] {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, spec.version >= 10 ? 16 : 8);
  for (const b of payload) {
    pushBits(b, 8);
  }
  const capacityBits = spec.dataCodewords * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminatorLen);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) {
      byte = (byte << 1) | bits[i + j];
    }
    dataBytes.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataBytes.length < spec.dataCodewords) {
    dataBytes.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  const blocks: Uint8Array[] = [];
  const ecs: Uint8Array[] = [];
  const divisor = reedSolomonDivisor(spec.ecPerBlock);
  let offset = 0;
  const totalBlocks = spec.group1Blocks + spec.group2Blocks;
  for (let b = 0; b < totalBlocks; b++) {
    const len = b < spec.group1Blocks ? spec.group1Data : spec.group2Data;
    const block = Uint8Array.from(dataBytes.slice(offset, offset + len));
    offset += len;
    blocks.push(block);
    ecs.push(reedSolomonRemainder(block, divisor));
  }

  const interleaved: number[] = [];
  const maxDataLen = Math.max(spec.group1Data, spec.group2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of blocks) {
      if (i < block.length) {
        interleaved.push(block[i]);
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecs) {
      interleaved.push(ec[i]);
    }
  }
  return interleaved;
}

function drawFinder(
  modules: boolean[][],
  isFunction: boolean[][],
  row: number,
  col: number,
): void {
  const size = modules.length;
  for (let dy = -1; dy <= 7; dy++) {
    for (let dx = -1; dx <= 7; dx++) {
      const r = row + dy;
      const c = col + dx;
      if (r < 0 || r >= size || c < 0 || c >= size) {
        continue;
      }
      const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      const dark = dist !== 2 && dist !== 4;
      modules[r][c] = dark;
      isFunction[r][c] = true;
    }
  }
}

function drawAlignment(
  modules: boolean[][],
  isFunction: boolean[][],
  row: number,
  col: number,
): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      modules[row + dy][col + dx] = dist !== 1;
      isFunction[row + dy][col + dx] = true;
    }
  }
}

function drawFormatBits(
  modules: boolean[][],
  isFunction: boolean[][],
  mask: number,
): void {
  const size = modules.length;
  // EC Level M (0b00) << 3 | mask
  const data = mask & 0x7;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  function writeBit(row: number, column: number, index: number): void {
    modules[row][column] = ((bits >>> index) & 1) !== 0;
    isFunction[row][column] = true;
  }
  for (let i = 0; i <= 5; i++) {
    writeBit(i, 8, i);
  }
  writeBit(7, 8, 6);
  writeBit(8, 8, 7);
  writeBit(8, 7, 8);
  for (let i = 9; i < 15; i++) {
    writeBit(8, 14 - i, i);
  }

  for (let i = 0; i < 8; i++) {
    writeBit(8, size - 1 - i, i);
  }
  for (let i = 8; i < 15; i++) {
    writeBit(size - 15 + i, 8, i);
  }
  modules[size - 8][8] = true;
  isFunction[size - 8][8] = true;
}

function drawVersionBits(
  modules: boolean[][],
  isFunction: boolean[][],
  version: number,
): void {
  if (version < 7) {
    return;
  }
  const size = modules.length;
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    modules[a][b] = dark;
    isFunction[a][b] = true;
    modules[b][a] = dark;
    isFunction[b][a] = true;
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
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

function penaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;

  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) {
          score += runLen - 2;
        }
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) {
      score += runLen - 2;
    }
  }

  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) {
          score += runLen - 2;
        }
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) {
      score += runLen - 2;
    }
  }

  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        score += 3;
      }
    }
  }

  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        darkCount++;
      }
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  score += k * 10;
  return score;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const payload = new TextEncoder().encode(text);
  const spec = selectSpec(payload.length);
  const codewords = encodeCodewords(payload, spec);
  const size = spec.version * 4 + 17;

  const baseModules: boolean[][] = Array.from({length: size}, () =>
    Array<boolean>(size).fill(false),
  );
  const isFunction: boolean[][] = Array.from({length: size}, () =>
    Array<boolean>(size).fill(false),
  );

  for (let i = 0; i < size; i++) {
    const dark = i % 2 === 0;
    baseModules[6][i] = dark;
    isFunction[6][i] = true;
    baseModules[i][6] = dark;
    isFunction[i][6] = true;
  }

  drawFinder(baseModules, isFunction, 0, 0);
  drawFinder(baseModules, isFunction, 0, size - 7);
  drawFinder(baseModules, isFunction, size - 7, 0);

  const centers = spec.alignment;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue;
      }
      drawAlignment(baseModules, isFunction, centers[i], centers[j]);
    }
  }

  drawFormatBits(baseModules, isFunction, 0);
  drawVersionBits(baseModules, isFunction, spec.version);

  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row][col] && bitIndex < codewords.length * 8) {
          baseModules[row][col] =
            ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex++;
        }
      }
    }
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestMatrix = baseModules;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) =>
        isFunction[r][c] ? val : val !== maskBit(mask, r, c),
      ),
    );
    drawFormatBits(candidate, isFunction, mask);
    const score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }
  void bestMask;
  return bestMatrix;
}

export function renderQrSvgDataUrl(text: string): string {
  const matrix = encodeQrMatrix(text);
  const quiet = 4;
  const dim = matrix.length + quiet * 2;
  const parts: string[] = [];
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r][c]) {
        parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${parts.join('')}" fill="#111111"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
