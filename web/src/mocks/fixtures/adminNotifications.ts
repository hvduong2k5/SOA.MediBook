import type {
  NotificationAuditLog,
  NotificationChannelConfig,
  NotificationDeliveryLog,
  NotificationTemplateConfig,
  ReminderAttempt,
  ReminderJob,
} from '@/api/types';

export const mockNotificationChannelsSeed: NotificationChannelConfig[] = [
  {
    notificationChannelId: 'ch-email-01',
    channelType: 'EMAIL',
    name: 'Email',
    providerLabel: 'SMTP Provider active',
    enabled: true,
    status: 'ACTIVE',
  },
  {
    notificationChannelId: 'ch-sms-01',
    channelType: 'SMS',
    name: 'SMS',
    providerLabel: 'Brandname Gateway',
    enabled: true,
    status: 'ACTIVE',
  },
  {
    notificationChannelId: 'ch-inapp-01',
    channelType: 'IN_APP',
    name: 'In-app',
    providerLabel: 'WebSocket / SSE realtime',
    enabled: true,
    status: 'ACTIVE',
  },
];

export const mockNotificationTemplatesSeed: NotificationTemplateConfig[] = [
  {
    notificationTemplateId: 'tpl-remind-01',
    code: 'TPL-REMIND',
    name: 'Appointment reminder',
    channelType: 'EMAIL',
    bodyTemplate:
      'Xin chào {{patientName}}, bạn có lịch khám vào {{appointmentTime}} tại {{branchName}} với {{doctorName}}.',
    variables: ['{{patientName}}', '{{appointmentTime}}', '{{doctorName}}', '{{branchName}}'],
    status: 'ACTIVE',
  },
  {
    notificationTemplateId: 'tpl-followup-02',
    code: 'TPL-FOLLOWUP',
    name: 'Follow-up reminder',
    channelType: 'SMS',
    bodyTemplate: 'Nhắc lịch tái khám cho {{patientName}} vào {{appointmentTime}}.',
    variables: ['{{patientName}}', '{{appointmentTime}}'],
    status: 'ACTIVE',
  },
];

export const mockReminderJobsSeed: ReminderJob[] = [
  {
    reminderJobId: 'job-rm-001',
    jobCode: 'RM-001',
    jobType: 'Nhắc lịch',
    notificationId: 'notif-001',
    scheduledAt: '2026-12-05T08:00:00Z',
    status: 'SCHEDULED',
    channelType: 'EMAIL',
    targetLabel: 'patient01@clinic.vn',
  },
  {
    reminderJobId: 'job-rm-002',
    jobCode: 'RM-002',
    jobType: 'Nhắc lịch',
    notificationId: 'notif-002',
    scheduledAt: '2026-12-04T06:00:00Z',
    status: 'SENT',
    channelType: 'IN_APP',
    targetLabel: 'Nguyễn Minh Anh',
  },
  {
    reminderJobId: 'job-rm-003',
    jobCode: 'RM-003',
    jobType: 'Tái khám',
    notificationId: 'notif-003',
    scheduledAt: '2026-12-08T08:00:00Z',
    status: 'RETRY',
    channelType: 'SMS',
    targetLabel: '0901234001',
  },
];

export const mockReminderAttemptsSeed: ReminderAttempt[] = [
  {
    attemptId: 'att-001',
    reminderJobId: 'job-rm-002',
    attemptNumber: 1,
    status: 'SUCCESS',
    attemptedAt: '2026-12-04T06:00:03Z',
  },
  {
    attemptId: 'att-002',
    reminderJobId: 'job-rm-003',
    attemptNumber: 1,
    status: 'FAILED',
    attemptedAt: '2026-12-04T07:10:00Z',
    errorMessage: 'SMS_GATEWAY_TIMEOUT: Không kết nối được gateway (không rollback appointment)',
  },
];

export const mockDeliveryLogsSeed: NotificationDeliveryLog[] = [
  {
    deliveryLogId: 'dl-001',
    notificationId: 'notif-001',
    channelType: 'EMAIL',
    attemptCount: 1,
    status: 'DELIVERED',
    lastAttemptAt: '2026-12-04T07:00:00Z',
  },
  {
    deliveryLogId: 'dl-002',
    notificationId: 'notif-002',
    channelType: 'IN_APP',
    attemptCount: 1,
    status: 'DELIVERED',
    lastAttemptAt: '2026-12-04T06:00:03Z',
  },
  {
    deliveryLogId: 'dl-003',
    notificationId: 'notif-003',
    channelType: 'SMS',
    attemptCount: 2,
    status: 'RETRYING',
    errorMessage: 'SMS_GATEWAY_TIMEOUT',
    lastAttemptAt: '2026-12-04T07:10:00Z',
  },
];

export const mockNotificationAuditLogsSeed: NotificationAuditLog[] = [
  {
    id: 'AUD-NOTIF-001',
    occurredAt: '2026-12-04T08:00:00Z',
    actorUserId: '00000000-0000-4000-8000-000000000104',
    actorEmail: 'admin.demo@medibook.local',
    action: 'UPDATE_TEMPLATE',
    channelType: 'EMAIL',
    templateCode: 'TPL-REMIND',
    detail: 'Cập nhật mẫu thông báo Appointment reminder',
  },
];
