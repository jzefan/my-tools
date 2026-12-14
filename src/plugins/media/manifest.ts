import { Clock, MessageSquareText, Send, Share2, Users, Wrench } from 'lucide-react';
import type { SuitePlugin } from '../types';

export const plugin: SuitePlugin = {
  id: 'media',
  name: '自媒体分发',
  shortName: '分发',
  icon: Share2,
  defaultTab: 'media_publish',
  summary: '多平台短视频与图文一键分发、账号矩阵与互动管理',
  productName: 'MediaDesk',
  matchLaunch: (action) => (action.startsWith('media') ? action : null),
  load: () => import('./host'),
  subItems: [
    {
      id: 'media_publish',
      label: '一键发布',
      sublabel: '图文与视频多平台同步',
      icon: Send,
      color: 'text-indigo-500',
      activeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    },
    {
      id: 'media_accounts',
      label: '账号矩阵',
      sublabel: '多平台登录态与隔离',
      icon: Users,
      color: 'text-emerald-500',
      activeBg: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    },
    {
      id: 'media_tasks',
      label: '任务中心',
      sublabel: '发布进度与历史队列',
      icon: Clock,
      color: 'text-amber-500',
      activeBg: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    },
    {
      id: 'media_replies',
      label: '话术互动',
      sublabel: '快捷话术库与关键词回复',
      icon: MessageSquareText,
      color: 'text-violet-500',
      activeBg: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    },
    {
      id: 'media_tools',
      label: '媒体工具',
      sublabel: '文案优化与视频解析',
      icon: Wrench,
      color: 'text-slate-500',
      activeBg: 'bg-slate-100 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700',
    },
  ],
};
