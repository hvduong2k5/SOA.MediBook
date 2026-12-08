import { HttpStatus, Injectable } from '@nestjs/common';
import { Principal } from '../common/auth.guard';
import { ProblemException } from '../common/problem-details';
import { accessTo, SCOPES } from '../common/scope';
import { DatabaseService } from '../db/database.service';
import { OutboxService } from '../events/outbox.service';
import { SetDoctorStatusDto } from './queue.dto';
import { DoctorStatusChange, emitDoctorStatus, forbidden, invalidTransition, lockDoctorQueues } from './queue-support';

const COLUMNS = `doctor_id, branch_id, room_id, state, current_queue_ticket_id, note, updated_by_user_id, updated_at`;

interface StatusRow {
  doctor_id: string;
  branch_id: string | null;
  room_id: string | null;
  state: string;
  current_queue_ticket_id: string | null;
  note: string | null;
  updated_by_user_id: string | null;
  updated_at: Date;
}

/** DoctorOperationalStatus (contract). */
function toStatus(r: StatusRow) {
  return {
    doctorId: r.doctor_id,
    branchId: r.branch_id,
    roomId: r.room_id,
    state: r.state,
    currentQueueTicketId: r.current_queue_ticket_id,
    note: r.note,
    updatedByUserId: r.updated_by_user_id,
    updatedAt: r.updated_at.toISOString(),
  };
}

const notInitialised = () =>
  new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Trạng thái vận hành của bác sĩ chưa được khởi tạo.');

@Injectable()
export class DoctorStatusService {
  constructor(
    private readonly db: DatabaseService,
    private readonly outbox: OutboxService,
  ) {}

  /** The doctor themself (ASSIGNED), or queue.read.all for the doctor's branch (Admin: any). */
  async get(principal: Principal, doctorId: string) {
    const r = await this.db.query<StatusRow>(`SELECT ${COLUMNS} FROM doctor_operational_status WHERE doctor_id = $1`, [doctorId]);
    const row = r.rows[0];
    if (
      !row ||
      !accessTo(principal, SCOPES.queueStaffRead, {
        patientId: '',
        doctorId,
        branchId: row.branch_id ?? '',
      })
    ) {
      throw notInitialised();
    }
    return toStatus(row);
  }

  /**
   * doctor.status.manage.self for the doctor's own id, or doctor.status.manage.all with role ADMIN. While the doctor
   * holds a CALLED/IN_PROGRESS ticket the only allowed state is BUSY.
   */
  async set(principal: Principal, doctorId: string, dto: SetDoctorStatusDto) {
    const self = principal.permissions.includes('doctor.status.manage.self') && principal.doctorId === doctorId;
    const admin = (principal.grants ?? []).some((grant) => grant.permission === 'doctor.status.manage.all' && grant.scope === 'GLOBAL');
    if (!self && !admin) throw forbidden('Chỉ bác sĩ đó hoặc Admin được đổi trạng thái vận hành.');
    return this.db.withTransaction(async (client) => {
      await lockDoctorQueues(client, [doctorId]);
      const known = await client.query<{ branch_id: string }>(
        `SELECT branch_id FROM slots WHERE doctor_id = $1 ORDER BY abs(extract(epoch FROM starts_at - now())) LIMIT 1`,
        [doctorId],
      );
      if (known.rows.length === 0) {
        throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy bác sĩ (chưa có lịch làm việc).');
      }
      const active = await client.query<{
        queue_ticket_id: string;
        status: string;
      }>(
        `SELECT queue_ticket_id, status FROM queue_tickets WHERE doctor_id = $1 AND status IN ('CALLED', 'IN_PROGRESS') LIMIT 1`,
        [doctorId],
      );
      const current = active.rows[0];
      if (current && dto.state !== 'BUSY') {
        throw invalidTransition(`Bác sĩ đang có ticket ${current.status}; chỉ được đặt BUSY cho tới khi xử lý xong.`);
      }
      const r = await client.query<StatusRow & { previous_state: string | null }>(
        `WITH prev AS (SELECT state FROM doctor_operational_status WHERE doctor_id = $1)
         INSERT INTO doctor_operational_status (doctor_id, branch_id, room_id, state, current_queue_ticket_id, note,
           updated_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (doctor_id) DO UPDATE SET room_id = COALESCE(EXCLUDED.room_id, doctor_operational_status.room_id),
           state = EXCLUDED.state, current_queue_ticket_id = EXCLUDED.current_queue_ticket_id, note = EXCLUDED.note,
           updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
         RETURNING ${COLUMNS}, (SELECT state FROM prev) AS previous_state`,
        [
          doctorId,
          known.rows[0].branch_id,
          dto.roomId ?? null,
          dto.state,
          current?.queue_ticket_id ?? null,
          dto.note ?? null,
          principal.userId,
        ],
      );
      const row = r.rows[0];
      if (row.previous_state !== row.state) await emitDoctorStatus(this.outbox, client, row as DoctorStatusChange);
      return toStatus(row);
    });
  }
}
