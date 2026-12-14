import { Bookmark, Cloud, Search, Settings } from 'lucide-react';
import type { SuitePlugin } from '../types';

const NETDISK_TABS = ['netdisk', 'netdisk_saved', 'netdisk_sources'];

export const plugin: SuitePlugin = {
  id: 'netdisk',
  name: '网盘搜索',
  shortName: '网盘',
  icon: Cloud,
  defaultTab: 'netdisk',
  summary: '百度、阿里、夸克等网盘资源搜索与收藏',
  matchLaunch: (action) => (NETDISK_TABS.includes(action) ? action : null),
  load: () => import('./host'),
  subItems: [
    {
      id: 'netdisk',
      label: '资源搜索',
      sublabel: '搜索主流网盘资源',
      icon: Search,
      color: 'text-indigo-500',
      activeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    },
    {
      id: 'netdisk_saved',
      label: '我的收藏',
      sublabel: '已收藏的分享链接',
      icon: Bookmark,
      color: 'text-indigo-500',
      activeBg: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    },
    {
      id: 'netdisk_sources',
      label: '搜索源',
      sublabel: '管理搜索服务',
      icon: Settings,
      color: 'text-slate-500',
      activeBg: 'bg-slate-100 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700',
    },
  ],
};
