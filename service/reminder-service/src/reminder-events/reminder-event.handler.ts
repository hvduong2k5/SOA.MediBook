import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DomainEvent, UUID_PATTERN } from './domain-event';
import { RecipientAccountResolver } from './recipient-account.resolver';
import { RealtimeNotification } from '../realtime/realtime-projection';

export interface EventHandlingResult {
  outcome: 'processed' | 'duplicate';
  notifications: RealtimeNotification[];
}

type Notice = { userId: string; type: string; appointmentId?: string; queueTicketId?: string; encounterId?: string };
type ReminderTarget = { type: 'APPOINTMENT' | 'FOLLOW_UP'; id: string; userId: string; startsAt: string; timezone: string; appointmentStatus?: string };

const NOTICE_TEXT: Record<string, [string, string]> = {
  PATIENT_WELCOME: ['Chào mừng bạn đến MediBook', 'Hồ sơ MediBook của bạn đã sẵn sàng.'],
  APPOINTMENT_CONFIRMED: ['Lịch khám đã được xác nhận', 'Lịch khám của bạn đã được xác nhận.'],
  APPOINTMENT_UPDATED: ['Lịch khám đã thay đổi', 'Lịch khám của bạn đã thay đổi. Vui lòng kiểm tra thời gian mới.'],
  APPOINTMENT_CANCELLED: ['Lịch khám đã hủy', 'Lịch khám của bạn đã được hủy.'],
  APPOINTMENT_EXPIRED: ['Lịch hẹn đã hết hạn', 'Lịch hẹn của bạn đã hết hạn.'],
  PATIENT_CHECKED_IN: ['Bệnh nhân đã check-in', 'Một bệnh nhân đã check-in và đang chờ khám.'],
  PATIENT_WALK_IN_REGISTERED: ['Bệnh nhân đã đăng ký tại quầy', 'Một bệnh nhân đã được thêm vào hàng đợi.'],
  QUEUE_TICKET_CALLED: ['Đã đến lượt khám', 'Đã đến lượt bạn. Vui lòng đến phòng khám.'],
  QUEUE_TICKET_STARTED: ['Lượt khám đã bắt đầu', 'Lượt khám của bạn đã bắt đầu.'],
  QUEUE_TICKET_DISPATCHED: ['Lượt khám đã được điều phối', 'Lượt khám của bạn đã được điều phối.'],
  QUEUE_TICKET_REORDERED: ['Hàng đợi đã cập nhật', 'Vị trí hàng đợi của bạn đã thay đổi.'],
  MEDICAL_RECORD_PUBLISHED: ['Kết quả khám đã sẵn sàng', 'Kết quả khám đã được công bố. Đăng nhập để xem thông tin được phép truy cập.'],
  FOLLOW_UP_RECOMMENDED: ['Nhắc tái khám', 'Đã đến thời gian nhắc tái khám theo lịch của bạn.'],
};

const PATIENT_RECIPIENT_EVENTS = new Set([
  'scheduling.appointment.created.v1', 'scheduling.appointment.confirmed.v1',
  'scheduling.appointment.rescheduled.v1', 'scheduling.appointment.cancelled.v1',
  'scheduling.appointment.expired.v1', 'queue.ticket.called.v1', 'queue.ticket.started.v1',
  'queue.ticket.dispatched.v1', 'queue.ticket.reordered.v1', 'clinical.encounter.published.v1',
  'clinical.follow-up.recommended.v1',
]);
const DOCTOR_RECIPIENT_EVENTS = new Set(['queue.patient.checked-in.v1', 'queue.walk-in.registered.v1']);

@Injectable()
export class ReminderEventHandler {
  private readonly recipientAccounts: RecipientAccountResolver;

  constructor(@InjectDataSource() private readonly dataSource: DataSource, @Inject(ConfigService) private readonly config: ConfigService) {
    this.recipientAccounts = new RecipientAccountResolver(config);
  }

  async handle(event: DomainEvent): Promise<EventHandlingResult> {
    return this.dataSource.transaction(async (manager) => {
      const inserted = await manager.query(
        `INSERT INTO processed_events (consumer_name, event_id, event_type, status)
         VALUES ('reminder-service', $1, $2, 'PROCESSING')
         ON CONFLICT (consumer_name, event_id) DO NOTHING RETURNING event_id`,
        [event.eventId, event.eventType],
      ) as Array<{ event_id: string }>;
      if (!inserted.length) {
        const existing = await manager.query(
          `SELECT notification_id, recipient_user_id, notification_type, created_at
           FROM notifications WHERE source_event_id = $1`, [event.eventId],
        ) as Array<{ notification_id: string; recipient_user_id: string; notification_type: string; created_at: Date | string }>;
        return { outcome: 'duplicate', notifications: existing.map((row) => ({
          notificationId: row.notification_id, userId: row.recipient_user_id,
          notificationType: row.notification_type, createdAt: new Date(row.created_at).toISOString(),
        })) };
      }
      const latest = await manager.query(
        `INSERT INTO reminder_event_aggregate_versions (aggregate_id, event_type, aggregate_version)
         VALUES ($1, $2, $3)
         ON CONFLICT (aggregate_id, event_type) DO UPDATE SET
           aggregate_version = EXCLUDED.aggregate_version, updated_at = now()
         WHERE reminder_event_aggregate_versions.aggregate_version < EXCLUDED.aggregate_version
         RETURNING aggregate_id`,
        [event.aggregateId, event.eventType, event.aggregateVersion],
      ) as Array<{ aggregate_id: string }>;
      if (!latest.length) {
        await manager.query(
          `UPDATE processed_events SET status = 'IGNORED', processed_at = now()
           WHERE consumer_name = 'reminder-service' AND event_id = $1`,
          [event.eventId],
        );
        return { outcome: 'processed', notifications: [] };
      }

      const d = event.data;
      // Resolve recipients only after the duplicate claim and version check,
      // so redelivered events are acknowledged without external lookups.
      const patientAccountId = PATIENT_RECIPIENT_EVENTS.has(event.eventType)
        ? await this.recipientAccounts.patientAccountId(manager, this.asId(d.patientId))
        : undefined;
      if (patientAccountId === undefined && PATIENT_RECIPIENT_EVENTS.has(event.eventType)
        && (event.eventType.startsWith('scheduling.') || event.eventType.startsWith('clinical.'))) {
        throw new Error('patient_account_link_not_available');
      }
      const doctorAccountId = DOCTOR_RECIPIENT_EVENTS.has(event.eventType)
        ? await this.recipientAccounts.doctorAccountId(manager, this.asId(d.doctorId))
        : undefined;
      const reminders: ReminderTarget[] = [];
      const notices: Notice[] = [];
      const appointmentId = () => this.asId(d.appointmentId);
      const queueTicketId = () => this.asId(d.queueTicketId);

      switch (event.eventType) {
        case 'consumer.patient.profile.created.v1':
          await manager.query(
            `INSERT INTO patient_account_links (patient_id, user_id) VALUES ($1, $2)
             ON CONFLICT (patient_id) DO UPDATE SET user_id = EXCLUDED.user_id, updated_at = now()
             WHERE patient_account_links.user_id <> EXCLUDED.user_id`,
            [this.asId(d.patientId), this.asId(d.userId)],
          );
          notices.push({ userId: this.asId(d.userId), type: 'PATIENT_WELCOME' });
          break;
        case 'provider.doctor.account-linked.v1': {
          const linkedUserId = d.userId === null || d.userId === undefined ? undefined : this.asId(d.userId);
          if (linkedUserId) {
            await manager.query(
              `INSERT INTO doctor_account_links (doctor_id, user_id) VALUES ($1, $2)
               ON CONFLICT (doctor_id) DO UPDATE SET user_id = EXCLUDED.user_id, updated_at = now()
               WHERE doctor_account_links.user_id <> EXCLUDED.user_id`,
              [this.asId(d.doctorId), linkedUserId],
            );
          } else {
            await manager.query('DELETE FROM doctor_account_links WHERE doctor_id = $1', [this.asId(d.doctorId)]);
          }
          break;
        }
        case 'scheduling.appointment.created.v1': {
          if (patientAccountId) {
            notices.push({ userId: patientAccountId, type: 'APPOINTMENT_CONFIRMED', appointmentId: appointmentId() });
            reminders.push({ type: 'APPOINTMENT', id: appointmentId(), userId: patientAccountId, startsAt: this.asDate(d.startsAt), timezone: this.asTimezone(d.timezone), appointmentStatus: String(d.appointmentStatus ?? 'CONFIRMED') });
          }
          break;
        }
        case 'scheduling.appointment.confirmed.v1':
          if (patientAccountId) notices.push({ userId: patientAccountId, type: 'APPOINTMENT_CONFIRMED', appointmentId: appointmentId() });
          break;
        case 'scheduling.appointment.rescheduled.v1':
          await this.cancelAppointment(manager, appointmentId());
          if (patientAccountId) {
            notices.push({ userId: patientAccountId, type: 'APPOINTMENT_UPDATED', appointmentId: appointmentId() });
            reminders.push({ type: 'APPOINTMENT', id: appointmentId(), userId: patientAccountId, startsAt: this.asDate(d.newStartsAt), timezone: this.asTimezone(d.timezone ?? 'Asia/Ho_Chi_Minh'), appointmentStatus: 'CONFIRMED' });
          }
          break;
        case 'scheduling.appointment.cancelled.v1':
        case 'scheduling.appointment.expired.v1':
          await this.cancelAppointment(manager, appointmentId());
          if (patientAccountId) notices.push({ userId: patientAccountId, type: event.eventType.endsWith('expired.v1') ? 'APPOINTMENT_EXPIRED' : 'APPOINTMENT_CANCELLED', appointmentId: appointmentId() });
          break;
        case 'queue.patient.checked-in.v1':
          if (doctorAccountId) notices.push({ userId: doctorAccountId, type: 'PATIENT_CHECKED_IN', queueTicketId: queueTicketId() });
          break;
        case 'queue.walk-in.registered.v1':
          if (doctorAccountId) notices.push({ userId: doctorAccountId, type: 'PATIENT_WALK_IN_REGISTERED', queueTicketId: queueTicketId() });
          break;
        case 'queue.ticket.called.v1':
          if (patientAccountId) notices.push({ userId: patientAccountId, type: 'QUEUE_TICKET_CALLED', queueTicketId: queueTicketId() });
          break;
        case 'queue.ticket.started.v1':
          if (patientAccountId) notices.push({ userId: patientAccountId, type: 'QUEUE_TICKET_STARTED', queueTicketId: queueTicketId() });
          break;
        case 'queue.ticket.completed.v1':
        case 'queue.doctor.operational-status.changed.v1':
          // No recipient ID is present in the event; these are handled without inventing a target.
          break;
        case 'queue.ticket.dispatched.v1':
          if (patientAccountId) notices.push({ userId: patientAccountId, type: 'QUEUE_TICKET_DISPATCHED', queueTicketId: queueTicketId() });
          break;
        case 'queue.ticket.reordered.v1':
          if (patientAccountId) notices.push({ userId: patientAccountId, type: 'QUEUE_TICKET_REORDERED', queueTicketId: queueTicketId() });
          break;
        case 'clinical.encounter.published.v1':
          if (patientAccountId) notices.push({ userId: patientAccountId, type: 'MEDICAL_RECORD_PUBLISHED', encounterId: this.asId(d.encounterId) });
          break;
        case 'clinical.follow-up.recommended.v1':
          if (patientAccountId) {
            notices.push({ userId: patientAccountId, type: 'FOLLOW_UP_RECOMMENDED' });
            reminders.push({ type: 'FOLLOW_UP', id: this.asId(d.followUpId), userId: patientAccountId, startsAt: this.asDate(d.reminderAt), timezone: this.asTimezone(d.timezone ?? 'Asia/Ho_Chi_Minh') });
          }
          break;
        default:
          throw new Error('unsupported_event');
      }

      const realtimeNotifications: RealtimeNotification[] = [];
      for (const notice of notices) {
        const notification = await this.insertNotification(manager, notice, event);
        if (notification) realtimeNotifications.push(notification);
      }
      for (const reminder of reminders) await this.createReminderJobs(manager, reminder, event.eventId);
      await manager.query(
        `UPDATE processed_events SET status = $2, processed_at = now(), error_message = NULL
         WHERE consumer_name = 'reminder-service' AND event_id = $1`,
        [event.eventId, notices.length || reminders.length ? 'SUCCESS' : 'IGNORED'],
      );
      return { outcome: 'processed', notifications: realtimeNotifications };
    });
  }

  private async insertNotification(manager: EntityManager, notice: Notice, event: DomainEvent): Promise<RealtimeNotification | undefined> {
    const channel = await manager.query(`SELECT channel_id FROM notification_channels WHERE channel_code = 'IN_APP' AND is_active = TRUE`) as Array<{ channel_id: string }>;
    if (!channel.length) return undefined;
    const enabled = await manager.query(
      `SELECT COALESCE((SELECT is_enabled FROM notification_preferences WHERE user_id = $1 AND channel_id = $2), TRUE) AS enabled,
              EXISTS(SELECT 1 FROM opt_outs WHERE user_id = $1 AND channel_id = $2) AS opted_out`,
      [notice.userId, channel[0].channel_id],
    ) as Array<{ enabled: boolean; opted_out: boolean }>;
    if (!enabled[0]?.enabled || enabled[0]?.opted_out) return undefined;
    const template = await manager.query(
      `SELECT subject_template, body_template FROM notification_templates
       WHERE channel_id = $1 AND template_code = $2 AND is_active = TRUE
       ORDER BY version DESC LIMIT 1`,
      [channel[0].channel_id, notice.type],
    ) as Array<{ subject_template: string | null; body_template: string }>;
    const [defaultTitle, defaultBody] = NOTICE_TEXT[notice.type] ?? ['Cập nhật MediBook', 'Bạn có thông tin mới.'];
    const title = template[0]?.subject_template || defaultTitle;
    const body = template[0]?.body_template || defaultBody;
    const payload: Record<string, string> = { eventType: event.eventType };
    if (notice.appointmentId) payload.appointmentId = notice.appointmentId;
    if (notice.queueTicketId) payload.queueTicketId = notice.queueTicketId;
    if (notice.encounterId) payload.encounterId = notice.encounterId;
    const rows = await manager.query(
      `INSERT INTO notifications (recipient_user_id, notification_type, title, body, payload, source_event_id, status, sent_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'SENT', now())
       ON CONFLICT (source_event_id, recipient_user_id, notification_type) WHERE source_event_id IS NOT NULL DO NOTHING
       RETURNING notification_id, recipient_user_id, notification_type, created_at`,
      [notice.userId, notice.type, title, body, JSON.stringify(payload), event.eventId],
    ) as Array<{ notification_id: string; recipient_user_id: string; notification_type: string; created_at: Date | string }>;
    if (!rows[0]) return undefined;
    await manager.query(
      `INSERT INTO notification_delivery_logs (notification_id, channel_id, attempt_number, status, completed_at)
       VALUES ($1, $2, 1, 'SENT', now()) ON CONFLICT (notification_id, channel_id, attempt_number) DO NOTHING`,
      [rows[0].notification_id, channel[0].channel_id],
    );
    return { notificationId: rows[0].notification_id, userId: rows[0].recipient_user_id,
      notificationType: rows[0].notification_type, createdAt: new Date(rows[0].created_at).toISOString() };
  }

  private async createReminderJobs(manager: EntityManager, reminder: ReminderTarget, sourceEventId: string): Promise<void> {
    const base = new Date(reminder.startsAt);
    if (!Number.isFinite(base.getTime())) throw new Error('invalid_reminder_time');
    const offsets = reminder.type === 'APPOINTMENT' ? this.appointmentOffsetsMs() : [0];
    for (const offsetMs of offsets) {
      const scheduled = new Date(base.getTime() - offsetMs);
      if (scheduled.getTime() <= Date.now()) continue;
      const offsetUnit = offsetMs % 60_000 === 0 ? 'M' : 'S';
      const offsetValue = Math.round(offsetMs / (offsetUnit === 'M' ? 60_000 : 1_000));
      const kind = reminder.type === 'APPOINTMENT' ? `APPOINTMENT_T_MINUS_${offsetValue}${offsetUnit}` : 'FOLLOW_UP';
      const idempotencyKey = `${reminder.type}:${reminder.id}:${kind}:${scheduled.toISOString()}`;
      await manager.query(
        `INSERT INTO reminder_jobs (reminder_type, target_type, target_entity_id, recipient_user_id, scheduled_at,
           idempotency_key, source_event_id, payload, max_attempts)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 4)
         ON CONFLICT DO NOTHING`,
        [kind, reminder.type, reminder.id, reminder.userId, scheduled, idempotencyKey, sourceEventId,
          JSON.stringify({ appointmentId: reminder.type === 'APPOINTMENT' ? reminder.id : undefined,
            expectedStartsAt: reminder.type === 'APPOINTMENT' ? reminder.startsAt : undefined,
            appointmentStatus: reminder.appointmentStatus, timezone: reminder.timezone })],
      );
    }
  }

  private appointmentOffsetsMs(): number[] {
    const configured = this.config.get<string>('REMINDER_OFFSETS');
    if (!configured) return [24 * 60 * 60_000, 2 * 60 * 60_000];
    const parts = configured.split(',').map((part) => part.trim());
    const offsets = parts.map((part) => {
      const match = /^(\d+(?:\.\d+)?)(s|m|h)$/.exec(part);
      if (!match) throw new Error('invalid_reminder_offsets');
      const amount = Number(match[1]);
      const multiplier = match[2] === 'h' ? 3_600_000 : match[2] === 'm' ? 60_000 : 1_000;
      return amount * multiplier;
    });
    if (offsets.length !== 2 || offsets.some((offset) => !Number.isFinite(offset) || offset <= 0) || offsets[0] <= offsets[1]) {
      throw new Error('invalid_reminder_offsets');
    }
    return offsets;
  }

  private async cancelAppointment(manager: EntityManager, appointmentId: string): Promise<void> {
    await manager.query(
      `UPDATE reminder_jobs SET status = 'CANCELLED', cancelled_at = now(), updated_at = now(), locked_at = NULL, locked_by = NULL
       WHERE target_type = 'APPOINTMENT' AND target_entity_id = $1 AND status IN ('PENDING', 'RETRYING', 'PROCESSING')`,
      [appointmentId],
    );
  }

  private asId(value: unknown): string {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw new Error('invalid_event_identifier');
    return value;
  }

  private asDate(value: unknown): string {
    if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('invalid_event_time');
    return value;
  }

  private asTimezone(value: unknown): string {
    if (typeof value !== 'string') throw new Error('invalid_event_timezone');
    try { new Intl.DateTimeFormat('en-US', { timeZone: value }); } catch { throw new Error('invalid_event_timezone'); }
    return value;
  }
}
