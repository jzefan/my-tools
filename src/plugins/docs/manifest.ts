import { ArrowLeftRight, Files, ImageDown, Layers, Minimize2, Settings, Sparkles, Stamp } from 'lucide-react';
import type { SuitePlugin } from '../types';

const DOC_TABS = ['merge', 'convert', 'compress', 'image-compress', 'watermark', 'seal', 'system'];

export const plugin: SuitePlugin = {
  id: 'docs',
  name: '文档处理',
  shortName: '文档',
  icon: Files,
  defaultTab: 'merge',
  summary: 'PDF 与文档合并、格式转换、压缩、水印与电子章',
  quickMerge: true,
  matchLaunch: (action) => (DOC_TABS.includes(action) ? action : null),
  load: () => import('./host'),
  loadQuickMerge: () => import('./quick-merge'),
  subItems: [
    {
      id: 'merge',
      label: '合并文件',
      sublabel: 'PDF / 图片 / Word',
      icon: Layers,
      color: 'text-indigo-500',
      activeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    },
    {
      id: 'convert',
      label: '格式转换',
      sublabel: 'Word 与 PDF / 图片互转',
      icon: ArrowLeftRight,
      color: 'text-blue-500',
      activeBg: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    },
    {
      id: 'compress',
      label: '压缩文档',
      sublabel: '优化文档体积',
      icon: Minimize2,
      color: 'text-emerald-500',
      activeBg: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    },
    {
      id: 'image-compress',
      label: '图片压缩',
      sublabel: 'JPG / PNG',
      icon: ImageDown,
      color: 'text-emerald-500',
      activeBg: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    },
    {
      id: 'watermark',
      label: '去除水印',
      sublabel: '清除文字与图层水印',
      icon: Sparkles,
      color: 'text-amber-500',
      activeBg: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    },
    {
      id: 'seal',
      label: '电子章',
      sublabel: 'PDF / Word',
      icon: Stamp,
      color: 'text-rose-500',
      activeBg: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    },
    {
      id: 'system',
      label: '系统右键集成',
      sublabel: '访达 / Windows 菜单',
      icon: Settings,
      color: 'text-slate-500',
      activeBg: 'bg-slate-100 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700',
    },
  ],
};
