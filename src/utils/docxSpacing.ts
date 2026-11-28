import JSZip from 'jszip';

export function extractDocGridLinePitch(xml: string): number {
  const match = xml.match(/<w:docGrid\b[^>]*\bw:linePitch="(\d+)"/);
  const pitch = match ? Number(match[1]) : 0;
  return Number.isFinite(pitch) && pitch > 0 ? pitch : 312;
}

function materializeUnitAttr(
  tag: string,
  unitAttr: string,
  twipsAttr: string,
  twipsPerHundredUnits: number,
): string {
  const unitRe = new RegExp(`\\s*\\b${unitAttr}="(\\d+)"`);
  const unitMatch = tag.match(unitRe);
  if (!unitMatch) return tag;

  const unitVal = Number(unitMatch[1]) || 0;
  const twipsRe = new RegExp(`\\b${twipsAttr}="(\\d+)"`);
  const twipsMatch = tag.match(twipsRe);

  if (twipsMatch) {
    const existingTwips = Number(twipsMatch[1]) || 0;
    if (existingTwips > 0 || unitVal === 0) {
      return tag.replace(unitRe, '');
    }
    const twips = Math.round((unitVal * twipsPerHundredUnits) / 100);
    return tag.replace(unitRe, '').replace(twipsRe, `${twipsAttr}="${twips}"`);
  }

  const twips = Math.round((unitVal * twipsPerHundredUnits) / 100);
  return tag.replace(unitRe, ` ${twipsAttr}="${twips}"`);
}

/**
 * Normalize OOXML paragraph spacing and indentation so `docx-preview` matches Word/WPS:
 * 1. Materialize `w:beforeLines` / `w:afterLines` (including WPS `w:before="0" w:beforeLines="50"`)
 *    into exact `w:before` / `w:after` twips.
 * 2. Fix `docx-preview`'s `parseSpacing` quirks:
 *    - Add explicit `w:lineRule="auto"` when `w:line` is present without `w:lineRule`.
 *    - Rewrite `w:lineRule="atLeast"` to `w:lineRule="exact"` (`docx-preview` emits `calc(100% + Xpt)` for `atLeast`).
 * 3. Materialize Chinese character-unit indentation (`w:firstLineChars`, `w:leftChars`, `w:rightChars`)
 *    into twips (`w:firstLine`, `w:left`, `w:right`) because `docx-preview` ignores `*Chars` attributes.
 */
export function normalizeDocxSpacingXml(xml: string, linePitch = 312): string {
  let out = xml.replace(/<w:spacing\b[^>]*\/>/g, (tag) => {
    let next = materializeUnitAttr(tag, 'w:beforeLines', 'w:before', linePitch);
    next = materializeUnitAttr(next, 'w:afterLines', 'w:after', linePitch);
    if (/\bw:line="\d+"/.test(next)) {
      if (!/\bw:lineRule="/.test(next)) {
        next = `${next.slice(0, -2)} w:lineRule="auto"/>`;
      } else if (next.includes('w:lineRule="atLeast"')) {
        next = next.replace('w:lineRule="atLeast"', 'w:lineRule="exact"');
      }
    }
    return next;
  });

  // 1 Chinese character at 11pt (sz=22) is 220 twips -> 200 hundredths (2 chars) = 440 twips
  out = out.replace(/<w:ind\b[^>]*\/>/g, (tag) => {
    let next = materializeUnitAttr(tag, 'w:firstLineChars', 'w:firstLine', 220);
    next = materializeUnitAttr(next, 'w:leftChars', 'w:left', 220);
    next = materializeUnitAttr(next, 'w:rightChars', 'w:right', 220);
    return next;
  });

  return out;
}

export async function normalizeDocxSpacing(docxBytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(docxBytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) return docxBytes;

  const docXml = await docFile.async('string');
  const linePitch = extractDocGridLinePitch(docXml);
  const nextDocXml = normalizeDocxSpacingXml(docXml, linePitch);
  let changed = nextDocXml !== docXml;
  if (changed) {
    zip.file('word/document.xml', nextDocXml);
  }

  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    const stylesXml = await stylesFile.async('string');
    const nextStylesXml = normalizeDocxSpacingXml(stylesXml, linePitch);
    if (nextStylesXml !== stylesXml) {
      zip.file('word/styles.xml', nextStylesXml);
      changed = true;
    }
  }

  if (!changed) return docxBytes;
  return zip.generateAsync({ type: 'uint8array' });
}
