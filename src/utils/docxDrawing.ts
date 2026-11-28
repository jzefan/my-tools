import JSZip from 'jszip';

const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

interface PlacedImage {
  id: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
}

function alternateRanges(xml: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const pattern = /<([\w.-]+):AlternateContent\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const prefix = match[1];
    const open = `<${prefix}:AlternateContent`;
    const close = `</${prefix}:AlternateContent>`;
    let depth = 1;
    let pos = match.index + open.length;
    while (depth > 0) {
      const nextOpen = xml.indexOf(open, pos);
      const nextClose = xml.indexOf(close, pos);
      if (nextClose < 0) return ranges;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        depth += 1;
        pos = nextOpen + open.length;
      } else {
        depth -= 1;
        pos = nextClose + close.length;
      }
    }
    ranges.push([match.index, pos]);
    pattern.lastIndex = pos;
  }
  return ranges;
}

function numberAttr(element: Element | null, name: string): number {
  const value = Number(element?.getAttribute(name) || 0);
  return Number.isFinite(value) ? value : 0;
}

function placedImages(choice: Element): PlacedImage[] {
  const images: PlacedImage[] = [];
  for (const picture of choice.getElementsByTagNameNS(PIC_NS, 'pic')) {
    const blip = picture.getElementsByTagNameNS(A_NS, 'blip')[0];
    const id = blip?.getAttributeNS(REL_NS, 'embed');
    const properties = picture.getElementsByTagNameNS(PIC_NS, 'spPr')[0]
      ?? [...picture.children].find((child) => child.localName === 'spPr');
    const transform = properties?.getElementsByTagNameNS(A_NS, 'xfrm')[0];
    const offset = transform?.getElementsByTagNameNS(A_NS, 'off')[0];
    const extent = transform?.getElementsByTagNameNS(A_NS, 'ext')[0];
    const cx = numberAttr(extent ?? null, 'cx');
    const cy = numberAttr(extent ?? null, 'cy');
    if (!id || cx < 200000 || cy < 200000) continue;
    images.push({
      id,
      x: numberAttr(offset ?? null, 'x'),
      y: numberAttr(offset ?? null, 'y'),
      cx,
      cy,
    });
  }
  return images;
}

function pixel(emu: number, dpi: number): number {
  return Math.max(1, Math.round(emu / 914400 * dpi));
}

async function loadImage(bytes: Uint8Array): Promise<HTMLImageElement | null> {
  const url = URL.createObjectURL(new Blob([bytes.slice()]));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawingXml(id: string, cx: number, cy: number): string {
  return `<w:drawing>
    <wp:inline distT="0" distB="0" distL="0" distR="0">
      <wp:extent cx="${cx}" cy="${cy}"/>
      <wp:docPr id="${id}" name="page${id}"/>
      <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:nvPicPr><pic:cNvPr id="${id}" name="page${id}"/><pic:cNvPicPr/></pic:nvPicPr>
            <pic:blipFill><a:blip r:embed="rId${id}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
            <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
          </pic:pic>
        </a:graphicData>
      </a:graphic>
    </wp:inline>
  </w:drawing>`;
}

export async function flattenGroupedDrawings(docxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(docxBytes);
  const documentFile = zip.file('word/document.xml');
  const relFile = zip.file('word/_rels/document.xml.rels');
  if (!documentFile || !relFile) return docxBytes;
  const xml = await documentFile.async('string');
  const ranges = alternateRanges(xml);
  if (!ranges.length) return docxBytes;
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  const groups = [...parsed.getElementsByTagNameNS(MC_NS, 'AlternateContent')];
  if (groups.length !== ranges.length) return docxBytes;
  const relXml = await relFile.async('string');
  const rels = new Map<string, string>();
  for (const match of relXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) rels.set(match[1], match[2]);
  let nextId = Math.max(0, ...[...relXml.matchAll(/rId(\d+)/g)].map((match) => Number(match[1]))) + 1;
  const replacements: Array<string | null> = [];
  const files: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const group of groups) {
    const choice = [...group.children].find((child) => child.localName === 'Choice');
    const images = choice ? placedImages(choice) : [];
    if (images.length < 2) {
      replacements.push(null);
      continue;
    }
    const width = Math.max(...images.map((image) => image.x + image.cx));
    const height = Math.max(...images.map((image) => image.y + image.cy));
    const dpi = Math.min(130, 1500 / (width / 914400));
    const canvas = document.createElement('canvas');
    canvas.width = pixel(width, dpi);
    canvas.height = pixel(height, dpi);
    const context = canvas.getContext('2d');
    if (!context) {
      replacements.push(null);
      continue;
    }
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    let drawn = 0;
    for (const image of images) {
      const target = rels.get(image.id);
      const media = target ? zip.file(`word/${target.replace(/^\//, '')}`) : null;
      const bytes = media ? await media.async('uint8array') : null;
      const bitmap = bytes ? await loadImage(bytes) : null;
      if (!bitmap) continue;
      context.drawImage(
        bitmap,
        pixel(image.x, dpi),
        pixel(image.y, dpi),
        pixel(image.cx, dpi),
        pixel(image.cy, dpi),
      );
      drawn += 1;
    }
    if (!drawn) {
      replacements.push(null);
      continue;
    }
    const png = new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) reject(new Error('无法读取图片'));
        else blob.arrayBuffer().then(resolve, reject);
      }, 'image/png');
    }));
    const id = String(nextId);
    nextId += 1;
    files.push({ name: `word/media/flat${id}.png`, bytes: png });
    rels.set(`rId${id}`, `media/flat${id}.png`);
    replacements.push(drawingXml(id, width, height));
  }
  if (replacements.every((item) => item == null)) return docxBytes;
  let nextXml = xml;
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const replacement = replacements[index];
    if (!replacement) continue;
    const [start, end] = ranges[index];
    nextXml = nextXml.slice(0, start) + replacement + nextXml.slice(end);
  }
  const relItems = [...rels.entries()].filter(([id]) => id.startsWith('rId') && Number(id.slice(3)) >= nextId - files.length)
    .map(([id, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"/>`)
    .join('');
  zip.file('word/document.xml', nextXml);
  zip.file('word/_rels/document.xml.rels', relXml.replace('</Relationships>', `${relItems}</Relationships>`));
  for (const file of files) zip.file(file.name, file.bytes);
  return zip.generateAsync({ type: 'uint8array' });
}

function pageContentTwips(xml: string): number {
  const size = xml.match(/<[\w.-]+:pgSz\b[^>]*\bw="(\d+)"/);
  const margins = xml.match(/<[\w.-]+:pgMar\b[^>]*>/);
  const page = Number(size?.[1] || 11906);
  const left = Number(margins?.[0].match(/\bleft="(\d+)"/)?.[1] || 1440);
  const right = Number(margins?.[0].match(/\bright="(\d+)"/)?.[1] || 1440);
  return Math.max(1000, page - left - right);
}

function firstTextBoxInner(xml: string): string | null {
  const match = xml.match(/<([\w.-]+):txbxContent\b[^>]*>/);
  if (!match || match.index == null) return null;
  const close = `</${match[1]}:txbxContent>`;
  const closeAt = xml.indexOf(close, match.index + match[0].length);
  if (closeAt < 0) return null;
  return xml.slice(match.index + match[0].length, closeAt);
}

function paragraphTokens(xml: string, end: number): Array<{ kind: 'open' | 'close'; at: number }> {
  const tokens: Array<{ kind: 'open' | 'close'; at: number }> = [];
  const pattern = /<(\/?)([\w.-]+):p(?=[\s>/])/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) && match.index < end) {
    tokens.push({ kind: match[1] ? 'close' : 'open', at: match.index });
  }
  return tokens;
}

function enclosingParagraphStart(xml: string, index: number): number | null {
  const stack: number[] = [];
  for (const token of paragraphTokens(xml, index)) {
    if (token.kind === 'open') stack.push(token.at);
    else stack.pop();
  }
  return stack.length ? stack[stack.length - 1] : null;
}

function paragraphClose(xml: string, start: number): number {
  const open = xml.slice(start).match(/^<([\w.-]+):p(?=[\s>])/);
  if (!open) return start;
  const prefix = open[1];
  let depth = 0;
  let pos = start;
  while (pos < xml.length) {
    const nextOpen = xml.indexOf(`<${prefix}:p`, pos);
    const nextClose = xml.indexOf(`</${prefix}:p>`, pos);
    if (nextClose < 0) return xml.length;
    if (nextOpen >= 0 && nextOpen < nextClose) {
      if (new RegExp(`^<${prefix}:p(?=[\\s>])`).test(xml.slice(nextOpen))) depth += 1;
      pos = nextOpen + prefix.length + 3;
    } else {
      depth -= 1;
      pos = nextClose + `</${prefix}:p>`.length;
      if (depth === 0) return pos;
    }
  }
  return xml.length;
}

function relaxTitleParagraph(paragraph: string, contentWidth: number): string {
  const indent = paragraph.match(/<[\w.-]+:ind\b[^>]*\/>/);
  if (!indent) return paragraph;
  const left = Number(indent[0].match(/\bleft="(\d+)"/)?.[1] || 0);
  const right = Number(indent[0].match(/\bright="(\d+)"/)?.[1] || 0);
  const hanging = Number(indent[0].match(/\bhanging="(\d+)"/)?.[1] || 0);
  if (left < 400 || right < 400) return paragraph;
  const text = paragraph.match(/<([\w.-]+):t\b([^>]*)>([^<]*)<\/\1:t>/);
  if (!text) return paragraph;
  const prefix = text[1];
  const size = Number(paragraph.match(/<[\w.-]+:sz\b[^>]*\bval="(\d+)"/)?.[1] || 21);
  const breakAt = Math.floor((contentWidth - left - right + hanging) / Math.max(size * 10, 1));
  let next = paragraph.replace(indent[0], '');
  next = next.replace(/<[\w.-]+:jc\b[^>]*\/>/, '');
  next = next.replace(new RegExp(`</${prefix}:pPr>`), `<${prefix}:jc ${prefix}:val="center"/></${prefix}:pPr>`);
  if (breakAt > 1 && breakAt < text[3].length) {
    const line = `<${prefix}:t${text[2]}>${text[3].slice(0, breakAt)}</${prefix}:t><${prefix}:br/><${prefix}:t${text[2]}>${text[3].slice(breakAt)}</${prefix}:t>`;
    next = next.replace(text[0], line);
  }
  return next;
}

export async function liftTextBoxTables(docxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(docxBytes);
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) return docxBytes;
  let xml = await documentFile.async('string');
  const ranges = alternateRanges(xml).filter(([start, end]) => {
    const slice = xml.slice(start, end);
    return /<[\w.-]+:txbxContent\b/.test(slice) && /<[\w.-]+:tbl\b/.test(slice);
  });
  if (!ranges.length) return docxBytes;
  const contentWidth = pageContentTwips(xml);
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const [start, end] = ranges[index];
    const inner = firstTextBoxInner(xml.slice(start, end));
    const paragraphStart = inner ? enclosingParagraphStart(xml, start) : null;
    if (!inner || paragraphStart == null) continue;
    xml = xml.slice(0, start) + xml.slice(end);
    const paragraphEnd = paragraphClose(xml, paragraphStart);
    const paragraph = relaxTitleParagraph(xml.slice(paragraphStart, paragraphEnd), contentWidth);
    xml = xml.slice(0, paragraphStart) + paragraph + inner + xml.slice(paragraphEnd);
  }
  if (xml === await documentFile.async('string')) return docxBytes;
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'uint8array' });
}

function paragraphRanges(xml: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const stack: number[] = [];
  const pattern = /<(\/?)([\w.-]+):p(?=[\s>])/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const prefix = match[2];
    if (match[1]) {
      const start = stack.pop();
      if (start == null) continue;
      ranges.push([start, match.index + `</${prefix}:p>`.length]);
      continue;
    }
    if (xml[match.index + match[0].length] === '/') continue;
    stack.push(match.index);
  }
  return ranges;
}

function textWidth(text: string, size: number): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += code < 128 && char !== ' ' ? size * 5 : size * 10;
  }
  return width;
}

function repairSqueezedParagraph(paragraph: string, contentWidth: number): string {
  const indent = paragraph.match(/<([\w.-]+):ind\b([^>]*)\/>/);
  if (!indent || /<[\w.-]+:(?:drawing|txbxContent)\b/.test(paragraph)) return paragraph;
  const prefix = indent[1];
  const right = Number(indent[2].match(/\bright="(\d+)"/)?.[1] || 0);
  const left = Number(indent[2].match(/\bleft="(\d+)"/)?.[1] || 0);
  if (right < 1500) return paragraph;
  const runs = [...paragraph.matchAll(/<([\w.-]+):r\b[^>]*>[\s\S]*?<\/\1:r>/g)].map((run) => {
    const text = [...run[0].matchAll(/<[\w.-]+:t\b[^>]*>([^<]*)<\/[\w.-]+:t>/g)].map((item) => item[1]).join('');
    const size = Number(run[0].match(/<[\w.-]+:sz\b[^>]*\bval="(\d+)"/)?.[1]
      || paragraph.match(/<[\w.-]+:sz\b[^>]*\bval="(\d+)"/)?.[1]
      || 21);
    return { xml: run[0], text, size };
  }).filter((run) => run.text);
  if (!runs.length) return paragraph;
  const widest = runs.reduce((best, run) => (textWidth(run.text, run.size) > textWidth(best.text, best.size) ? run : best));
  const squeezed = contentWidth - left - right;
  const widened = contentWidth - left;
  if (widest.text.trim().length < 8) return paragraph;
  if (textWidth(widest.text, widest.size) <= squeezed + 80) return paragraph;
  if (textWidth(widest.text, widest.size) > widened + 80) return paragraph;
  let next = paragraph.replace(indent[0], indent[0].replace(/\s[\w.-]+:right="\d+"/, ''));
  const rest = runs.slice(1).reduce((sum, run) => sum + textWidth(run.text, run.size), 0);
  if (runs.length > 1 && textWidth(runs[0].text, runs[0].size) + rest > widened) {
    next = next.replace(runs[1].xml, `<${prefix}:r><${prefix}:br/></${prefix}:r>${runs[1].xml}`);
  }
  return next;
}

function markDotParagraph(paragraph: string, nextId: { value: number }): string {
  if (!/<[\w.-]+:tab\b[^>]*\bleader="dot"/.test(paragraph)) return paragraph;
  return paragraph.replace(/<([\w.-]+):r\b[^>]*>(?:(?!<\/\1:r>)[\s\S])*?<[\w.-]+:tab\s*\/>[\s\S]*?<\/\1:r>/g, (run, prefix: string) => {
    if (/<[\w.-]+:t\b/.test(run)) return run;
    const id = nextId.value;
    nextId.value += 1;
    const mark = `<${prefix}:bookmarkStart ${prefix}:id="${id}" ${prefix}:name="seal-toc-${id}"/><${prefix}:bookmarkEnd ${prefix}:id="${id}"/>`;
    return mark + run;
  });
}

export async function markDotLeaders(docxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(docxBytes);
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) return docxBytes;
  let xml = await documentFile.async('string');
  const nextId = {
    value: Math.max(0, ...[...xml.matchAll(/<[\w.-]+:bookmarkStart\b[^>]*\bid="(\d+)"/g)].map((match) => Number(match[1]))) + 1,
  };
  const ranges = paragraphRanges(xml);
  let changed = false;
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const [start, end] = ranges[index];
    const paragraph = xml.slice(start, end);
    const marked = markDotParagraph(paragraph, nextId);
    if (marked === paragraph) continue;
    xml = xml.slice(0, start) + marked + xml.slice(end);
    changed = true;
  }
  if (!changed) return docxBytes;
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'uint8array' });
}

export async function repairSqueezedLines(docxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(docxBytes);
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) return docxBytes;
  let xml = await documentFile.async('string');
  const contentWidth = pageContentTwips(xml);
  const ranges = paragraphRanges(xml);
  let changed = false;
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const [start, end] = ranges[index];
    const paragraph = xml.slice(start, end);
    const repaired = repairSqueezedParagraph(paragraph, contentWidth);
    if (repaired === paragraph) continue;
    xml = xml.slice(0, start) + repaired + xml.slice(end);
    changed = true;
  }
  if (!changed) return docxBytes;
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'uint8array' });
}
