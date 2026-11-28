import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { Minus, Plus, Stamp, X } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import { renderAsync } from 'docx-preview';
import html2canvas from 'html2canvas-pro';
import { PDFDocument } from 'pdf-lib';
import { api, isTauriEnvironment } from '../services/api';
import { getPathBasename, pathWithoutExtension } from '../utils/format';
import { flattenGroupedDrawings, liftTextBoxTables, markDotLeaders, repairSqueezedLines } from '../utils/docxDrawing';
import { fitPageImages, layoutTabLeaders, splitOverflowPages } from '../utils/docxPages';
import { clearSealBackground } from '../utils/sealImage';
import {
  addPngPage,
  stampPdf,
  type PageBox,
  type SealMark,
} from '../utils/sealStamp';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface SealViewProps {
  initialFile?: string;
  isActive?: boolean;
}

interface SealImage {
  id: string;
  url: string;
  png: Uint8Array;
  width: number;
  height: number;
}

interface PdfPageView {
  page: number;
  width: number;
  height: number;
  scale: number;
}

type DragState =
  | { mode: 'move'; id: string; dx: number; dy: number }
  | { mode: 'resize'; id: string; aspect: number };

const buttonClass =
  'titlebar-nodrag inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

function messageOf(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pageElement(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.closest<HTMLElement>('[data-page]');
}

async function fileToSeal(file: File): Promise<SealImage> {
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = sourceUrl;
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new Error('无法读取印章');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('无法读取印章');
    context.drawImage(image, 0, 0);
    const imageData = context.getImageData(0, 0, width, height);
    const cleared = clearSealBackground(imageData.data, width, height);
    if (!cleared.changed && file.type === 'image/png') {
      return {
        id: crypto.randomUUID(),
        url: sourceUrl,
        png: new Uint8Array(await file.arrayBuffer()),
        width,
        height,
      };
    }
    if (cleared.changed) {
      imageData.data.set(cleared.pixels);
      context.putImageData(imageData, 0, 0);
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('无法读取印章'))), 'image/png');
    });
    URL.revokeObjectURL(sourceUrl);
    return {
      id: crypto.randomUUID(),
      url: URL.createObjectURL(blob),
      png: new Uint8Array(await blob.arrayBuffer()),
      width,
      height,
    };
  } catch (error) {
    URL.revokeObjectURL(sourceUrl);
    throw error;
  }
}

export const SealView: React.FC<SealViewProps> = ({ initialFile, isActive = true }) => {
  const docInput = useRef<HTMLInputElement>(null);
  const sealInput = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const docxHost = useRef<HTMLDivElement>(null);
  const pdfRef = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const geomRef = useRef(new Map<number, PageBox>());
  const canvasMap = useRef(new Map<number, HTMLCanvasElement>());
  const dragRef = useRef<DragState | null>(null);
  const openSeq = useRef(0);
  const [kind, setKind] = useState<'pdf' | 'docx' | null>(null);
  const [fileName, setFileName] = useState('');
  const [sourcePath, setSourcePath] = useState<string | null>(null);
  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null);
  const [pdfPages, setPdfPages] = useState<PdfPageView[]>([]);
  const [docxSections, setDocxSections] = useState<HTMLElement[]>([]);
  const [images, setImages] = useState<Record<string, SealImage>>({});
  const [activeImageId, setActiveImageId] = useState<string | null>(null);
  const [seals, setSeals] = useState<SealMark[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportPage, setExportPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const activeImage = activeImageId ? images[activeImageId] : undefined;

  const revokeImages = useCallback((next: Record<string, SealImage>) => {
    for (const image of Object.values(next)) URL.revokeObjectURL(image.url);
  }, []);

  const openSource = useCallback((name: string, path: string | null, bytes: Uint8Array) => {
    const extension = name.split('.').pop()?.toLowerCase();
    if (extension !== 'pdf' && extension !== 'docx') {
      setError('请选择 PDF 或 DOCX');
      return;
    }
    setImages((current) => {
      revokeImages(current);
      return {};
    });
    setKind(extension);
    setFileName(name);
    setSourcePath(path);
    setSourceBytes(bytes);
    setPdfPages([]);
    setDocxSections([]);
    setActiveImageId(null);
    setSeals([]);
    setSelectedId(null);
    setZoom(1);
    setSaved(null);
    setError(null);
  }, [revokeImages]);

  const closeDocument = useCallback(() => {
    openSeq.current += 1;
    setKind(null);
    setFileName('');
    setSourcePath(null);
    setSourceBytes(null);
    setPdfPages([]);
    setDocxSections([]);
    setSeals([]);
    setSelectedId(null);
    setZoom(1);
    setSaved(null);
    setError(null);
    setBusy(false);
    geomRef.current = new Map();
    canvasMap.current.clear();
    dragRef.current = null;
  }, []);

  const openPath = useCallback(async (path: string) => {
    const seq = ++openSeq.current;
    setBusy(true);
    setError(null);
    try {
      const bytes = await api.readDocumentBytes(path);
      if (seq !== openSeq.current) return;
      openSource(getPathBasename(path), path, bytes);
    } catch (failure) {
      if (seq !== openSeq.current) return;
      setError(messageOf(failure, '无法打开'));
    } finally {
      if (seq === openSeq.current) setBusy(false);
    }
  }, [openSource]);

  const loadSealFile = useCallback(async (file: File) => {
    try {
      const image = await fileToSeal(file);
      setImages((current) => ({ ...current, [image.id]: image }));
      setActiveImageId(image.id);
      setError(null);
      setSaved(null);
    } catch (failure) {
      setError(messageOf(failure, '无法读取印章'));
    }
  }, []);

  const loadSealPath = useCallback(async (path: string) => {
    try {
      const bytes = await api.readDocumentBytes(path);
      const name = getPathBasename(path);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const type = /\.png$/i.test(name)
        ? 'image/png'
        : /\.webp$/i.test(name)
          ? 'image/webp'
          : /\.gif$/i.test(name)
            ? 'image/gif'
            : 'image/jpeg';
      await loadSealFile(new File([copy], name, { type }));
    } catch (failure) {
      setError(messageOf(failure, '无法读取印章'));
    }
  }, [loadSealFile]);

  useEffect(() => {
    if (!initialFile) return;
    const extension = initialFile.split('.').pop()?.toLowerCase();
    if (extension !== 'pdf' && extension !== 'docx') return;
    void openPath(initialFile);
  }, [initialFile, openPath]);

  useEffect(() => {
    if (!isActive || !isTauriEnvironment()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return;
      const documentPath = event.payload.paths.find((path) => /\.(pdf|docx)$/i.test(path));
      const imagePath = event.payload.paths.find((path) => /\.(png|jpe?g|webp|gif)$/i.test(path));
      if (documentPath) void openPath(documentPath);
      else if (imagePath) void loadSealPath(imagePath);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isActive, openPath, loadSealPath]);

  useEffect(() => {
    if (kind !== 'pdf' || !sourceBytes) return;
    let cancelled = false;
    const task = pdfjs.getDocument({
      data: sourceBytes.slice(),
      cMapUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/cmaps/`, location.href).href,
      standardFontDataUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/standard_fonts/`, location.href).href,
      wasmUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/wasm/`, location.href).href,
      cMapPacked: true,
    });
    void (async () => {
      try {
        const document = await task.promise;
        if (cancelled) {
          await document.cleanup();
          return;
        }
        pdfRef.current = document;
        const geoms = new Map<number, PageBox>();
        const pages: PdfPageView[] = [];
        for (let pageNo = 1; pageNo <= document.numPages; pageNo += 1) {
          const page = await document.getPage(pageNo);
          const viewport = page.getViewport({ scale: 1 });
          const view = page.view;
          geoms.set(pageNo, {
            viewBox: [view[0], view[1], view[2], view[3]],
            rotation: page.rotate,
            userUnit: page.userUnit || 1,
          });
          pages.push({
            page: pageNo,
            width: viewport.width,
            height: viewport.height,
            scale: Math.min(2, 1400 / viewport.width),
          });
        }
        if (cancelled) return;
        geomRef.current = geoms;
        setPdfPages(pages);
      } catch {
        if (!cancelled) setError('无法打开该 PDF');
      }
    })();
    return () => {
      cancelled = true;
      void task.destroy();
      const current = pdfRef.current;
      pdfRef.current = null;
      void current?.cleanup();
    };
  }, [kind, sourceBytes]);

  useEffect(() => {
    const document = pdfRef.current;
    if (kind !== 'pdf' || !document || !pdfPages.length) return;
    let cancelled = false;
    const tasks: Array<{ cancel: () => void }> = [];
    void (async () => {
      for (const meta of pdfPages) {
        if (cancelled) return;
        const canvas = canvasMap.current.get(meta.page);
        if (!canvas) continue;
        const page = await document.getPage(meta.page);
        const viewport = page.getViewport({ scale: meta.scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) continue;
        const renderTask = page.render({ canvas, canvasContext: context, viewport });
        tasks.push(renderTask);
        try {
          await renderTask.promise;
        } catch {
          if (cancelled) return;
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const renderTask of tasks) renderTask.cancel();
    };
  }, [kind, pdfPages]);

  useEffect(() => {
    if (kind !== 'docx' || !sourceBytes || !docxHost.current) return;
    let cancelled = false;
    const host = docxHost.current;
    host.replaceChildren();
    setDocxSections([]);
    void (async () => {
      try {
        let preview: Uint8Array = sourceBytes.slice();
        try {
          preview = await flattenGroupedDrawings(preview);
        } catch {
          preview = sourceBytes.slice();
        }
        try {
          preview = await liftTextBoxTables(preview);
          preview = await repairSqueezedLines(preview);
          preview = await markDotLeaders(preview);
        } catch {
          // 版式修不了时仍显示其余页面
        }
        if (cancelled) return;
        await renderAsync(preview, host, undefined, {
          className: 'seal-page',
          inWrapper: true,
          breakPages: true,
          ignoreFonts: false,
          ignoreWidth: false,
          ignoreHeight: false,
        });
        if (cancelled) return;
        const images = [...host.querySelectorAll('img')];
        await Promise.all(images.map((image) => image.decode().catch(() => undefined)));
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        if (cancelled) return;
        fitPageImages(host);
        splitOverflowPages(host);
        layoutTabLeaders(host);
        const sections = [...host.querySelectorAll<HTMLElement>('section.seal-page')];
        sections.forEach((section, index) => {
          section.dataset.page = String(index + 1);
        });
        setDocxSections(sections);
      } catch {
        if (!cancelled) setError('无法打开该 Word');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, sourceBytes]);

  useEffect(() => () => {
    setImages((current) => {
      revokeImages(current);
      return current;
    });
  }, [revokeImages]);

  useEffect(() => {
    if (!isActive || !selectedId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Backspace' && event.key !== 'Delete') return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return;
      event.preventDefault();
      setSeals((current) => current.filter((seal) => seal.id !== selectedId));
      setSelectedId(null);
      setSaved(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, selectedId]);

  const chooseDocument = async () => {
    if (isTauriEnvironment()) {
      const path = await api.pickFileDialog('打开', false, ['pdf', 'docx']);
      if (path) await openPath(path);
      return;
    }
    docInput.current?.click();
  };

  const onDocumentInput = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    openSource(file.name, null, new Uint8Array(await file.arrayBuffer()));
  };

  const onDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    const documentFile = files.find((file) => /\.(pdf|docx)$/i.test(file.name));
    const imageFile = files.find((file) => /\.(png|jpe?g|webp|gif)$/i.test(file.name));
    if (documentFile) {
      openSource(documentFile.name, null, new Uint8Array(await documentFile.arrayBuffer()));
      return;
    }
    if (imageFile) await loadSealFile(imageFile);
  };

  const placeAt = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('[data-seal], button')) return;
    const page = pageElement(target);
    if (!page) return;
    const image = activeImage;
    if (!image) {
      setError('先选择印章');
      return;
    }
    const rect = page.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pageNo = Number(page.dataset.page);
    const pointX = (event.clientX - rect.left) / rect.width;
    const pointY = (event.clientY - rect.top) / rect.height;
    const pageAspect = rect.width / rect.height;
    const imageAspect = image.width / image.height;
    let width = 0.2;
    let height = (width * pageAspect) / imageAspect;
    if (height > 0.45) {
      height = 0.45;
      width = (height * imageAspect) / pageAspect;
    }
    const id = crypto.randomUUID();
    setSeals((current) => [...current, {
      id,
      page: pageNo,
      imageId: image.id,
      x: clamp(pointX - width / 2, 0, Math.max(0, 1 - width)),
      y: clamp(pointY - height / 2, 0, Math.max(0, 1 - height)),
      w: width,
      h: height,
    }]);
    setSelectedId(id);
    setError(null);
    setSaved(null);
  };

  const moveSeal = (event: React.PointerEvent, seal: SealMark) => {
    const drag = dragRef.current;
    if (!drag || drag.mode !== 'move' || drag.id !== seal.id) return;
    const page = pageElement(event.currentTarget);
    if (!page) return;
    const rect = page.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width - drag.dx, 0, Math.max(0, 1 - seal.w));
    const y = clamp((event.clientY - rect.top) / rect.height - drag.dy, 0, Math.max(0, 1 - seal.h));
    setSeals((current) => current.map((item) => (item.id === seal.id ? { ...item, x, y } : item)));
    setSaved(null);
  };

  const resizeSeal = (event: React.PointerEvent, seal: SealMark) => {
    const drag = dragRef.current;
    if (!drag || drag.mode !== 'resize' || drag.id !== seal.id) return;
    const page = pageElement(event.currentTarget);
    if (!page) return;
    const rect = page.getBoundingClientRect();
    const pageAspect = rect.width / rect.height;
    let width = clamp((event.clientX - rect.left) / rect.width - seal.x, 0.04, 1 - seal.x);
    let height = (width * pageAspect) / drag.aspect;
    if (seal.y + height > 1) {
      height = Math.max(0.04, 1 - seal.y);
      width = Math.min(1 - seal.x, (height * drag.aspect) / pageAspect);
    }
    setSeals((current) => current.map((item) => (item.id === seal.id ? { ...item, w: width, h: height } : item)));
    setSaved(null);
  };

  const exportFile = async () => {
    if (!sourceBytes || !kind || !seals.length) return;
    setExporting(true);
    setExportPage(0);
    setError(null);
    try {
      const imageBytes = new Map(Object.values(images).map((image) => [image.id, image.png]));
      const bytes = kind === 'pdf'
        ? await stampPdf(sourceBytes, seals, imageBytes, geomRef.current)
        : await exportDocxPages();
      const base = sourcePath ? pathWithoutExtension(sourcePath) : pathWithoutExtension(fileName);
      const output = `${base}_盖章.pdf`;
      await api.saveStampedFile(output, bytes);
      setSaved(getPathBasename(output));
    } catch (failure) {
      setSaved(null);
      setError(messageOf(failure, '导出失败'));
    } finally {
      setExporting(false);
      setExportPage(0);
    }
  };

  const exportDocxPages = async () => {
    const host = docxHost.current;
    const sheet = host?.parentElement;
    if (!host || !sheet) throw new Error('导出失败');
    const pages = [...host.querySelectorAll<HTMLElement>('section.seal-page')];
    if (!pages.length || pages.some((section, index) => Number(section.dataset.page) !== index + 1)) {
      throw new Error('导出失败');
    }
    const previousZoom = sheet.style.zoom;
    sheet.style.zoom = '1';
    const pdf = await PDFDocument.create();
    try {
      for (let index = 0; index < pages.length; index += 1) {
        const section = pages[index];
        setExportPage(index + 1);
        await nextFrame();
        const widthPt = (section.offsetWidth * 72) / 96;
        const heightPt = (section.offsetHeight * 72) / 96;
        const canvas = await html2canvas(section, {
          scale: 2,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
          width: section.offsetWidth,
          height: section.offsetHeight,
          imageSmoothingQuality: 'high',
          ignoreElements: (element) => element instanceof HTMLElement && element.dataset.exportIgnore === 'true',
          onclone: (_document, element) => {
            element.style.boxShadow = 'none';
            element.style.margin = '0';
            element.querySelectorAll<HTMLElement>('[data-seal]').forEach((node) => {
              node.classList.remove('ring-1', 'ring-inset', 'ring-indigo-500');
            });
          },
        });
        const png = await canvasToPng(canvas);
        canvas.width = 0;
        canvas.height = 0;
        await addPngPage(pdf, png, widthPt, heightPt);
      }
    } finally {
      sheet.style.zoom = previousZoom;
    }
    return pdf.save();
  };

  const pageCount = kind === 'pdf' ? pdfPages.length : docxSections.length;
  const renderSeals = (page: number) => seals.filter((seal) => seal.page === page).map((seal) => {
    const image = images[seal.imageId];
    if (!image) return null;
    const selected = seal.id === selectedId;
    return (
      <div
        key={seal.id}
        data-seal={seal.id}
        className={`absolute z-[2] cursor-move ${selected ? 'ring-1 ring-inset ring-indigo-500' : ''}`}
        style={{ left: `${seal.x * 100}%`, top: `${seal.y * 100}%`, width: `${seal.w * 100}%`, height: `${seal.h * 100}%` }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          event.preventDefault();
          const pageNode = pageElement(event.currentTarget);
          const rect = pageNode?.getBoundingClientRect();
          if (!rect?.width || !rect.height) return;
          dragRef.current = {
            mode: 'move',
            id: seal.id,
            dx: (event.clientX - rect.left) / rect.width - seal.x,
            dy: (event.clientY - rect.top) / rect.height - seal.y,
          };
          setSelectedId(seal.id);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => moveSeal(event, seal)}
        onPointerUp={() => {
          dragRef.current = null;
        }}
      >
        <img src={image.url} alt="" draggable={false} className="h-full w-full pointer-events-none" />
        {selected && (
          <>
            <button
              type="button"
              aria-label="移除"
              data-export-ignore="true"
              className="absolute right-0.5 top-0.5 h-4 w-4 rounded-sm bg-white/90 text-[10px] leading-4 text-slate-600"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                setSeals((current) => current.filter((item) => item.id !== seal.id));
                setSelectedId(null);
                setSaved(null);
              }}
            >
              ×
            </button>
            <button
              type="button"
              aria-label="调整大小"
              data-export-ignore="true"
              className="absolute bottom-0 right-0 h-2.5 w-2.5 cursor-nwse-resize border border-indigo-500 bg-white"
              onPointerDown={(event) => {
                event.stopPropagation();
                event.preventDefault();
                dragRef.current = { mode: 'resize', id: seal.id, aspect: image.width / image.height };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => resizeSeal(event, seal)}
              onPointerUp={() => {
                dragRef.current = null;
              }}
            />
          </>
        )}
      </div>
    );
  });

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-100 text-slate-800 dark:bg-slate-950 dark:text-slate-100">
      <div className="titlebar-drag flex h-11 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 dark:border-slate-800 dark:bg-slate-900">
        <button type="button" className={buttonClass} onClick={() => void chooseDocument()}>打开</button>
        <span className="min-w-0 flex-1 truncate text-xs text-slate-500">{fileName}</span>
        {(fileName || busy) && (
          <button type="button" className={buttonClass} aria-label="关闭" title="关闭" onClick={closeDocument}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {pageCount > 0 && <span className="text-[11px] text-slate-400">{pageCount} 页</span>}
        <button type="button" className={buttonClass} onClick={() => sealInput.current?.click()}>印章</button>
        {activeImage && (
          <img src={activeImage.url} alt="" className="h-6 w-6 object-contain" />
        )}
        <button type="button" className={buttonClass} aria-label="缩小" onClick={() => setZoom((value) => Math.max(0.6, Number((value - 0.1).toFixed(2))))}>
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="w-9 text-center text-[11px] text-slate-400">{Math.round(zoom * 100)}%</span>
        <button type="button" className={buttonClass} aria-label="放大" onClick={() => setZoom((value) => Math.min(2, Number((value + 0.1).toFixed(2))))}>
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className="titlebar-nodrag inline-flex h-7 items-center rounded-md bg-indigo-600 px-2.5 text-xs text-white disabled:opacity-40"
          disabled={!seals.length || exporting}
          onClick={() => void exportFile()}
        >
          {exporting ? (exportPage ? `${exportPage}/${pageCount}` : '导出中') : '导出'}
        </button>
      </div>
      {(error || saved) && (
        <div className={`shrink-0 px-3 py-1 text-xs ${error ? 'text-rose-600' : 'text-emerald-600'}`}>
          {error || `已保存 ${saved}`}
        </div>
      )}
      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 overflow-auto ${activeImage ? 'cursor-crosshair' : ''}`}
        onPointerDown={placeAt}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => void onDrop(event)}
      >
        <input ref={docInput} type="file" accept=".pdf,.docx,application/pdf" className="hidden" onChange={(event) => void onDocumentInput(event)} />
        <input
          ref={sealInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void loadSealFile(file);
          }}
        />
        {!sourceBytes && !busy && (
          <div className="flex h-full items-center justify-center">
            <button type="button" className={buttonClass} onClick={() => void chooseDocument()}>
              <Stamp className="h-3.5 w-3.5" />
              打开 PDF 或 Word
            </button>
          </div>
        )}
        {busy && <p className="px-3 py-2 text-xs text-slate-400">正在打开</p>}
        {kind === 'pdf' && sourceBytes && (
          <div className="flex flex-col items-center gap-4 py-4" style={{ zoom }}>
            {pdfPages.map((meta) => (
              <div
                key={meta.page}
                data-page={meta.page}
                className="relative bg-white shadow-sm"
                style={{ width: 'min(760px, calc(100% - 32px))', aspectRatio: `${meta.width} / ${meta.height}` }}
              >
                <canvas
                  ref={(node) => {
                    if (node) canvasMap.current.set(meta.page, node);
                    else canvasMap.current.delete(meta.page);
                  }}
                  className="absolute inset-0 h-full w-full"
                />
                {renderSeals(meta.page)}
              </div>
            ))}
          </div>
        )}
        {kind === 'docx' && (
          <div className="seal-docx py-4" style={{ zoom }}>
            <div ref={docxHost} />
            {docxSections.map((section) => createPortal(renderSeals(Number(section.dataset.page)), section))}
          </div>
        )}
      </div>
    </div>
  );
};

function nextFrame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('导出失败'));
        return;
      }
      blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
    }, 'image/png');
  });
}
