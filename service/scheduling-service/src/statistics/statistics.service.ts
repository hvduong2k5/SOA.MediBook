import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Principal } from '../common/auth.guard';
import { ProblemException } from '../common/problem-details';
import { pageMeta, resolvePage, validationProblem } from '../common/query';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { DailyStatisticsQueryDto, NoShowStatisticsQueryDto, QueueWaitTimeQueryDto } from './statistics.dto';

const forbidden = (detail: string) =>
  new ProblemException(HttpStatus.FORBIDDEN, 'INSUFFICIENT_PERMISSION', detail);

interface DailyRow {
  d: Date | string;
  branch_id: string;
  total: number;
  by_status: Record<string, number>;
}

@Injectable()
export class StatisticsService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** GLOBAL-only daily appointment counts grouped by scheduled date and branch. */
  async appointmentDaily(principal: Principal, q: DailyStatisticsQueryDto) {
    const branches = this.branchFilter(principal, q.branchId, true);
    const [from, to] = this.assertRange(q.fromDate, q.toDate);
    const dir = this.parseDailySort(q.sort);
    const { page, size } = resolvePage(q, this.config.pagination);

    const grouped = `
      WITH per_status AS (
        SELECT (scheduled_at AT TIME ZONE $1)::date AS d, branch_id, status, COUNT(*)::int AS cnt
        FROM appointments
        WHERE scheduled_at >= ($2::date AT TIME ZONE $1)
          AND scheduled_at < (($3::date + 1) AT TIME ZONE $1)
          AND ($4::uuid[] IS NULL OR branch_id = ANY($4))
        GROUP BY d, branch_id, status
      ), grouped AS (
        SELECT d, branch_id, SUM(cnt)::int AS total,
               COALESCE(jsonb_object_agg(status, cnt), '{}'::jsonb) AS by_status
        FROM per_status
        GROUP BY d, branch_id
      )`;
    const params = [this.config.timezone, from, to, branches];
    const totalRes = await this.db.query<{ total: number }>(
      `${grouped} SELECT COUNT(*)::int AS total FROM grouped`,
      params,
    );
    const rows = await this.db.query<DailyRow>(
      `${grouped} SELECT d, branch_id, total, by_status FROM grouped ORDER BY d ${dir}, branch_id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, size, page * size],
    );
    return {
      data: rows.rows.map((r) => ({
        date: toDateString(r.d),
        branchId: r.branch_id,
        totalAppointments: Number(r.total),
        byStatus: r.by_status ?? {},
      })),
      meta: pageMeta(page, size, Number(totalRes.rows[0]?.total ?? 0)),
    };
  }

  /** Daily queue tickets: totals, completed, no-shows and average wait. */
  async queueDaily(principal: Principal, q: DailyStatisticsQueryDto) {
    const branches = this.branchFilter(principal, q.branchId, false);
    const [from, to] = this.assertRange(q.fromDate, q.toDate);
    const dir = this.parseDailySort(q.sort);
    const { page, size } = resolvePage(q, this.config.pagination);

    const grouped = `
      SELECT queue_date AS d, branch_id,
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
             COUNT(*) FILTER (WHERE status = 'NO_SHOW')::int AS no_show,
             AVG(EXTRACT(EPOCH FROM (called_at - checked_in_at)) / 60.0)
               FILTER (WHERE called_at IS NOT NULL) AS avg_wait
      FROM queue_tickets
      WHERE queue_date BETWEEN $1::date AND $2::date
        AND ($3::uuid[] IS NULL OR branch_id = ANY($3))
      GROUP BY queue_date, branch_id`;
    const params = [from, to, branches];
    const totalRes = await this.db.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM (${grouped}) g`,
      params,
    );
    const rows = await this.db.query<{
      d: Date | string;
      branch_id: string;
      total: number;
      completed: number;
      no_show: number;
      avg_wait: number | string | null;
    }>(
      `${grouped} ORDER BY d ${dir}, branch_id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, size, page * size],
    );
    return {
      data: rows.rows.map((r) => ({
        date: toDateString(r.d),
        branchId: r.branch_id,
        totalTickets: Number(r.total),
        completedTickets: Number(r.completed),
        noShowTickets: Number(r.no_show),
        averageWaitMinutes: r.avg_wait === null ? null : Number(r.avg_wait),
      })),
      meta: pageMeta(page, size, Number(totalRes.rows[0]?.total ?? 0)),
    };
  }

  /** Daily no-show counts over scheduled appointments that day. */
  async noShows(principal: Principal, q: NoShowStatisticsQueryDto) {
    const branches = this.branchFilter(principal, q.branchId, false);
    const [from, to] = this.assertRange(q.fromDate, q.toDate);
    const dir = this.parseDailySort(q.sort);
    const { page, size } = resolvePage(q, this.config.pagination);

    const grouped = `
      SELECT (a.scheduled_at AT TIME ZONE $1)::date AS d, a.branch_id, a.doctor_id,
             COUNT(*)::int AS appointment_count,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM queue_tickets t
               WHERE t.appointment_id = a.appointment_id AND t.status = 'NO_SHOW'
             ))::int AS no_show_count
      FROM appointments a
      WHERE a.scheduled_at >= ($2::date AT TIME ZONE $1)
        AND a.scheduled_at < (($3::date + 1) AT TIME ZONE $1)
        AND ($4::uuid[] IS NULL OR a.branch_id = ANY($4))
        AND ($5::uuid IS NULL OR a.doctor_id = $5)
      GROUP BY d, a.branch_id, a.doctor_id`;
    const params: unknown[] = [this.config.timezone, from, to, branches, q.doctorId ?? null];
    const totalRes = await this.db.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM (${grouped}) g`,
      params,
    );
    const rows = await this.db.query<{
      d: Date | string;
      branch_id: string;
      doctor_id: string;
      appointment_count: number;
      no_show_count: number;
    }>(
      `${grouped} ORDER BY d ${dir}, branch_id ASC, doctor_id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, size, page * size],
    );
    return {
      data: rows.rows.map((r) => {
        const appointmentCount = Number(r.appointment_count);
        const noShowCount = Number(r.no_show_count);
        return {
          date: toDateString(r.d),
          branchId: r.branch_id,
          doctorId: r.doctor_id,
          appointmentCount,
          noShowCount,
          noShowRate: appointmentCount > 0 ? noShowCount / appointmentCount : 0,
        };
      }),
      meta: pageMeta(page, size, Number(totalRes.rows[0]?.total ?? 0)),
    };
  }

  /** Single aggregate over the range: wait = called_at - checked_in_at; service = completed_at - started_at. */
  async queueWaitTimes(principal: Principal, q: QueueWaitTimeQueryDto) {
    const branches = this.branchFilter(principal, q.branchId, false);
    const [from, to] = this.assertRange(q.fromDate, q.toDate);
    const rows = await this.db.query<{
      sampled: number;
      avg_wait: number | string | null;
      p50_wait: number | string | null;
      p90_wait: number | string | null;
      avg_service: number | string | null;
    }>(
      `WITH waits AS (
         SELECT EXTRACT(EPOCH FROM (called_at - checked_in_at)) / 60.0 AS w
         FROM queue_tickets
         WHERE queue_date BETWEEN $1::date AND $2::date
           AND ($3::uuid[] IS NULL OR branch_id = ANY($3))
           AND called_at IS NOT NULL AND checked_in_at IS NOT NULL
       ), service AS (
         SELECT AVG(EXTRACT(EPOCH FROM (completed_at - started_at)) / 60.0) AS avg_service
         FROM queue_tickets
         WHERE queue_date BETWEEN $1::date AND $2::date
           AND ($3::uuid[] IS NULL OR branch_id = ANY($3))
           AND completed_at IS NOT NULL AND started_at IS NOT NULL
       )
       SELECT (SELECT COUNT(*)::int FROM waits) AS sampled,
              (SELECT AVG(w) FROM waits) AS avg_wait,
              (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY w) FROM waits) AS p50_wait,
              (SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY w) FROM waits) AS p90_wait,
              (SELECT avg_service FROM service) AS avg_service`,
      [from, to, branches],
    );
    const r = rows.rows[0];
    const num = (v: number | string | null) => (v === null || v === undefined ? null : Number(v));
    return {
      fromDate: from,
      toDate: to,
      branchId: q.branchId ?? null,
      ticketsSampled: Number(r?.sampled ?? 0),
      averageWaitMinutes: num(r?.avg_wait ?? null),
      p50WaitMinutes: num(r?.p50_wait ?? null),
      p90WaitMinutes: num(r?.p90_wait ?? null),
      averageServiceMinutes: num(r?.avg_service ?? null),
    };
  }

  /**
   * Effective branch filter for statistics: null means no restriction (ADMIN).
   * With `globalOnly` the caller must hold the ADMIN role (contract scope GLOBAL);
   * otherwise any broad-permission principal is restricted to its granted branches.
   */
  private branchFilter(principal: Principal, branchId: string | undefined, globalOnly: boolean): string[] | null {
    const isAdmin = principal.roles.includes('ADMIN');
    if (globalOnly && !isAdmin) {
      throw forbidden('Thống kê này yêu cầu phạm vi toàn hệ thống (GLOBAL).');
    }
    if (branchId) {
      if (!isAdmin && !principal.branchIds.includes(branchId)) {
        throw forbidden('Chi nhánh nằm ngoài phạm vi dữ liệu của tài khoản.');
      }
      return [branchId];
    }
    if (isAdmin) return null;
    if (principal.branchIds.length === 0) {
      throw forbidden('Không có chi nhánh nào trong phạm vi dữ liệu của tài khoản.');
    }
    return principal.branchIds;
  }

  private assertRange(fromDate: string, toDate: string): [string, string] {
    const from = fromDate.slice(0, 10);
    const to = toDate.slice(0, 10);
    if (from > to) {
      throw validationProblem([{ field: 'toDate', reason: 'toDate must be on or after fromDate' }]);
    }
    return [from, to];
  }

  private parseDailySort(sort: string | undefined): 'ASC' | 'DESC' {
    if (!sort) return 'DESC';
    const [field, dir] = sort.split(',');
    if (field !== 'date' || (dir !== undefined && dir !== 'asc' && dir !== 'desc')) {
      throw validationProblem([{ field: 'sort', reason: 'sort must be date,asc or date,desc' }]);
    }
    return dir === 'asc' ? 'ASC' : 'DESC';
  }
}

function toDateString(value: Date | string): string {
  // pg parses DATE values to a Date at local midnight; format from local
  // components (toISOString would shift the day in non-UTC timezones).
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}
