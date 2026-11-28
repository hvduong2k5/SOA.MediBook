import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge/StatusBadge';
import './RealtimeConnectionBadge.css';

export type RealtimeStatus = 'connected' | 'reconnecting' | 'offline';

const STATUS_MAP: Record<RealtimeStatus, { label: string; tone: BadgeTone; icon: string }> = {
  connected: { label: 'Trực tuyến', tone: 'success', icon: '●' },
  reconnecting: { label: 'Đang đồng bộ lại', tone: 'warning', icon: '↻' },
  offline: { label: 'Mất kết nối', tone: 'danger', icon: '○' },
};

export function RealtimeConnectionBadge({ status }: { status: RealtimeStatus }) {
  const cfg = STATUS_MAP[status];
  return <StatusBadge label={cfg.label} tone={cfg.tone} icon={cfg.icon} />;
}
