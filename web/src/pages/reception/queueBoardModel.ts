import type { QueueTicket, QueueTicketSource } from '@/api/types';

/** Ngày làm việc theo giờ địa phương, dạng YYYY-MM-DD. */
export function todayYmd(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Comparator thứ tự hàng đợi do server quyết định. */
function compareQueueTickets(a: QueueTicket, b: QueueTicket): number {
  const byPriority = (b.priorityScore ?? 0) - (a.priorityScore ?? 0);
  if (byPriority !== 0) return byPriority;
  const byCheckedIn = new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime();
  if (byCheckedIn !== 0) return byCheckedIn;
  return a.ticketNumber - b.ticketNumber;
}

/**
 * Hợp nhất các nhóm đã được server sắp xếp, giữ đúng thứ tự
 * `priorityScore DESC, checkedInAt ASC, ticketNumber ASC`.
 * Không dùng Array.prototype.sort để tránh lệch thứ tự server.
 */
export function mergeQueueOrdered(groups: QueueTicket[][]): QueueTicket[] {
  const heads = groups.map(() => 0);
  const result: QueueTicket[] = [];

  for (;;) {
    let pick = -1;
    for (let index = 0; index < groups.length; index += 1) {
      const head = heads[index] ?? 0;
      const group = groups[index] ?? [];
      const candidate = group[head];
      if (!candidate) continue;
      if (pick === -1) {
        pick = index;
        continue;
      }
      const current = groups[pick]?.[heads[pick] ?? 0];
      if (current && compareQueueTickets(candidate, current) < 0) {
        pick = index;
      }
    }
    if (pick === -1) break;
    const head = heads[pick] ?? 0;
    const picked = groups[pick]?.[head];
    if (!picked) break;
    result.push(picked);
    heads[pick] = head + 1;
  }

  return result;
}

export interface QueueBoardLanes {
  unassigned: QueueTicket[];
  assigned: QueueTicket[];
  inRoom: QueueTicket[];
}

/**
 * Lane 1: đang chờ/trễ nhưng chưa có phòng.
 * Lane 2: đang chờ/trễ đã có phòng.
 * Lane 3: đã gọi vào / đang khám (chỉ xem).
 */
export function splitQueueLanes(
  mergedWaiting: QueueTicket[],
  called: QueueTicket[],
  inProgress: QueueTicket[],
): QueueBoardLanes {
  return {
    unassigned: mergedWaiting.filter((ticket) => !ticket.roomId),
    assigned: mergedWaiting.filter((ticket) => Boolean(ticket.roomId)),
    inRoom: [...called, ...inProgress],
  };
}

/** Nhãn ưu tiên theo policy 300/200/100; điểm khác là "Tuỳ chỉnh". */
export function priorityLabel(score: number, source?: QueueTicketSource): string {
  if (score === 300) return '300 • Đúng giờ';
  if (score === 200) return '200 • Đến trễ';
  if (score === 100) {
    return source === undefined || source === 'WALK_IN'
      ? '100 • Walk-in'
      : '100 • Tuỳ chỉnh';
  }
  return `${score} • Tuỳ chỉnh`;
}

/** Tên bệnh nhân fallback khi không join được hồ sơ. */
export function fallbackPatientName(patientId: string): string {
  return `BN • ${patientId.slice(0, 6)}`;
}

/** Giờ check-in theo giờ địa phương, dạng HH:mm. */
export function formatCheckInTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
