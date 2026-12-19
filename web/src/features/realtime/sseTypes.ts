/**
 * SSE event type names received from /api/v1/realtime/stream.
 * Names are signal-only projections — no PHI in payloads.
 */
export type SseEventType =
  | 'appointment.updated'
  | 'queue.ticket.updated'
  | 'queue.ticket.called'
  | 'queue.board.updated'
  | 'doctor.status.updated'
  | 'medical-record.published'
  | 'notification.created';

/** Minimal parsed SSE frame. */
export interface SseFrame {
  event: SseEventType | string; // unknown types are logged then discarded
  data: string;
  id?: string;
  retry?: number;
}

/** Topics a consumer can subscribe to for cache invalidation. */
export type SnapshotTopic =
  | 'appointments'
  | 'queue-tickets'
  | 'notifications'
  | 'encounters';

/** Callback fired when a snapshot should be refetched. */
export type OnSnapshotInvalidated = (topics: SnapshotTopic[]) => void;

/** Map: SSE event type → snapshot topics to invalidate. */
export const EVENT_TOPIC_MAP: Record<SseEventType, SnapshotTopic[]> = {
  'appointment.updated': ['appointments'],
  'queue.ticket.updated': ['queue-tickets', 'appointments'],
  'queue.ticket.called': ['queue-tickets'],
  'queue.board.updated': ['queue-tickets'],
  'doctor.status.updated': ['queue-tickets'],
  'medical-record.published': ['encounters'],
  'notification.created': ['notifications'],
};

export const KNOWN_EVENT_TYPES = new Set<string>(Object.keys(EVENT_TOPIC_MAP));
