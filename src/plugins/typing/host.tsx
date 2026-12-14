import { TypingView } from '../../components/typing/TypingView';
import type { PluginViewProps } from '../types';

export default function TypingHost({ tab, active, onExit }: PluginViewProps) {
  return <TypingView activeSubTab={tab} isActive={active} onExit={onExit} />;
}
