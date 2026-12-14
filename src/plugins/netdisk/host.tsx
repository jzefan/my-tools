import { NetdiskView } from '../../components/netdisk/NetdiskView';
import type { PluginViewProps } from '../types';

export default function NetdiskHost({ tab, onTabChange }: PluginViewProps) {
  return <NetdiskView activeSubTab={tab} onSubTabChange={onTabChange} />;
}
