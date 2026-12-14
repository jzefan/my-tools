import { useRef, useState, type ChangeEvent } from 'react';
import { ArrowRight, Download, FileImage, FolderOpen, ImageDown, LoaderCircle } from 'lucide-react';
import { api, isTauriEnvironment } from '../services/api';
import { formatFileSize } from '../utils/format';
import { compressImage, getImageFormat, type CompressedImage, type ImageFormat } from '../utils/imageCompression';

const SECONDARY_BUTTON = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer disabled:cursor-default';

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : fallback;
}

export function ImageCompressView() {
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<{ file: File; format: ImageFormat } | null>(null);
  const [quality, setQuality] = useState(75);
  const [maxEdge, setMaxEdge] = useState(0);
  const [pending, setPending] = useState<'compress' | 'save' | null>(null);
  const [result, setResult] = useState<CompressedImage | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);

  const desktop = isTauriEnvironment();

  const clearResult = () => {
    setResult(null);
    setSavedPath(null);
    setFeedback(null);
  };

  const selectImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    clearResult();
    const format = getImageFormat(file.name);
    if (!format) {
      setSource(null);
      setFeedback({ message: '请选择 JPG 或 PNG 图片', error: true });
      return;
    }
    setSource({ file, format });
  };

  const handleCompress = async () => {
    if (!source || pending) return;
    clearResult();
    setPending('compress');
    try {
      const compressed = await compressImage(source.file, source.format, quality, maxEdge);
      if (compressed.blob.size < source.file.size) {
        setResult(compressed);
      } else {
        setFeedback({ message: '当前设置未减小文件体积' });
      }
    } catch (error) {
      setFeedback({ message: errorMessage(error, '压缩失败'), error: true });
    } finally {
      setPending(null);
    }
  };

  const handleSave = async () => {
    if (!source || !result || pending) return;
    setPending('save');
    setFeedback(null);
    try {
      const filename = source.file.name.replace(/(\.(?:jpe?g|png))$/i, '_压缩$1');
      const path = await api.saveCompressedImage(filename, result.blob);
      if (path) setSavedPath(path);
    } catch (error) {
      setFeedback({ message: errorMessage(error, '保存失败'), error: true });
    } finally {
      setPending(null);
    }
  };

  const revealSavedImage = async (path: string) => {
    try {
      await api.revealInFinder(path);
    } catch (error) {
      setFeedback({ message: errorMessage(error, '无法打开文件夹'), error: true });
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50/50 dark:bg-slate-950">
      <div className="titlebar-nodrag mx-auto w-full max-w-3xl space-y-4 p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100">
          <ImageDown className="size-5 text-emerald-500" aria-hidden="true" />
          图片压缩
        </h2>

        <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200/80 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3 px-4 py-3.5">
            <FileImage className="size-5 shrink-0 text-slate-400" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100" title={source?.file.name}>
                {source?.file.name ?? '待压缩图片'}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {source ? formatFileSize(source.file.size) : 'JPG / PNG'}
              </div>
            </div>
            <input ref={input} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" hidden onChange={selectImage} />
            <button type="button" className={`${SECONDARY_BUTTON} shrink-0`} disabled={pending !== null} onClick={() => input.current?.click()}>
              {source ? '更换图片' : '选择图片'}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-x-6 gap-y-3 px-4 py-3.5">
            {source?.format === 'jpg' && (
              <label className="w-44 space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span className="flex justify-between">
                  <span>JPG 画质</span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">{quality}%</span>
                </span>
                <input
                  type="range"
                  aria-label="JPG 画质"
                  min={10}
                  max={100}
                  value={quality}
                  disabled={pending !== null}
                  onChange={(event) => { setQuality(Number(event.target.value)); clearResult(); }}
                  className="block h-7 w-full accent-emerald-600 enabled:cursor-pointer disabled:opacity-50"
                />
              </label>
            )}
            <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              最长边
              <select
                value={maxEdge}
                disabled={pending !== null}
                onChange={(event) => { setMaxEdge(Number(event.target.value)); clearResult(); }}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900 disabled:opacity-50"
              >
                <option value={0}>保持原尺寸</option>
                <option value={2560}>2560 px</option>
                <option value={1920}>1920 px</option>
                <option value={1280}>1280 px</option>
                <option value={960}>960 px</option>
              </select>
            </label>
            <button
              type="button"
              className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer disabled:cursor-default"
              disabled={!source || pending !== null}
              onClick={handleCompress}
            >
              {pending === 'compress' && <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />}
              {pending === 'compress' ? '压缩中' : '开始压缩'}
            </button>
          </div>
        </div>

        {result && source && (
          <div className="space-y-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-3 dark:border-emerald-900/80 dark:bg-emerald-950/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1" role="status">
                <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                  <span className="text-slate-600 dark:text-slate-400">{formatFileSize(source.file.size)}</span>
                  <ArrowRight className="size-3.5 text-slate-400" aria-hidden="true" />
                  <span className="font-semibold text-slate-800 dark:text-slate-100">{formatFileSize(result.blob.size)}</span>
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    减小 {((1 - result.blob.size / source.file.size) * 100).toFixed(1)}%
                  </span>
                </div>
                <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{result.width} × {result.height} px</p>
              </div>
              <button type="button" className={SECONDARY_BUTTON} disabled={pending !== null} onClick={handleSave}>
                <Download className="size-3.5" aria-hidden="true" />
                {pending === 'save' ? '保存中' : desktop ? '另存为' : '下载图片'}
              </button>
            </div>
            {savedPath && (
              <div className="flex items-center gap-2 border-t border-emerald-200/70 pt-2 dark:border-emerald-900/70">
                <p className="min-w-0 flex-1 truncate text-xs text-slate-600 dark:text-slate-400" role="status" title={savedPath}>已保存至 {savedPath}</p>
                <button type="button" className={`${SECONDARY_BUTTON} shrink-0`} onClick={() => void revealSavedImage(savedPath)}>
                  <FolderOpen className="size-3.5" aria-hidden="true" />
                  在文件夹中显示
                </button>
              </div>
            )}
          </div>
        )}
        {feedback && (
          <p role={feedback.error ? 'alert' : 'status'} className={`text-xs ${feedback.error ? 'text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}`}>
            {feedback.message}
          </p>
        )}
      </div>
    </div>
  );
}
