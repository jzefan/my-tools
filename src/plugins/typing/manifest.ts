import { BarChart3, BookMarked, BookOpen, Keyboard, Timer } from 'lucide-react';
import { enterTypingFullscreen, leaveTypingFullscreen } from '../../typing/fullscreen';
import type { SuitePlugin } from '../types';

export const plugin: SuitePlugin = {
  id: 'typing',
  name: '打字记词',
  shortName: '记词',
  icon: Keyboard,
  defaultTab: 'typing',
  summary: '边打字边记英语单词',
  fullscreen: true,
  matchLaunch: (action) => (action.startsWith('typing') ? action : null),
  load: () => import('./host'),
  onActivate: () => {
    void enterTypingFullscreen();
  },
  onDeactivate: () => {
    void leaveTypingFullscreen();
  },
  subItems: [
    {
      id: 'typing',
      label: '今日',
      sublabel: '热身与继续',
      icon: Timer,
      color: 'text-indigo-500',
      activeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    },
    {
      id: 'typing_lesson',
      label: '课程',
      sublabel: '八关指法',
      icon: Keyboard,
      color: 'text-emerald-500',
      activeBg: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    },
    {
      id: 'typing_words',
      label: '单词',
      sublabel: '跟打、默写、听写',
      icon: BookOpen,
      color: 'text-amber-500',
      activeBg: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    },
    {
      id: 'typing_read',
      label: '短文',
      sublabel: '逐句跟打',
      icon: BookMarked,
      color: 'text-violet-500',
      activeBg: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    },
    {
      id: 'typing_stats',
      label: '记录',
      sublabel: '速度、准确率、错键',
      icon: BarChart3,
      color: 'text-slate-500',
      activeBg: 'bg-slate-100 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700',
    },
  ],
};
