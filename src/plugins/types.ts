import type { ComponentType } from 'react';
import type { IntegrationStatus, LaunchContext } from '../types';
import type { SuiteConfig } from '../suites/types';

export interface PluginViewProps {
  tab: string;
  onTabChange: (tab: string) => void;
  launch: LaunchContext | null;
  active: boolean;
  integrationStatus: IntegrationStatus | null;
  refreshIntegrationStatus: () => void;
  onExit?: () => void;
}

export interface QuickMergeProps {
  initialDirectory: string;
  initialFiles: string[];
  onExpandToFullStudio: () => void;
  onClose: () => void;
}

export interface SuitePlugin extends SuiteConfig {
  fullscreen?: boolean;
  quickMerge?: boolean;
  matchLaunch: (action: string) => string | null;
  load: () => Promise<{ default: ComponentType<PluginViewProps> }>;
  loadQuickMerge?: () => Promise<{ default: ComponentType<QuickMergeProps> }>;
  onActivate?: () => void;
  onDeactivate?: () => void;
}
