import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeStatus } from '@/components/ui/RealtimeConnectionBadge/RealtimeConnectionBadge';
import { useRealtimeConnection } from './useRealtimeConnection';
import type { SnapshotTopic } from './sseTypes';

interface RealtimeContextValue {
  status: RealtimeStatus;
  lastSyncAt: string | null;
}

const RealtimeContext = createContext<RealtimeContextValue>({
  status: 'offline',
  lastSyncAt: null,
});

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const handleSnapshotInvalidated = useCallback(
    (topics: SnapshotTopic[]) => {
      for (const topic of topics) {
        void queryClient.invalidateQueries({ queryKey: [topic] });
        if (topic === 'appointments') {
          void queryClient.invalidateQueries({ queryKey: ['reception', 'checkin', 'appointments'] });
        }
      }
    },
    [queryClient],
  );

  const value = useRealtimeConnection({
    onSnapshotInvalidated: handleSnapshotInvalidated,
  });

  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}
