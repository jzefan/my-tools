import { lazy, Suspense, useMemo } from 'react';
import { LoadingState } from '../components/common/LoadingState';
import type { LaunchContext } from '../types';
import type { SuitePlugin } from './types';

export function QuickMergeScreen({
  plugin,
  launch,
  onExpand,
  onClose,
}: {
  plugin: SuitePlugin;
  launch: LaunchContext | null;
  onExpand: () => void;
  onClose: () => void;
}) {
  const View = useMemo(
    () => (plugin.loadQuickMerge ? lazy(plugin.loadQuickMerge) : null),
    [plugin],
  );
  if (!View) return null;
  return (
    <div className="h-screen w-screen overflow-hidden antialiased font-sans">
      <Suspense
        fallback={
          <div className="h-full flex items-center justify-center">
            <LoadingState label="加载中..." />
          </div>
        }
      >
        <View
          key={launch?.initial_directory || 'quick_merge'}
          initialDirectory={launch?.initial_directory || ''}
          initialFiles={launch?.initial_paths || []}
          onExpandToFullStudio={onExpand}
          onClose={onClose}
        />
      </Suspense>
    </div>
  );
}
