import { useEffect, useState } from 'react';
import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge/StatusBadge';
import './RealtimeConnectionBadge.css';

export type RealtimeStatus = 'connected' | 'reconnecting' | 'offline';

export interface RealtimeConnectionBadgeProps {
  status: RealtimeStatus;
  /** ISO timestamp of the last received event or heartbeat. */
  lastSyncAt?: string | null;
}

const STATUS_MAP: Record<RealtimeStatus, { label: string; tone: BadgeTone; icon: string }> = {
  connected: { label: 'Trực tuyến', tone: 'success', icon: '●' },
  reconnecting: { label: 'Đang đồng bộ lại', tone: 'warning', icon: '↻' },
  offline: { label: 'Mất kết nối', tone: 'danger', icon: '○' },
};

function formatSyncTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function RealtimeConnectionBadge({ status, lastSyncAt }: RealtimeConnectionBadgeProps) {
  const cfg = STATUS_MAP[status];

  // Live header clock: tick every second. The last-sync moment stays in the
  // tooltip (it only advances on SSE events / 25s heartbeats, which made the
  // previous sync-time-only display look frozen).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const clock = formatSyncTime(now.toISOString());

  return (
    <span className="realtime-badge" data-status={status}>
      <StatusBadge label={cfg.label} tone={cfg.tone} icon={cfg.icon} />
      <span
        className="realtime-badge__sync"
        title={lastSyncAt ? `Đồng bộ lần cuối: ${lastSyncAt}` : 'Giờ hiện tại'}
      >
        {clock}
      </span>
    </span>
  );
}
