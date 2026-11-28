import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import JSZip from 'jszip';
import {
  extractDocGridLinePitch,
  normalizeDocxSpacing,
  normalizeDocxSpacingXml,
} from '../src/utils/docxSpacing.ts';

test('normalizeDocxSpacingXml fixes WPS beforeLines/afterLines, lineRule quirks, and Chinese firstLineChars', () => {
  const xml = [
    '<w:document><w:body>',
    '<w:p><w:pPr><w:spacing w:before="0" w:beforeLines="50" w:after="0" w:afterLines="50" w:line="312" w:lineRule="auto"/><w:ind w:firstLineChars="200" w:firstLine="0"/></w:pPr></w:p>',
    '<w:p><w:pPr><w:spacing w:before="156" w:beforeLines="50" w:afterLines="100" w:line="312"/><w:ind w:leftChars="100"/></w:pPr></w:p>',
    '<w:p><w:pPr><w:spacing w:line="400" w:lineRule="atLeast"/></w:pPr></w:p>',
    '<w:p><w:pPr><w:spacing w:line="560" w:lineRule="exact"/></w:pPr></w:p>',
    '<w:sectPr><w:docGrid w:type="lines" w:linePitch="312"/></w:sectPr>',
    '</w:body></w:document>',
  ].join('');

  assert.equal(extractDocGridLinePitch(xml), 312);
  const out = normalizeDocxSpacingXml(xml, 312);
  assert.ok(!out.includes('w:beforeLines'));
  assert.ok(!out.includes('w:afterLines'));
  assert.ok(!out.includes('w:firstLineChars'));
  assert.ok(!out.includes('w:leftChars'));
  assert.ok(out.includes('w:before="156" w:after="156" w:line="312" w:lineRule="auto"'));
  assert.ok(out.includes('w:firstLine="440"'));
  assert.ok(out.includes('w:left="220"'));
  assert.ok(out.includes('w:before="156" w:after="312" w:line="312" w:lineRule="auto"'));
  assert.ok(out.includes('w:line="400" w:lineRule="exact"'));
  assert.ok(out.includes('w:line="560" w:lineRule="exact"'));
});

test('normalizeDocxSpacing materializes WPS spacing and 395 firstLineChars on the 73-page sample docx', async () => {
  const samplePath = 'docs/11.2台州市省心招商系统升级改造项目-终验资料-目录修正.docx';
  const raw = new Uint8Array(await fs.readFile(samplePath));
  const normalized = await normalizeDocxSpacing(raw);
  const zip = await JSZip.loadAsync(normalized);
  const docXml = await zip.file('word/document.xml')!.async('string');

  assert.ok(!docXml.includes('w:beforeLines="50"'));
  assert.ok(!docXml.includes('w:afterLines="50"'));
  assert.ok(!docXml.includes('w:firstLineChars='));
  assert.ok(docXml.includes('w:before="156" w:after="156" w:line="312" w:lineRule="auto"'));
  assert.ok(docXml.includes('w:firstLine='));
});
