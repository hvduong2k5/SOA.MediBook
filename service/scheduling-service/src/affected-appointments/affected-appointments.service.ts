import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Principal } from '../common/auth.guard';
import { ProblemException } from '../common/problem-details';
import { pageMeta, resolvePage, validationProblem, WhereBuilder } from '../common/query';
import { coversBranch, listScope, SCOPES } from '../common/scope';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { ListAffectedQueryDto } from './affected-appointments.dto';

interface AffectedRow {
  affected_id: string;
  appointment_id: string;
  schedule_id: string;
  branch_id: string;
  doctor_id: string;
  change_type: string;
  scheduled_at: Date;
  detected_at: Date;
  resolved_at: Date | null;
}

const COLUMNS = `sa.affected_id, sa.appointment_id, sa.schedule_id, sa.branch_id, sa.doctor_id, sa.change_type,
  a.scheduled_at, sa.detected_at, sa.resolved_at`;
const FROM = `schedule_affected_appointments sa JOIN appointments a ON a.appointment_id = sa.appointment_id`;

const toItem = (r: AffectedRow) => ({
  affectedId: r.affected_id,
  appointmentId: r.appointment_id,
  scheduleId: r.schedule_id,
  branchId: r.branch_id,
  doctorId: r.doctor_id,
  changeType: r.change_type,
  scheduledAt: r.scheduled_at.toISOString(),
  detectedAt: r.detected_at.toISOString(),
  resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
});

const forbidden = (detail: string) => new ProblemException(HttpStatus.FORBIDDEN, 'INSUFFICIENT_PERMISSION', detail);

/**
 * Appointments left on slots closed by a doctor schedule change (#32), for the branch desk (#120).
 * Rows are written by ScheduleSyncService; cancel/reschedule of the appointment resolves them in AppointmentsService.
 */
@Injectable()
export class AffectedAppointmentsService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(principal: Principal, q: ListAffectedQueryDto) {
    const scope = listScope(principal, SCOPES.affectedRead, { patient: 'a.patient_id', doctor: 'sa.doctor_id', branch: 'sa.branch_id' });
    if (!scope.global && scope.parts.length === 0) throw forbidden('Token thiếu claim phạm vi dữ liệu (branchIds).');
    if (scope.branchIds && q.branchId && !scope.branchIds.includes(q.branchId)) {
      throw forbidden('branchId nằm ngoài phạm vi được cấp.');
    }
    if (q.fromDate && q.toDate && q.toDate < q.fromDate) {
      throw validationProblem([{ field: 'toDate', reason: 'toDate must not be before fromDate' }]);
    }
    const { page, size } = resolvePage(q, this.config.pagination);
    const where = new WhereBuilder();
    if (!scope.global) where.any(scope.parts);
    where.add('sa.branch_id = ?', q.branchId).add('sa.doctor_id = ?', q.doctorId);
    if (q.fromDate !== undefined || q.toDate !== undefined) {
      const localDate = `(a.scheduled_at AT TIME ZONE ${where.next(this.config.timezone)})::date`;
      where.add(`${localDate} >= ?::date`, q.fromDate).add(`${localDate} <= ?::date`, q.toDate);
    }
    if (q.resolved !== undefined) where.raw(q.resolved === 'true' ? 'sa.resolved_at IS NOT NULL' : 'sa.resolved_at IS NULL');

    const total = await this.db.query<{ total: string }>(`SELECT count(*) AS total FROM ${FROM} ${where.clause}`, where.params);
    const direction = q.sort === 'detectedAt,asc' ? 'ASC' : 'DESC';
    const rows = await this.db.query<AffectedRow>(
      `SELECT ${COLUMNS} FROM ${FROM} ${where.clause}
       ORDER BY sa.detected_at ${direction}, sa.affected_id ${direction}
       LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    return { data: rows.rows.map(toItem), meta: pageMeta(page, size, Number(total.rows[0].total)) };
  }

  /** Marks the row resolved; idempotent (a resolved row keeps its resolvedAt). Out of scope reads as 404. */
  async resolve(principal: Principal, affectedId: string) {
    return this.db.withTransaction(async (client) => {
      const r = await client.query<{ branch_id: string }>(
        `SELECT branch_id FROM schedule_affected_appointments WHERE affected_id = $1 FOR UPDATE`,
        [affectedId],
      );
      if (r.rows.length === 0 || !coversBranch(principal, SCOPES.affectedResolve, r.rows[0].branch_id)) {
        throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch hẹn bị ảnh hưởng.');
      }
      await client.query(
        `UPDATE schedule_affected_appointments SET resolved_at = now() WHERE affected_id = $1 AND resolved_at IS NULL`,
        [affectedId],
      );
      const row = await client.query<AffectedRow>(`SELECT ${COLUMNS} FROM ${FROM} WHERE sa.affected_id = $1`, [affectedId]);
      return toItem(row.rows[0]);
    });
  }
}
