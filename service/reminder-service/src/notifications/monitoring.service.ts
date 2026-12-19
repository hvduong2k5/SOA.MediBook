import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { DeliveryLogQueryDto, NotificationAuditQueryDto, ReminderJobQueryDto } from './monitoring.dto';

type Row = Record<string, unknown>;
type PageResult<T> = { data: { items: T[]; page: number; pageSize: number; total: number }; requestId: string };

@Injectable()
export class MonitoringService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async listReminderJobs(query: ReminderJobQueryDto, requestId: string): Promise<PageResult<unknown>> {
    validateRange(query.scheduledFrom, query.scheduledTo);
    const where: string[] = [];
    const values: unknown[] = [];
    addFilter(where, values, 'job.status = ?', query.status);
    addFilter(where, values, 'job.scheduled_at >= ?::timestamptz', query.scheduledFrom);
    addFilter(where, values, 'job.scheduled_at <= ?::timestamptz', query.scheduledTo);
    addFilter(where, values, 'job.appointment_id = ?::uuid', query.appointmentId);
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.page(
      `SELECT job.reminder_job_id, job.reminder_type, job.target_type, job.target_entity_id,
              job.appointment_id, job.scheduled_at, job.status, job.attempt_count,
              job.max_attempts, job.next_attempt_at, job.last_error, job.sent_at,
              job.cancelled_at, job.created_at, job.updated_at
       FROM reminder_jobs job ${clause} ORDER BY job.scheduled_at DESC, job.reminder_job_id`,
      `SELECT COUNT(*)::int AS total FROM reminder_jobs job ${clause}`,
      values, query, requestId, (row) => ({
        jobId: row.reminder_job_id,
        reminderType: row.reminder_type,
        targetType: row.target_type,
        targetEntityId: row.target_entity_id,
        appointmentId: row.appointment_id,
        scheduledAt: date(row.scheduled_at),
        status: row.status,
        attemptCount: row.attempt_count,
        maxAttempts: row.max_attempts,
        nextAttemptAt: nullableDate(row.next_attempt_at),
        errorCode: row.last_error ? 'REMINDER_DELIVERY_FAILED' : null,
        sentAt: nullableDate(row.sent_at),
        cancelledAt: nullableDate(row.cancelled_at),
        createdAt: date(row.created_at),
        updatedAt: date(row.updated_at),
      }),
    );
  }

  async listAttempts(jobId: string, query: Pick<ReminderJobQueryDto, 'page' | 'pageSize'>, requestId: string): Promise<PageResult<unknown>> {
    const jobs = await this.db.query('SELECT 1 FROM reminder_jobs WHERE reminder_job_id = $1::uuid', [jobId]) as Row[];
    if (!jobs.length) throw new NotFoundException({ code: 'REMINDER_JOB_NOT_FOUND', message: 'Reminder job not found.' });
    const values = [jobId];
    return this.page(
      `SELECT attempt.reminder_attempt_id, attempt.attempt_number, attempt.outcome,
              attempt.error_message, attempt.attempted_at
       FROM reminder_attempts attempt WHERE attempt.reminder_job_id = $1::uuid
       ORDER BY attempt.attempt_number DESC, attempt.reminder_attempt_id DESC`,
      'SELECT COUNT(*)::int AS total FROM reminder_attempts WHERE reminder_job_id = $1::uuid',
      values, query, requestId, (row) => ({
        attemptId: row.reminder_attempt_id,
        attemptNumber: row.attempt_number,
        status: row.outcome,
        errorCode: row.error_message ? 'REMINDER_DELIVERY_FAILED' : null,
        attemptedAt: date(row.attempted_at),
      }),
    );
  }

  async listDeliveryLogs(query: DeliveryLogQueryDto, requestId: string): Promise<PageResult<unknown>> {
    validateRange(query.attemptedFrom, query.attemptedTo);
    const where: string[] = [];
    const values: unknown[] = [];
    addFilter(where, values, 'log.status = ?', query.status);
    addFilter(where, values, 'channel.channel_code = ?', query.channelCode);
    addFilter(where, values, 'log.attempted_at >= ?::timestamptz', query.attemptedFrom);
    addFilter(where, values, 'log.attempted_at <= ?::timestamptz', query.attemptedTo);
    addFilter(where, values, `notification.payload->>'appointmentId' = ?`, query.appointmentId);
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.page(
      `SELECT log.delivery_log_id, log.notification_id, channel.channel_code, log.attempt_number,
              log.status, log.attempted_at, log.completed_at, notification.notification_type,
              notification.payload->>'appointmentId' AS appointment_id
       FROM notification_delivery_logs log
       JOIN notification_channels channel ON channel.channel_id = log.channel_id
       JOIN notifications notification ON notification.notification_id = log.notification_id
       ${clause} ORDER BY log.attempted_at DESC, log.delivery_log_id DESC`,
      `SELECT COUNT(*)::int AS total FROM notification_delivery_logs log
       JOIN notification_channels channel ON channel.channel_id = log.channel_id
       JOIN notifications notification ON notification.notification_id = log.notification_id ${clause}`,
      values, query, requestId, (row) => ({
        deliveryLogId: row.delivery_log_id,
        notificationId: row.notification_id,
        channelCode: row.channel_code,
        attemptNumber: row.attempt_number,
        status: row.status,
        attemptedAt: date(row.attempted_at),
        completedAt: nullableDate(row.completed_at),
        notificationType: row.notification_type,
        appointmentId: row.appointment_id,
      }),
    );
  }

  async listAuditLogs(query: NotificationAuditQueryDto, requestId: string): Promise<PageResult<unknown>> {
    validateRange(query.from, query.to);
    const where: string[] = [];
    const values: unknown[] = [];
    addFilter(where, values, 'audit.action_code = ?', query.actionCode);
    addFilter(where, values, 'audit.entity_type = ?', query.entityType);
    addFilter(where, values, 'audit.actor_user_id = ?::uuid', query.actorUserId);
    addFilter(where, values, 'audit.occurred_at >= ?::timestamptz', query.from);
    addFilter(where, values, 'audit.occurred_at <= ?::timestamptz', query.to);
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // Metadata is deliberately omitted: audit metadata may contain free-form values and must never leak PHI.
    return this.page(
      `SELECT audit.audit_id, audit.actor_user_id, audit.entity_type, audit.entity_id,
              audit.action_code, audit.occurred_at
       FROM notification_audit_logs audit ${clause}
       ORDER BY audit.occurred_at DESC, audit.audit_id DESC`,
      `SELECT COUNT(*)::int AS total FROM notification_audit_logs audit ${clause}`,
      values, query, requestId, (row) => ({
        auditId: row.audit_id,
        actorUserId: row.actor_user_id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        actionCode: row.action_code,
        occurredAt: date(row.occurred_at),
      }),
    );
  }

  private async page<T>(
    rowsSql: string,
    countSql: string,
    values: unknown[],
    query: { page?: number; pageSize?: number },
    requestId: string,
    map: (row: Row) => T,
  ): Promise<PageResult<T>> {
    const page = query.page ?? 0;
    const pageSize = query.pageSize ?? 20;
    const countRows = await this.db.query(countSql, values) as Row[];
    const rows = await this.db.query(
      `${rowsSql} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, page * pageSize],
    ) as Row[];
    return {
      data: { items: rows.map(map), page, pageSize, total: Number(countRows[0]?.total ?? 0) },
      requestId,
    };
  }
}

function addFilter(where: string[], values: unknown[], template: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return;
  values.push(value);
  where.push(template.replace('?', `$${values.length}`));
}

function validateRange(from?: string, to?: string): void {
  if (from && to && Date.parse(from) > Date.parse(to)) {
    throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'The start of the date range must be before its end.' });
  }
}

function date(value: unknown): string { return new Date(value as string | number | Date).toISOString(); }
function nullableDate(value: unknown): string | null { return value == null ? null : date(value); }
