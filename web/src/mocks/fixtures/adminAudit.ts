import type { ServiceAuditLogEntry } from '@/api/types';

export const mockProviderAuditLogsSeed: ServiceAuditLogEntry[] = [
  {
    id: 'AUD-PROV-001',
    occurredAt: '2026-12-04T08:10:00Z',
    service: 'PROVIDER',
    actorUserId: '00000000-0000-4000-8000-000000000104',
    actorLabel: 'admin.demo@medibook.local',
    action: 'PUBLISH_SCHEDULE',
    branchId: '20000000-0000-4000-8000-000000000001',
    resourceId: 'schedule-40000000-am',
    result: 'SUCCESS',
    detail: 'Publish lịch BS. Nguyễn Minh An tại Cơ sở 1 (CS1-HCM)',
  },
  {
    id: 'AUD-PROV-002',
    occurredAt: '2026-12-03T15:20:00Z',
    service: 'PROVIDER',
    actorUserId: '00000000-0000-4000-8000-000000000104',
    actorLabel: 'admin.demo@medibook.local',
    action: 'UPDATE_SERVICE_PRICE',
    branchId: '20000000-0000-4000-8000-000000000002',
    resourceId: '50000000-0000-4000-8000-000000000001',
    result: 'SUCCESS',
    detail: 'Cập nhật cấu hình giá dịch vụ tại Cơ sở 2 (CS2-HN)',
  },
];

export const mockPatientAuditLogsSeed: ServiceAuditLogEntry[] = [
  {
    id: 'AUD-PAT-001',
    occurredAt: '2026-12-04T07:30:00Z',
    service: 'PATIENT',
    actorUserId: '00000000-0000-4000-8000-000000000103',
    actorLabel: 'reception.demo@medibook.local',
    action: 'VERIFY_PATIENT_PROFILE',
    branchId: '20000000-0000-4000-8000-000000000001',
    resourceId: '00000000-0000-4000-8000-000000000201',
    result: 'SUCCESS',
    detail: 'Xác minh hồ sơ hành chính bệnh nhân BN-2026-0001 (không chứa PHI)',
  },
];

export const mockSchedulingAuditLogsSeed: ServiceAuditLogEntry[] = [
  {
    id: 'AUD-SCH-001',
    occurredAt: '2026-12-04T08:05:00Z',
    service: 'SCHEDULING',
    actorUserId: '00000000-0000-4000-8000-000000000103',
    actorLabel: 'reception.demo@medibook.local',
    action: 'QUEUE_DISPATCH',
    branchId: '20000000-0000-4000-8000-000000000001',
    resourceId: 'ticket-a012',
    result: 'SUCCESS',
    detail: 'Điều phối lượt khám A012 tại Cơ sở 1 (CS1-HCM)',
  },
  {
    id: 'AUD-SCH-002',
    occurredAt: '2026-12-04T09:15:00Z',
    service: 'SCHEDULING',
    actorUserId: '00000000-0000-4000-8000-000000000104',
    actorLabel: 'admin.demo@medibook.local',
    action: 'UPDATE_QUEUE_POLICY',
    branchId: '20000000-0000-4000-8000-000000000002',
    resourceId: 'qp-default',
    result: 'SUCCESS',
    detail: 'Cập nhật grace period 15 phút tại Cơ sở 2 (CS2-HN)',
  },
];
