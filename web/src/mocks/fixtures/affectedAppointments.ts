import type { ScheduleAffectedAppointment } from '@/api/types';

export const mockAffectedAppointmentsSeed: ScheduleAffectedAppointment[] = [
  {
    affectedId: 'aff00000-0000-4000-8000-000000000001',
    appointmentId: '70000000-0000-4000-8000-000000000001',
    scheduleId: '00000000-0000-4000-8000-000000000001',
    branchId: '20000000-0000-4000-8000-000000000001',
    doctorId: '40000000-0000-4000-8000-000000000001',
    changeType: 'CANCELLED',
    scheduledAt: '2026-12-08T01:30:00Z',
    detectedAt: '2026-12-05T08:15:00Z',
    resolvedAt: null,
  },
  {
    affectedId: 'aff00000-0000-4000-8000-000000000002',
    appointmentId: '70000000-0000-4000-8000-000000000199',
    scheduleId: '00000000-0000-4000-8000-000000000009',
    branchId: '20000000-0000-4000-8000-000000000002',
    doctorId: '40000000-0000-4000-8000-000000000003',
    changeType: 'LEAVE_APPROVED',
    scheduledAt: '2026-12-09T02:00:00Z',
    detectedAt: '2026-12-05T09:00:00Z',
    resolvedAt: null,
  },
];
