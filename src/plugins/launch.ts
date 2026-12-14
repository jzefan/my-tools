import type { SuitePlugin } from './types';

export function resolveFromPlugins(
  plugins: Array<Pick<SuitePlugin, 'id' | 'defaultTab' | 'matchLaunch'>>,
  initialAction?: string,
): { suiteId: string; tab: string } {
  const defaultSuite = plugins[0];
  if (!defaultSuite) return { suiteId: 'docs', tab: 'merge' };
  if (!initialAction) return { suiteId: defaultSuite.id, tab: defaultSuite.defaultTab };
  for (const plugin of plugins) {
    const tab = plugin.matchLaunch(initialAction);
    if (tab) return { suiteId: plugin.id, tab };
  }
  return { suiteId: defaultSuite.id, tab: defaultSuite.defaultTab };
}
