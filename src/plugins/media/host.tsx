import { MediaView } from '../../components/media/MediaView';
import type { PluginViewProps } from '../types';

export default function MediaHost({ tab, onTabChange }: PluginViewProps) {
  return <MediaView activeSubTab={tab} onSubTabChange={onTabChange} />;
}
