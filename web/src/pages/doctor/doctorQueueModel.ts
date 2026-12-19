import type { QueueTicket } from '@/api/types';

export interface DoctorQueueSplit {
  waiting: QueueTicket[];
  active: QueueTicket[];
  completed: QueueTicket[];
  next: QueueTicket | null;
}

/**
 * Tách danh sách đã được server sắp xếp theo thứ tự
 * `priorityScore DESC, checkedInAt ASC, ticketNumber ASC`.
 * Không tự sort client — giữ nguyên thứ tự từ snapshot.
 */
export function splitDoctorQueue(tickets: QueueTicket[]): DoctorQueueSplit {
  const waiting: QueueTicket[] = [];
  const active: QueueTicket[] = [];
  const completed: QueueTicket[] = [];

  for (const ticket of tickets) {
    if (ticket.status === 'WAITING' || ticket.status === 'LATE') {
      waiting.push(ticket);
    } else if (ticket.status === 'CALLED' || ticket.status === 'IN_PROGRESS') {
      active.push(ticket);
    } else if (ticket.status === 'COMPLETED') {
      completed.push(ticket);
    }
  }

  return { waiting, active, completed, next: waiting[0] ?? null };
}

/** Che bớt tên bệnh nhân: giữ họ + tên đầu, phần còn lại thay bằng dấu chấm. */
export function maskPatientName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 2) return fullName.trim();
  const maskedRest = parts
    .slice(2)
    .map((part) => `${part[0]}.`)
    .join('');
  return `${parts[0]} ${parts[1]} ${maskedRest}`;
}
