import {
  PDFDocument,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
} from 'pdf-lib';
import JSZip from 'jszip';

export interface SealMark {
  id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  imageId: string;
}

export interface PageBox {
  viewBox: [number, number, number, number];
  rotation: number;
  userUnit?: number;
}

export interface PageTwips {
  w: number;
  h: number;
}

const EMU_PER_TWIP = 635;

export function cssLengthToTwips(value: string): number | null {
  const match = /^([\d.]+)(pt|px|in|cm|mm)$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  if (match[2] === 'pt') return Math.round(amount * 20);
  if (match[2] === 'px') return Math.round(amount * 15);
  if (match[2] === 'in') return Math.round(amount * 1440);
  if (match[2] === 'cm') return Math.round((amount / 2.54) * 1440);
  if (match[2] === 'mm') return Math.round((amount / 25.4) * 1440);
  return null;
}

export function sealMatrix(box: PageBox, seal: Pick<SealMark, 'x' | 'y' | 'w' | 'h'>) {
  const viewport = viewportSize(box);
  const left = seal.x * viewport.width;
  const top = seal.y * viewport.height;
  const width = seal.w * viewport.width;
  const height = seal.h * viewport.height;
  const [x0, y0] = viewportToPdf(box, left, top + height);
  const [x1, y1] = viewportToPdf(box, left + width, top + height);
  const [x2, y2] = viewportToPdf(box, left, top);
  return { a: x1 - x0, b: y1 - y0, c: x2 - x0, d: y2 - y0, e: x0, f: y0 };
}

export async function stampPdf(
  pdfBytes: Uint8Array,
  seals: SealMark[],
  images: Map<string, Uint8Array>,
  pages?: Map<number, PageBox>,
): Promise<Uint8Array> {
  if (!seals.length) return pdfBytes;
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(pdfBytes);
  } catch {
    throw new Error('无法打开该 PDF');
  }
  const embedded = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  for (const seal of seals) {
    const page = pdf.getPages()[seal.page - 1];
    const png = images.get(seal.imageId);
    if (!page || !png || seal.w <= 0 || seal.h <= 0) continue;
    let image = embedded.get(seal.imageId);
    if (!image) {
      image = await pdf.embedPng(png);
      embedded.set(seal.imageId, image);
    }
    const box = pages?.get(seal.page) ?? boxFromPage(page);
    const matrix = sealMatrix(box, seal);
    const key = page.node.newXObject('Seal', image.ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f),
      drawObject(key),
      popGraphicsState(),
    );
  }
  return pdf.save();
}

export async function addPngPage(
  pdf: PDFDocument,
  png: Uint8Array,
  widthPt: number,
  heightPt: number,
) {
  if (!(widthPt > 0) || !(heightPt > 0)) throw new Error('页面尺寸无效');
  const image = await pdf.embedPng(png);
  const page = pdf.addPage([widthPt, heightPt]);
  page.drawImage(image, { x: 0, y: 0, width: widthPt, height: heightPt });
}

export async function stampDocx(
  docxBytes: Uint8Array,
  seals: SealMark[],
  images: Map<string, Uint8Array>,
  pageSizes?: Map<number, PageTwips>,
): Promise<Uint8Array> {
  if (!seals.length) return docxBytes;
  const zip = await JSZip.loadAsync(docxBytes);
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) throw new Error('无法打开该 Word');
  let xml = await documentFile.async('string');
  xml = ensureDrawingNamespaces(xml);
  const fallback = readPageTwips(xml);
  const body = bodyRange(xml);
  if (!body) throw new Error('无法打开该 Word');
  const blocks = topLevelBlocks(xml.slice(body.start, body.end));
  if (!blocks.length) throw new Error('文档没有可盖章的页面');
  const pages = assignBlockPages(blocks);
  const usedImages = new Map<string, { id: string; bytes: Uint8Array }>();
  let nextDocPr = maxNumericAttr(xml, /<wp:docPr\b[^>]*\bid="(\d+)"/g) + 1;
  let nextRel = maxNumericAttr(await readText(zip, 'word/_rels/document.xml.rels'), /Id="rId(\d+)"/g) + 1;

  const insertions = new Map<number, string>();
  for (const seal of seals) {
    const png = images.get(seal.imageId);
    if (!png || seal.w <= 0 || seal.h <= 0) continue;
    let stored = usedImages.get(seal.imageId);
    if (!stored) {
      const id = `rId${nextRel++}`;
      stored = { id, bytes: png };
      usedImages.set(seal.imageId, stored);
      zip.file(`word/media/seal-${stored.id}.png`, png);
    }
    const size = pageSizes?.get(seal.page) ?? fallback;
    const blockIndex = blockIndexForPage(blocks, pages, seal.page);
    const drawing = drawingRun(stored.id, nextDocPr++, size, seal);
    insertions.set(blockIndex, (insertions.get(blockIndex) ?? '') + drawing);
  }

  const rebuilt = blocks.map((block, index) => {
    const extra = insertions.get(index);
    if (!extra) return block;
    if (block.startsWith('<w:p')) return insertIntoParagraph(block, extra);
    return `<w:p>${extra}</w:p>${block}`;
  }).join('');
  xml = xml.slice(0, body.start) + rebuilt + xml.slice(body.end);
  zip.file('word/document.xml', xml);
  await addImageRelationships(zip, [...usedImages.values()]);
  await ensurePngContentType(zip);
  return zip.generateAsync({ type: 'uint8array' });
}

export function assignBlockPages(blocks: string[]): number[] {
  let page = 1;
  const pages: number[] = [];
  for (const block of blocks) {
    const breaks = countPageBreaks(block);
    const startsOnNext = START_BREAK.test(block);
    if (startsOnNext) page += 1;
    pages.push(page);
    const extra = startsOnNext ? breaks - 1 : breaks;
    if (extra > 0) page += extra;
  }
  return pages;
}

function viewportSize(box: PageBox) {
  const transform = viewportTransform(box);
  return { width: transform.width, height: transform.height };
}

function viewportToPdf(box: PageBox, x: number, y: number): [number, number] {
  const m = viewportTransform(box).transform;
  const determinant = m[0] * m[3] - m[1] * m[2];
  return [
    (x * m[3] - y * m[2] + m[2] * m[5] - m[4] * m[3]) / determinant,
    (-x * m[1] + y * m[0] + m[4] * m[1] - m[5] * m[0]) / determinant,
  ];
}

function viewportTransform(box: PageBox) {
  const viewBox = box.viewBox;
  let scale = box.userUnit && box.userUnit > 0 ? box.userUnit : 1;
  let rotation = ((box.rotation % 360) + 360) % 360;
  const centerX = (viewBox[2] + viewBox[0]) / 2;
  const centerY = (viewBox[3] + viewBox[1]) / 2;
  let rotateA = 1;
  let rotateB = 0;
  let rotateC = 0;
  let rotateD = -1;
  if (rotation === 90) {
    rotateA = 0; rotateB = 1; rotateC = 1; rotateD = 0;
  } else if (rotation === 180) {
    rotateA = -1; rotateB = 0; rotateC = 0; rotateD = 1;
  } else if (rotation === 270) {
    rotateA = 0; rotateB = -1; rotateC = -1; rotateD = 0;
  } else if (rotation !== 0) {
    rotation = 0;
  }
  const width = (rotateA === 0 ? viewBox[3] - viewBox[1] : viewBox[2] - viewBox[0]) * scale;
  const height = (rotateA === 0 ? viewBox[2] - viewBox[0] : viewBox[3] - viewBox[1]) * scale;
  const offsetCanvasX = Math.abs((rotateA === 0 ? centerY - viewBox[1] : centerX - viewBox[0])) * scale;
  const offsetCanvasY = Math.abs((rotateA === 0 ? centerX - viewBox[0] : centerY - viewBox[1])) * scale;
  return {
    width,
    height,
    transform: [
      rotateA * scale,
      rotateB * scale,
      rotateC * scale,
      rotateD * scale,
      offsetCanvasX - rotateA * scale * centerX - rotateC * scale * centerY,
      offsetCanvasY - rotateB * scale * centerX - rotateD * scale * centerY,
    ],
  };
}

function boxFromPage(page: PDFPage): PageBox {
  const crop = page.getCropBox();
  const angle = page.getRotation().angle;
  return {
    viewBox: [crop.x, crop.y, crop.x + crop.width, crop.y + crop.height],
    rotation: ((angle % 360) + 360) % 360,
  };
}

const START_BREAK = /^<w:p\b[^>]*>\s*(?:<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>\s*)?<w:r\b[^>]*>\s*(?:<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>\s*)?(?:<w:lastRenderedPageBreak\s*\/>|<w:br\b[^>]*\bw:type=["']page["'][^>]*\/?>)/;

function pageBreakPattern(): RegExp {
  return /<w:lastRenderedPageBreak\s*\/>|<w:br\b[^>]*\bw:type=["']page["'][^>]*\/?>/g;
}

function countPageBreaks(block: string): number {
  return block.match(pageBreakPattern())?.length ?? 0;
}

function isBreakOnly(block: string): boolean {
  return countPageBreaks(block) > 0 && !/<w:t\b[^>]*>[^<]+<\/w:t>/.test(block);
}

function blockIndexForPage(blocks: string[], pages: number[], page: number): number {
  const exact = pages.findIndex((value, index) => value === page && !isBreakOnly(blocks[index]));
  if (exact >= 0) return exact;
  let nearest = 0;
  for (let index = 0; index < pages.length; index += 1) {
    if (pages[index] <= page && !isBreakOnly(blocks[index])) nearest = index;
  }
  return nearest;
}

function bodyRange(xml: string): { start: number; end: number } | null {
  const open = xml.indexOf('<w:body');
  if (open < 0) return null;
  const start = xml.indexOf('>', open);
  const end = xml.lastIndexOf('</w:body>');
  if (start < 0 || end < start) return null;
  return { start: start + 1, end };
}

function topLevelBlocks(inner: string): string[] {
  const blocks: string[] = [];
  let index = 0;
  while (index < inner.length) {
    const next = inner.indexOf('<', index);
    if (next < 0) break;
    const token = inner.slice(next).match(/^<\/?([A-Za-z0-9:]+)([^>]*)>/);
    if (!token) {
      index = next + 1;
      continue;
    }
    const name = token[1];
    const whole = token[0];
    if (name.startsWith('/') || name === '?xml') {
      index = next + whole.length;
      continue;
    }
    if (whole.endsWith('/>')) {
      index = next + whole.length;
      continue;
    }
    const closeAt = elementEnd(inner, next, name);
    if (name === 'w:p' || name === 'w:tbl' || name === 'w:sdt') {
      blocks.push(inner.slice(next, closeAt));
    }
    index = closeAt;
  }
  return blocks;
}

function elementEnd(xml: string, start: number, name: string): number {
  const close = `</${name}>`;
  let depth = 0;
  let index = start;
  while (index < xml.length) {
    const next = xml.indexOf('<', index);
    if (next < 0) return xml.length;
    if (xml.startsWith(close, next)) {
      depth -= 1;
      index = next + close.length;
      if (depth === 0) return index;
      continue;
    }
    const token = xml.slice(next).match(/^<([A-Za-z0-9:]+)([^>]*)>/);
    if (token && token[1] === name && !token[0].endsWith('/>')) depth += 1;
    index = next + (token ? token[0].length : 1);
  }
  return xml.length;
}

function insertIntoParagraph(paragraph: string, run: string): string {
  const withProps = paragraph.match(/^<w:p\b[^>]*>\s*<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/);
  if (withProps) {
    return paragraph.slice(0, withProps[0].length) + run + paragraph.slice(withProps[0].length);
  }
  const open = paragraph.match(/^<w:p\b[^>]*>/);
  if (!open) return run + paragraph;
  return paragraph.slice(0, open[0].length) + run + paragraph.slice(open[0].length);
}

function drawingRun(relId: string, docPrId: number, page: PageTwips, seal: SealMark): string {
  const cx = Math.max(1, Math.round(seal.w * page.w * EMU_PER_TWIP));
  const cy = Math.max(1, Math.round(seal.h * page.h * EMU_PER_TWIP));
  const x = Math.round(seal.x * page.w * EMU_PER_TWIP);
  const y = Math.round(seal.y * page.h * EMU_PER_TWIP);
  return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251658240" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${x}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${y}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${docPrId}" name="seal${docPrId}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="seal.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
}

function readPageTwips(xml: string): PageTwips {
  const tag = xml.match(/<w:pgSz\b[^>]*>/);
  const width = Number(tag?.[0].match(/\bw:w="(\d+(?:\.\d+)?)"/)?.[1] ?? 11906);
  const height = Number(tag?.[0].match(/\bw:h="(\d+(?:\.\d+)?)"/)?.[1] ?? 16838);
  return { w: width, h: height };
}

function ensureDrawingNamespaces(xml: string): string {
  const namespaces: Record<string, string> = {
    wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
    pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
    r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  };
  return xml.replace(/<w:document\b[^>]*>/, (tag) => {
    let next = tag;
    for (const [prefix, uri] of Object.entries(namespaces)) {
      if (!next.includes(`xmlns:${prefix}=`)) {
        next = next.replace('<w:document', `<w:document xmlns:${prefix}="${uri}"`);
      }
    }
    return next;
  });
}

async function addImageRelationships(
  zip: JSZip,
  images: Array<{ id: string; bytes: Uint8Array }>,
) {
  const path = 'word/_rels/document.xml.rels';
  let rels = await readText(zip, path);
  if (!rels) {
    rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
  }
  const entries = images.map((image) =>
    `<Relationship Id="${image.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/seal-${image.id}.png"/>`,
  ).join('');
  rels = rels.replace('</Relationships>', `${entries}</Relationships>`);
  zip.file(path, rels);
}

async function ensurePngContentType(zip: JSZip) {
  const path = '[Content_Types].xml';
  let xml = await readText(zip, path);
  if (!xml) return;
  if (!/Extension="png"/i.test(xml)) {
    xml = xml.replace(
      '</Types>',
      '<Default Extension="png" ContentType="image/png"/></Types>',
    );
    zip.file(path, xml);
  }
}

async function readText(zip: JSZip, path: string): Promise<string> {
  const file = zip.file(path);
  return file ? file.async('string') : '';
}

function maxNumericAttr(xml: string, pattern: RegExp): number {
  let max = 0;
  for (const match of xml.matchAll(pattern)) max = Math.max(max, Number(match[1]));
  return max;
}
