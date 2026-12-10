import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';

interface DueJob {
  reminder_job_id: string;
  reminder_type: string;
  target_type: string;
  target_entity_id: string;
  appointment_id: string | null;
  recipient_user_id: string;
  source_event_id: string | null;
  attempt_count: number;
  max_attempts: number;
  payload: Record<string, unknown>;
}

const REMINDER_COPY: Record<string, [string, string]> = {
  APPOINTMENT_T_MINUS_1440M: ['Lịch khám ngày mai', 'Bạn có lịch khám sau 24 giờ nữa. Vui lòng kiểm tra chi tiết trên MediBook.'],
  APPOINTMENT_T_MINUS_120M: ['Lịch khám sắp tới', 'Bạn có lịch khám sau 2 giờ nữa. Vui lòng kiểm tra chi tiết trên MediBook.'],
  FOLLOW_UP: ['Nhắc tái khám', 'Đã đến thời gian nhắc tái khám theo lịch của bạn.'],
};

@Injectable()
export class ReminderWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReminderWorker.name);
  private readonly workerId = randomUUID();
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopped = false;

  constructor(@InjectDataSource() private readonly dataSource: DataSource, @Inject(ConfigService) private readonly config: ConfigService) {}

  onModuleInit(): void {
    if (this.config.get<string>('REMINDER_WORKER_ENABLED') === 'false') return;
    if (!this.config.get<string>('REMINDER_SCHEDULING_API_URL')) {
      this.logger.warn('Scheduling API is not configured; appointment reminder status checks will use the event snapshot fallback.');
    }
    this.timer = setInterval(() => { void this.tick(); }, Number(this.config.get<string>('REMINDER_WORKER_POLL_MS') ?? 1_000));
    this.timer.unref();
    void this.tick();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopped || !this.dataSource.isInitialized) return;
    this.running = true;
    try {
      const jobs = await this.claimDueJobs();
      for (const job of jobs) await this.process(job);
    } catch {
      this.logger.error('Reminder polling failed; no job payload was logged.');
    } finally {
      this.running = false;
    }
  }

  private async claimDueJobs(): Promise<DueJob[]> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE reminder_jobs SET status = 'RETRYING', locked_at = NULL, locked_by = NULL,
           next_attempt_at = now(), updated_at = now()
         WHERE status = 'PROCESSING' AND locked_at < now() - INTERVAL '5 minutes'`,
      );
      const result = await manager.query(
        `WITH due AS (
           SELECT reminder_job_id FROM reminder_jobs
           WHERE status IN ('PENDING', 'RETRYING') AND COALESCE(next_attempt_at, scheduled_at) <= now()
           ORDER BY scheduled_at, reminder_job_id FOR UPDATE SKIP LOCKED LIMIT 20
         )
         UPDATE reminder_jobs AS job SET status = 'PROCESSING', locked_at = now(), locked_by = $1,
           attempt_count = attempt_count + 1, updated_at = now()
         FROM due WHERE job.reminder_job_id = due.reminder_job_id RETURNING job.*`,
        [this.workerId],
      );
      return (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as DueJob[];
    });
  }

  private async process(job: DueJob): Promise<void> {
    try {
      if (job.target_type === 'APPOINTMENT') {
        const shouldSend = await this.appointmentStillScheduled(job);
        if (!shouldSend) {
          await this.dataSource.query(
            `UPDATE reminder_jobs SET status = 'CANCELLED', cancelled_at = now(), locked_at = NULL, locked_by = NULL, updated_at = now()
             WHERE reminder_job_id = $1 AND status = 'PROCESSING' AND locked_by = $2`,
            [job.reminder_job_id, this.workerId],
          );
          return;
        }
      }
      await this.dataSource.transaction(async (manager) => {
        const current = await manager.query(
          `SELECT status, locked_by FROM reminder_jobs WHERE reminder_job_id = $1 FOR UPDATE`,
          [job.reminder_job_id],
        ) as Array<{ status: string; locked_by: string | null }>;
        if (current[0]?.status !== 'PROCESSING' || current[0]?.locked_by !== this.workerId) return;
        const channels = await manager.query(`SELECT channel_id FROM notification_channels WHERE channel_code = 'IN_APP' AND is_active = TRUE`) as Array<{ channel_id: string }>;
        if (channels.length) {
          const preference = await manager.query(
            `SELECT COALESCE((SELECT is_enabled FROM notification_preferences WHERE user_id = $1 AND channel_id = $2), TRUE) AS enabled,
                    EXISTS(SELECT 1 FROM opt_outs WHERE user_id = $1 AND channel_id = $2) AS opted_out`,
            [job.recipient_user_id, channels[0].channel_id],
          ) as Array<{ enabled: boolean; opted_out: boolean }>;
          if (preference[0]?.enabled && !preference[0]?.opted_out) {
            const [title, body] = REMINDER_COPY[job.reminder_type] ?? ['Nhắc lịch', 'Bạn có một lịch sắp tới.'];
            const payload = JSON.stringify({ reminderJobId: job.reminder_job_id, appointmentId: job.appointment_id ?? undefined,
              timezone: typeof job.payload?.timezone === 'string' ? job.payload.timezone : 'Asia/Ho_Chi_Minh' });
            const notificationType = `REMINDER_${job.reminder_type}`;
            const inserted = await manager.query(
              `INSERT INTO notifications (recipient_user_id, notification_type, title, body, payload, source_event_id, status, sent_at)
               VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'SENT', now())
               ON CONFLICT (source_event_id, recipient_user_id, notification_type) WHERE source_event_id IS NOT NULL DO NOTHING
               RETURNING notification_id`,
              [job.recipient_user_id, notificationType, title, body, payload, job.source_event_id],
            ) as Array<{ notification_id: string }>;
            if (inserted[0]) {
              await manager.query(
                `INSERT INTO notification_delivery_logs (notification_id, channel_id, attempt_number, status, completed_at)
                 VALUES ($1, $2, 1, 'SENT', now()) ON CONFLICT (notification_id, channel_id, attempt_number) DO NOTHING`,
                [inserted[0].notification_id, channels[0].channel_id],
              );
            }
          }
        }
        await manager.query(
          `INSERT INTO reminder_attempts (reminder_job_id, attempt_number, outcome)
           VALUES ($1, $2, 'SUCCESS') ON CONFLICT (reminder_job_id, attempt_number) DO NOTHING`,
          [job.reminder_job_id, job.attempt_count],
        );
        await manager.query(
          `UPDATE reminder_jobs SET status = 'SENT', sent_at = now(), locked_at = NULL, locked_by = NULL,
             next_attempt_at = NULL, updated_at = now()
           WHERE reminder_job_id = $1 AND status = 'PROCESSING' AND locked_by = $2`,
          [job.reminder_job_id, this.workerId],
        );
      });
    } catch {
      await this.fail(job);
    }
  }

  private async appointmentStillScheduled(job: DueJob): Promise<boolean> {
    const baseUrl = this.config.get<string>('REMINDER_SCHEDULING_API_URL');
    if (!baseUrl) return true;
    try {
      const endpoint = schedulingAppointmentUrl(baseUrl, job.appointment_id);
      const headers: Record<string, string> = { accept: 'application/json' };
      const token = this.config.get<string>('REMINDER_SCHEDULING_API_TOKEN');
      if (!token) return this.eventSnapshotAllowsSend(job);
      headers.authorization = `Bearer ${token}`;
      const response = await fetch(endpoint, { headers, signal: AbortSignal.timeout(2_000) });
      if (response.status === 404) return false;
      if (!response.ok) return this.eventSnapshotAllowsSend(job);
      const body: unknown = await response.json();
      if (typeof body !== 'object' || body === null) return true;
      const root = body as Record<string, unknown>;
      const data = typeof root.data === 'object' && root.data !== null ? root.data as Record<string, unknown> : root;
      const status = String(data.appointmentStatus ?? data.status ?? '').toUpperCase();
      if (['CANCELLED', 'CANCELED', 'EXPIRED', 'COMPLETED', 'NO_SHOW', 'CHECKED_IN'].includes(status)) return false;
      if (!['BOOKED', 'CONFIRMED'].includes(status)) return this.eventSnapshotAllowsSend(job);
      const currentStartsAt = data.scheduledAt ?? data.startsAt ?? data.startAt;
      const expectedStartsAt = job.payload?.expectedStartsAt;
      if (typeof currentStartsAt === 'string' && typeof expectedStartsAt === 'string' && Date.parse(currentStartsAt) !== Date.parse(expectedStartsAt)) return false;
      return true;
    } catch {
      // On timeout/unavailability, follow Issue #47 fallback: use the event snapshot already stored in the job.
      return this.eventSnapshotAllowsSend(job);
    }
  }

  private eventSnapshotAllowsSend(job: DueJob): boolean {
    const snapshotStatus = String(job.payload?.appointmentStatus ?? 'CONFIRMED').toUpperCase();
    return !['CANCELLED', 'CANCELED', 'EXPIRED', 'COMPLETED', 'NO_SHOW'].includes(snapshotStatus);
  }

  private async fail(job: DueJob): Promise<void> {
    const backoffSeconds = [5, 30, 300][Math.min(job.attempt_count - 1, 2)];
    const terminal = job.attempt_count >= job.max_attempts;
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO reminder_attempts (reminder_job_id, attempt_number, outcome, error_message)
         VALUES ($1, $2, 'FAILURE', 'REMINDER_DELIVERY_FAILED') ON CONFLICT (reminder_job_id, attempt_number) DO NOTHING`,
        [job.reminder_job_id, job.attempt_count],
      );
      await manager.query(
        `UPDATE reminder_jobs SET status = $3, next_attempt_at = CASE WHEN $3 = 'RETRYING' THEN now() + ($4 * INTERVAL '1 second') ELSE NULL END,
           locked_at = NULL, locked_by = NULL, last_error = 'REMINDER_DELIVERY_FAILED', updated_at = now()
         WHERE reminder_job_id = $1 AND status = 'PROCESSING' AND locked_by = $2`,
        [job.reminder_job_id, this.workerId, terminal ? 'FAILED' : 'RETRYING', backoffSeconds],
      );
    }).catch(() => this.logger.error('Could not persist reminder failure state.'));
  }
}

export function schedulingAppointmentUrl(baseUrl: string, appointmentId: string | null): string {
  if (!appointmentId) throw new Error('missing_appointment_id');
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  const apiPath = basePath.endsWith('/api/v1')
    ? `${basePath}/appointments`
    : basePath.endsWith('/api')
      ? `${basePath}/v1/appointments`
      : `${basePath}/api/v1/appointments`;
  base.pathname = `${apiPath}/${encodeURIComponent(appointmentId)}`;
  base.search = '';
  base.hash = '';
  return base.toString();
}
