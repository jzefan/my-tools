import { PaperView } from '../../components/paper/PaperView';
import type { PluginViewProps } from '../types';

export default function PaperHost({ tab, onTabChange, launch }: PluginViewProps) {
  return (
    <PaperView
      key={launch?.initial_paths?.[0] || 'default_paper'}
      initialFile={launch?.initial_paths?.[0]}
      activeSubTab={tab}
      onSubTabChange={onTabChange}
    />
  );
}
