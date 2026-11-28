export interface RgbaColor {
  r: number;
  g: number;
  b: number;
}

export interface ClearedSeal {
  pixels: Uint8ClampedArray;
  changed: boolean;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function median(hist: Uint32Array, count: number): number {
  const mid = Math.floor((count - 1) / 2);
  let seen = 0;
  for (let value = 0; value < hist.length; value += 1) {
    seen += hist[value];
    if (seen > mid) return value;
  }
  return 0;
}

function paperLike(r: number, g: number, b: number, a: number): boolean {
  if (a < 220) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  return luma >= 188 && max - min <= 34;
}

function paperBackground(data: Uint8ClampedArray, width: number, height: number): RgbaColor | null {
  const total = width * height;
  if (!total) return null;
  const red = new Uint32Array(256);
  const green = new Uint32Array(256);
  const blue = new Uint32Array(256);
  let paper = 0;
  let clearEdge = 0;
  let edge = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const r = data[index];
      const g = data[index + 1];
      const b = data[index + 2];
      const a = data[index + 3];
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        edge += 1;
        if (a < 16) clearEdge += 1;
      }
      if (!paperLike(r, g, b, a)) continue;
      paper += 1;
      red[r] += 1;
      green[g] += 1;
      blue[b] += 1;
    }
  }
  const ratio = paper / total;
  if (edge > 0 && clearEdge / edge >= 0.65 && ratio < 0.04) return null;
  if (paper === 0 || ratio < 0.012) return null;
  return { r: median(red, paper), g: median(green, paper), b: median(blue, paper) };
}

function clearPixel(r: number, g: number, b: number, a: number, paper: RgbaColor): RgbaColor & { a: number } {
  if (a === 0) return { r, g, b, a: 0 };
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const distance = Math.hypot(r - paper.r, g - paper.g, b - paper.b);
  if (distance <= 32 || (max - min <= 28 && luma >= 206)) return { r: 0, g: 0, b: 0, a: 0 };
  let alpha = Math.round((255 - min) * (a / 255));
  if (alpha < 24) return { r: 0, g: 0, b: 0, a: 0 };
  const span = 255 - min;
  return {
    r: clampByte(((r - min) * 255) / span),
    g: clampByte(((g - min) * 255) / span),
    b: clampByte(((b - min) * 255) / span),
    a: alpha,
  };
}

export function clearSealBackground(source: Uint8ClampedArray, width: number, height: number): ClearedSeal {
  const paper = paperBackground(source, width, height);
  if (!paper) return { pixels: source, changed: false };
  const pixels = new Uint8ClampedArray(source);
  let changed = false;
  for (let index = 0; index < pixels.length; index += 4) {
    const next = clearPixel(pixels[index], pixels[index + 1], pixels[index + 2], pixels[index + 3], paper);
    if (next.r !== pixels[index] || next.g !== pixels[index + 1] || next.b !== pixels[index + 2] || next.a !== pixels[index + 3]) {
      changed = true;
    }
    pixels[index] = next.r;
    pixels[index + 1] = next.g;
    pixels[index + 2] = next.b;
    pixels[index + 3] = next.a;
  }
  return changed ? { pixels, changed } : { pixels: source, changed: false };
}
