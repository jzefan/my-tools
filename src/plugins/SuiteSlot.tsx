import { lazy, Suspense, useMemo } from 'react';
import { LoadingState } from '../components/common/LoadingState';
import { TabErrorBoundary } from '../components/common/TabErrorBoundary';
import type { PluginViewProps, SuitePlugin } from './types';

export function SuiteSlot({
  plugin,
  active,
  ...viewProps
}: { plugin: SuitePlugin; active: boolean } & PluginViewProps) {
  const View = useMemo(() => lazy(plugin.load), [plugin]);
  return (
    <Suspense
      fallback={
        active ? (
          <div className="flex-1 flex items-center justify-center">
            <LoadingState label="加载中..." />
          </div>
        ) : null
      }
    >
      <div className={`h-full min-h-0 flex-col flex-1 ${active ? 'flex' : 'hidden'}`}>
        <TabErrorBoundary tabName={plugin.name}>
          <View {...viewProps} active={active} />
        </TabErrorBoundary>
      </div>
    </Suspense>
  );
}
