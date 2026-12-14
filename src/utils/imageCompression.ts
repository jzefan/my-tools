export type ImageFormat = 'jpg' | 'png';

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function getImageFormat(filename: string): ImageFormat | null {
  if (/\.jpe?g$/i.test(filename)) return 'jpg';
  if (/\.png$/i.test(filename)) return 'png';
  return null;
}

async function checkImage(source: Blob, format: ImageFormat): Promise<void> {
  const signature = new Uint8Array(await source.slice(0, 8).arrayBuffer());
  if (format === 'jpg' && signature[0] === 255 && signature[1] === 216 && signature[2] === 255) return;
  if (format !== 'png' || !PNG_SIGNATURE.every((byte, i) => byte === signature[i])) {
    throw new Error('图片格式与扩展名不符，或文件已损坏');
  }

  // APNG declares its animation before the first image data chunk.
  const decoder = new TextDecoder();
  for (let offset = PNG_SIGNATURE.length; offset + 12 <= source.size;) {
    const header = await source.slice(offset, offset + 8).arrayBuffer();
    const length = new DataView(header).getUint32(0);
    const type = decoder.decode(new Uint8Array(header, 4));
    if (type === 'acTL') throw new Error('暂不支持动态 PNG');
    if (type === 'IDAT') return;
    offset += length + 12;
  }
  throw new Error('PNG 文件已损坏');
}

export async function compressImage(
  source: File,
  format: ImageFormat,
  quality: number,
  maxEdge: number,
): Promise<CompressedImage> {
  await checkImage(source, format);
  const image = await createImageBitmap(source, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('无法读取图片');
  });
  const canvas = document.createElement('canvas');
  try {
    const scale = maxEdge ? Math.min(1, maxEdge / Math.max(image.width, image.height)) : 1;
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建图片画布');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);

    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((output) => {
        if (output?.size && output.type === mime) resolve(output);
        else reject(new Error('无法生成图片，请试试缩小最长边'));
      }, mime, quality / 100);
    });
    return { blob, width, height };
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}
