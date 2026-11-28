import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import JSZip from 'jszip';
import { addPngPage, assignBlockPages, sealMatrix, stampDocx, stampPdf } from '../src/utils/sealStamp.ts';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('seal position maps to the top of an upright page', () => {
  const matrix = sealMatrix(
    { viewBox: [0, 0, 200, 400], rotation: 0 },
    { x: 0.5, y: 0, w: 0.25, h: 0.1 },
  );
  assert.ok(Math.abs(matrix.a - 50) < 0.01);
  assert.ok(Math.abs(matrix.b) < 0.01);
  assert.ok(Math.abs(matrix.c) < 0.01);
  assert.ok(Math.abs(matrix.d - 40) < 0.01);
  assert.ok(Math.abs(matrix.e - 100) < 0.01);
  assert.ok(Math.abs(matrix.f - 360) < 0.01);
});

test('seal position follows a page rotated 90 degrees', () => {
  const matrix = sealMatrix(
    { viewBox: [0, 0, 200, 400], rotation: 90 },
    { x: 0, y: 0, w: 0.25, h: 0.1 },
  );
  assert.ok(Math.abs(matrix.a) < 0.01);
  assert.ok(Math.abs(matrix.b - 100) < 0.01);
  assert.ok(Math.abs(matrix.c + 20) < 0.01);
  assert.ok(Math.abs(matrix.d) < 0.01);
  assert.ok(Math.abs(matrix.e - 20) < 0.01);
  assert.ok(Math.abs(matrix.f) < 0.01);
});

test('stamped pdf draws the seal at the computed position', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([200, 400]);
  const source = await pdf.save();
  const seal = { id: 'a', page: 1, x: 0.5, y: 0, w: 0.25, h: 0.1, imageId: 'seal' };
  const stamped = await stampPdf(source, [seal], new Map([['seal', new Uint8Array(PNG)]]), new Map([
    [1, { viewBox: [0, 0, 200, 400], rotation: 0 }],
  ]));
  const saved = await PDFDocument.load(stamped);
  const contents = saved.getPage(0).node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  const text = refs.map((item) => {
    const stream = saved.context.lookup(item);
    return stream instanceof PDFRawStream
      ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
      : '';
  }).join('\n');
  const match = text.match(/([0-9.+-]+) ([0-9.+-]+) ([0-9.+-]+) ([0-9.+-]+) ([0-9.+-]+) ([0-9.+-]+) cm/);
  assert.ok(match);
  const numbers = match.slice(1).map(Number);
  assert.ok(Math.abs(numbers[0] - 50) < 0.01);
  assert.ok(Math.abs(numbers[4] - 100) < 0.01);
  assert.ok(Math.abs(numbers[5] - 360) < 0.01);
});

test('word seals attach to the page that contains the break', () => {
  const pages = assignBlockPages([
    '<w:p><w:r><w:t>第一页</w:t></w:r></w:p>',
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
    '<w:p><w:r><w:t>第二页</w:t></w:r></w:p>',
  ]);
  assert.deepEqual(pages, [1, 2, 2]);
});

test('stamped docx keeps each seal on its page', async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>第一页</w:t></w:r></w:p>
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>
    <w:p><w:r><w:t>第二页</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`);
  const source = await zip.generateAsync({ type: 'uint8array' });
  const images = new Map([['seal', new Uint8Array(PNG)]]);
  const stamped = await stampDocx(source, [
    { id: 'a', page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.1, imageId: 'seal' },
    { id: 'b', page: 2, x: 0.5, y: 0.25, w: 0.2, h: 0.1, imageId: 'seal' },
  ], images);
  const out = await JSZip.loadAsync(stamped);
  const xml = await out.file('word/document.xml')!.async('string');
  const rels = await out.file('word/_rels/document.xml.rels')!.async('string');
  assert.ok(out.file('word/media/seal-rId1.png'));
  assert.match(rels, /Target="media\/seal-rId1.png"/);
  const first = xml.indexOf('name="seal1"');
  const second = xml.indexOf('name="seal2"');
  const pageBreak = xml.indexOf('w:type="page"');
  assert.ok(first > 0 && first < pageBreak);
  assert.ok(second > pageBreak);
  const x = Math.round(0.5 * 11906 * 635);
  const y = Math.round(0.25 * 16838 * 635);
  assert.ok(xml.includes(`<wp:posOffset>${x}</wp:posOffset>`));
  assert.ok(xml.includes(`<wp:posOffset>${y}</wp:posOffset>`));
});

test('each preview page becomes its own pdf page, in order', async () => {
  const pdf = await PDFDocument.create();
  await addPngPage(pdf, new Uint8Array(PNG), 595.3, 841.9);
  await addPngPage(pdf, new Uint8Array(PNG), 400, 600);
  const saved = await PDFDocument.load(await pdf.save());
  assert.equal(saved.getPageCount(), 2);
  const first = saved.getPage(0).getSize();
  const second = saved.getPage(1).getSize();
  assert.ok(Math.abs(first.width - 595.3) < 0.01);
  assert.ok(Math.abs(first.height - 841.9) < 0.01);
  assert.ok(Math.abs(second.width - 400) < 0.01);
  assert.ok(Math.abs(second.height - 600) < 0.01);
});
