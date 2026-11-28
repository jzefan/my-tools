import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSZip from 'jszip';
import { liftTextBoxTables, markDotLeaders, repairSqueezedLines } from '../src/utils/docxDrawing.ts';

const TITLE = '台州市投资促进中心省心招商系统系统升级改造项目资金结算报告';

function documentXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p><w:r><w:t>资金结算报告</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:ind w:left="2633" w:right="1798" w:hanging="802"/><w:jc w:val="left"/><w:rPr><w:sz w:val="32"/></w:rPr></w:pPr>
      <w:r><w:rPr><w:sz w:val="32"/></w:rPr>
        <mc:AlternateContent>
          <mc:Choice Requires="wps">
            <w:txbxContent>
              <w:tbl><w:tr><w:tc><w:p><w:r><w:t>项目名称</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>6 万元</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            </w:txbxContent>
          </mc:Choice>
          <mc:Fallback>
            <w:txbxContent>
              <w:tbl><w:tr><w:tc><w:p><w:r><w:t>项目名称</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            </w:txbxContent>
          </mc:Fallback>
        </mc:AlternateContent>
      </w:r>
      <w:r><w:rPr><w:sz w:val="32"/></w:rPr><w:t>${TITLE}</w:t></w:r>
    </w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1500" w:right="1275" w:bottom="1360" w:left="1559"/></w:sectPr>
  </w:body>
</w:document>`;
}

async function docx(xml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'uint8array' });
}

test('text box tables move into the page and the title keeps the original line break', async () => {
  const opened = await JSZip.loadAsync(await liftTextBoxTables(await docx(documentXml())));
  const xml = await opened.file('word/document.xml')!.async('string');
  assert.equal(xml.includes('AlternateContent'), false);
  assert.equal(xml.split('<w:tbl').length - 1, 1);
  assert.equal(xml.includes('6 万元'), true);
  assert.equal(xml.includes('<w:ind '), false);
  assert.equal(xml.includes('<w:jc w:val="center"/>'), true);
  assert.equal(
    xml.includes(`<w:t>${TITLE.slice(0, 17)}</w:t><w:br/><w:t>${TITLE.slice(17)}</w:t>`),
    true,
  );
  assert.equal(xml.includes('</w:p><w:tbl') || xml.includes('</w:p>\n'), true);
  assert.ok(xml.indexOf(`<w:t>${TITLE.slice(0, 17)}`) < xml.indexOf('<w:tbl'));
});

test('a squeezed cover line keeps the organization name together', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:ind w:left="4897" w:right="5189"/></w:pPr><w:r><w:t>建</w:t></w:r><w:r><w:t>设</w:t></w:r><w:r><w:t>方</w:t></w:r><w:r><w:t>案</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:ind w:left="2036" w:right="4090" w:firstLine="0"/><w:jc w:val="left"/><w:rPr><w:sz w:val="28"/></w:rPr></w:pPr>
      <w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t>方案编制单位：台州市投资促进中心</w:t></w:r>
      <w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t>方案编制日期：2024</w:t></w:r>
      <w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve"> 年 </w:t></w:r>
      <w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t>6</w:t></w:r>
      <w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve"> 月</w:t></w:r>
    </w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1500" w:right="1275" w:bottom="1360" w:left="1559"/></w:sectPr>
  </w:body>
</w:document>`;
  const opened = await JSZip.loadAsync(await repairSqueezedLines(await docx(xml)));
  const result = await opened.file('word/document.xml')!.async('string');
  assert.equal(result.includes('w:right="4090"'), false);
  assert.equal(result.includes('w:right="5189"'), true);
  assert.equal(result.includes('<w:t>方案编制单位：台州市投资促进中心</w:t>'), true);
  assert.equal(result.includes('<w:br/></w:r><w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t>方案编制日期：2024</w:t>'), true);
});

test('dotted tab stops are marked for the table of contents', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9072"/></w:tabs></w:pPr>
      <w:r><w:t>项目立项资料</w:t></w:r>
      <w:r><w:tab/></w:r>
      <w:r><w:t>3</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:tabs><w:tab w:val="left" w:pos="1964"/></w:tabs></w:pPr>
      <w:r><w:t>日</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>期</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;
  const opened = await JSZip.loadAsync(await markDotLeaders(await docx(xml)));
  const result = await opened.file('word/document.xml')!.async('string');
  assert.equal(result.includes('seal-toc-'), true);
  assert.equal(result.split('seal-toc-').length - 1, 1);
  const date = result.slice(result.indexOf('>日<'));
  assert.equal(date.includes('seal-toc-'), false);
});

test('documents without text box tables stay unchanged', async () => {
  const source = await docx('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:body></w:document>');
  const result = await liftTextBoxTables(source);
  assert.equal(result, source);
});
