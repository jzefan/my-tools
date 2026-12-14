import { BookMarked, BookOpen, FileEdit, Library } from 'lucide-react';
import type { SuitePlugin } from '../types';

export const plugin: SuitePlugin = {
  id: 'paper',
  name: '论文研读',
  shortName: '论文',
  icon: BookOpen,
  defaultTab: 'paper',
  summary: '文献研读、全文高亮批注、AI 学术问答与手稿工作台',
  productName: 'PaperDesk',
  matchLaunch: (action) => (action === 'paper' ? 'paper' : null),
  load: () => import('./host'),
  subItems: [
    {
      id: 'paper_library',
      label: '文献资料库',
      sublabel: '管理已导入文献与元数据',
      icon: Library,
      color: 'text-teal-500',
      activeBg: 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800',
    },
    {
      id: 'paper_reader',
      label: '阅读与批注',
      sublabel: '全文导读、批注与 AI 问答',
      icon: BookMarked,
      color: 'text-indigo-500',
      activeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    },
    {
      id: 'paper_editor',
      label: '手稿工作台',
      sublabel: '草稿撰写与 AI 学术润色',
      icon: FileEdit,
      color: 'text-violet-500',
      activeBg: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    },
  ],
};
