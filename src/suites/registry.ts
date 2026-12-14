import { plugins } from 'virtual:suites';
import { resolveFromPlugins } from '../plugins/launch';
import type { SuitePlugin } from '../plugins/types';
import type { ActiveTabId, SuiteId, SuiteSubItem } from './types';

export function getEnabledSuiteIds(): string[] {
  return plugins.map((plugin) => plugin.id);
}

export function isSuiteEnabled(suiteId: SuiteId): boolean {
  return plugins.some((plugin) => plugin.id === suiteId);
}

export function getEnabledSuites(): SuitePlugin[] {
  return plugins;
}

export function getDefaultSuite(): SuitePlugin {
  const suite = plugins[0];
  if (!suite) throw new Error('没有启用的功能模块');
  return suite;
}

export function findSuiteByTab(tab: ActiveTabId): SuitePlugin {
  for (const suite of plugins) {
    if (suite.defaultTab === tab) return suite;
    if (suite.subItems?.some((sub: SuiteSubItem) => sub.id === tab)) return suite;
  }
  return getDefaultSuite();
}

export function resolveLaunchTarget(initialAction?: string): {
  suiteId: SuiteId;
  tab: ActiveTabId;
} {
  return resolveFromPlugins(plugins, initialAction);
}
