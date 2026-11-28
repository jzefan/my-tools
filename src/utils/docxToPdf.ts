import { renderAsync } from 'docx-preview';
import html2canvas from 'html2canvas-pro';
import { PDFDocument } from 'pdf-lib';
import {
  flattenGroupedDrawings,
  liftTextBoxTables,
  markDotLeaders,
  repairSqueezedLines,
} from './docxDrawing';
import { fitPageImages, layoutTabLeaders, splitOverflowPages } from './docxPages';
import { normalizeDocxSpacing } from './docxSpacing';

export interface DocxToPdfOptions {
  dpi?: number;
  onProgress?: (page: number, total: number) => void;
}

export interface DocxToPdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

function nextFrame(win: Window = window): Promise<void> {
  return new Promise((resolve) => {
    win.requestAnimationFrame(() => resolve());
  });
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.92): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('页面渲染失败'));
          return;
        }
        blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
      },
      'image/jpeg',
      quality,
    );
  });
}

const IFRAME_BASE_CSS = `
  @font-face {
    font-family: "宋体";
    font-weight: 400;
    src: local("SimSun"), local("Songti SC Regular"), local("Songti SC"), local("STSong");
  }
  @font-face {
    font-family: "宋体";
    font-weight: 700;
    src: local("SimSun"), local("Songti SC Bold"), local("Songti SC"), local("STSong");
  }
  @font-face {
    font-family: "SimSun";
    font-weight: 400;
    src: local("SimSun"), local("Songti SC Regular"), local("Songti SC"), local("STSong");
  }
  @font-face {
    font-family: "SimSun";
    font-weight: 700;
    src: local("SimSun"), local("Songti SC Bold"), local("Songti SC"), local("STSong");
  }
  @font-face {
    font-family: "黑体";
    font-weight: 400;
    src: local("SimHei"), local("Heiti SC Medium"), local("Heiti SC"), local("STHeiti");
  }
  @font-face {
    font-family: "黑体";
    font-weight: 700;
    src: local("SimHei"), local("Heiti SC Medium"), local("Heiti SC"), local("STHeiti");
  }
  @font-face {
    font-family: "SimHei";
    font-weight: 400;
    src: local("SimHei"), local("Heiti SC Medium"), local("Heiti SC"), local("STHeiti");
  }
  @font-face {
    font-family: "仿宋";
    font-weight: 400;
    src: local("FangSong"), local("STFangsong"), local("Songti SC");
  }
  @font-face {
    font-family: "仿宋_GB2312";
    font-weight: 400;
    src: local("FangSong_GB2312"), local("FangSong"), local("STFangsong"), local("Songti SC");
  }
  @font-face {
    font-family: "楷体";
    font-weight: 400;
    src: local("KaiTi"), local("Kaiti SC Regular"), local("Kaiti SC"), local("STKaiti");
  }
  @font-face {
    font-family: "楷体_GB2312";
    font-weight: 400;
    src: local("KaiTi_GB2312"), local("KaiTi"), local("Kaiti SC Regular"), local("Kaiti SC"), local("STKaiti");
  }
  @font-face {
    font-family: "微软雅黑";
    font-weight: 400;
    src: local("Microsoft YaHei"), local("PingFang SC Regular"), local("PingFang SC"), local("Heiti SC");
  }
  @font-face {
    font-family: "微软雅黑";
    font-weight: 700;
    src: local("Microsoft YaHei Bold"), local("Microsoft YaHei"), local("PingFang SC Semibold"), local("Heiti SC");
  }
  @font-face {
    font-family: "Microsoft JhengHei";
    font-weight: 400;
    src: local("Microsoft JhengHei"), local("PingFang TC Regular"), local("PingFang TC"), local("Heiti TC");
  }
  @font-face {
    font-family: "Microsoft JhengHei";
    font-weight: 700;
    src: local("Microsoft JhengHei Bold"), local("Microsoft JhengHei"), local("PingFang TC Semibold"), local("Heiti TC");
  }

  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #000000;
    -webkit-font-smoothing: antialiased;
  }

  .seal-page-wrapper {
    background: transparent !important;
    padding: 0 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: flex-start !important;
  }

  section.seal-page {
    margin: 0 !important;
    box-shadow: none !important;
    background: #ffffff !important;
    box-sizing: border-box !important;
  }

  p.seal-toc-line {
    display: flex;
    align-items: baseline;
    width: 100%;
  }

  .seal-toc-leader {
    flex: 1 1 auto;
    align-self: flex-end;
    height: 0;
    min-width: 1.5em;
    margin: 0 0.45em 0.28em;
    border-bottom: 1px dotted currentColor;
  }
`;

export async function docxToPdf(
  docxBytes: Uint8Array,
  options: DocxToPdfOptions = {},
): Promise<DocxToPdfResult> {
  let prepared: Uint8Array = docxBytes.slice();
  try {
    prepared = await flattenGroupedDrawings(prepared);
  } catch {
    prepared = docxBytes.slice();
  }
  try {
    prepared = await liftTextBoxTables(prepared);
    prepared = await repairSqueezedLines(prepared);
    prepared = await markDotLeaders(prepared);
    prepared = await normalizeDocxSpacing(prepared);
  } catch {
    // Continue rendering even if an optional OOXML pre-pass fails
  }

  // Render inside a completely isolated iframe so app-level Tailwind Preflight
  // resets cannot clobber Word paragraph margins, heading sizes, fonts, or table borders.
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-100000px';
  iframe.style.top = '0';
  iframe.style.width = '1200px';
  iframe.style.height = '1600px';
  iframe.style.border = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.background = '#ffffff';
  document.body.appendChild(iframe);

  try {
    const iframeDoc = iframe.contentDocument;
    const iframeWin = iframe.contentWindow;
    if (!iframeDoc || !iframeWin) {
      throw new Error('无法初始化隔离排版容器');
    }

    iframeDoc.open();
    iframeDoc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>${IFRAME_BASE_CSS}</style></head><body><div id="docx-root"></div></body></html>`);
    iframeDoc.close();

    const host = iframeDoc.getElementById('docx-root') as HTMLDivElement | null;
    if (!host) {
      throw new Error('无法创建 Word 排版根节点');
    }

    await renderAsync(prepared, host, iframeDoc.head, {
      className: 'seal-page',
      inWrapper: true,
      breakPages: true,
      ignoreFonts: false,
      ignoreWidth: false,
      ignoreHeight: false,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      useBase64URL: true,
      experimental: true,
    });

    if (iframeDoc.fonts?.ready) {
      await iframeDoc.fonts.ready.catch(() => undefined);
    }
    const imgs = [...host.querySelectorAll('img')];
    await Promise.all(imgs.map((img) => img.decode().catch(() => undefined)));
    await nextFrame(iframeWin);

    fitPageImages(host, 'seal-page');
    splitOverflowPages(host, 'seal-page');
    layoutTabLeaders(host);
    await nextFrame(iframeWin);

    const pages = [...host.querySelectorAll<HTMLElement>('section.seal-page')];
    if (!pages.length) {
      throw new Error('未能解析出可导出的 Word 页面');
    }

    const dpi = options.dpi && options.dpi > 0 ? options.dpi : 150;
    const renderScale = Math.max(1.8, Math.min(3, dpi / 72));
    const pdf = await PDFDocument.create();

    for (let index = 0; index < pages.length; index += 1) {
      const section = pages[index];
      options.onProgress?.(index + 1, pages.length);
      if (index > 0 && index % 4 === 0) {
        await nextFrame(iframeWin);
      }
      const widthPx = Math.max(1, section.offsetWidth);
      const heightPx = Math.max(1, section.offsetHeight);
      const widthPt = (widthPx * 72) / 96;
      const heightPt = (heightPx * 72) / 96;

      const canvas = await html2canvas(section, {
        scale: renderScale,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        width: widthPx,
        height: heightPx,
        windowWidth: widthPx,
        windowHeight: heightPx,
        imageSmoothingQuality: 'high',
        onclone: (_doc, element) => {
          element.style.boxShadow = 'none';
          element.style.margin = '0';
        },
      });

      const jpeg = await canvasToJpeg(canvas, 0.92);
      canvas.width = 0;
      canvas.height = 0;

      const embedded = await pdf.embedJpg(jpeg);
      const page = pdf.addPage([widthPt, heightPt]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: widthPt,
        height: heightPt,
      });
    }

    const bytes = await pdf.save();
    return { bytes, pageCount: pages.length };
  } finally {
    iframe.remove();
  }
}
