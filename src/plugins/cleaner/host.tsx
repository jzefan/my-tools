import { DiskCleanerView } from '../../components/cleaner/DiskCleanerView';
import type { PluginViewProps } from '../types';

export default function CleanerHost({ tab }: PluginViewProps) {
  return <DiskCleanerView activeSubTab={tab} />;
}
