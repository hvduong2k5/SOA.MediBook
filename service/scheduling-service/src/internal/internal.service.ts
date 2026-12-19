import { HttpStatus, Injectable } from '@nestjs/common';
import { ProblemException } from '../common/problem-details';
import { validationProblem } from '../common/query';
import { DatabaseService } from '../db/database.service';
import { PatientScopeQueryDto } from './internal.dto';

/** Reads for other services inside the cluster (Clinical, Consumer); no end-user token is involved. */
@Injectable()
export class InternalService {
  constructor(private readonly db: DatabaseService) {}

  /** Status and doctor of a queue ticket, as Clinical's HttpQueueTicketChecker reads them. */
  async queueTicket(id: string): Promise<{
    queueTicketId: string;
    status: string;
    assignedDoctorId: string;
  }> {
    const r = await this.db.query<{
      queue_ticket_id: string;
      status: string;
      doctor_id: string;
    }>(`SELECT queue_ticket_id, status, doctor_id FROM queue_tickets WHERE queue_ticket_id = $1`, [id]);
    if (r.rows.length === 0) {
      throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy queue ticket.');
    }
    const t = r.rows[0];
    return {
      queueTicketId: t.queue_ticket_id,
      status: t.status,
      assignedDoctorId: t.doctor_id,
    };
  }

  /**
   * Patients of a doctor (ASSIGNED) or of branches (BRANCH): anyone with a non-cancelled appointment or a queue
   * ticket there, as Consumer's HttpAssignmentResolver reads them.
   */
  async patientScope(q: PatientScopeQueryDto): Promise<{ patientIds: string[] }> {
    if (q.scope === 'ASSIGNED' && !q.doctorId) {
      throw validationProblem([
        {
          field: 'doctorId',
          reason: 'doctorId is required for scope ASSIGNED',
        },
      ]);
    }
    if (q.scope === 'BRANCH' && !q.branchId?.length) {
      throw validationProblem([{ field: 'branchId', reason: 'branchId is required for scope BRANCH' }]);
    }
    const [column, value] = q.scope === 'ASSIGNED' ? ['doctor_id', [q.doctorId!]] : ['branch_id', q.branchId!];
    const r = await this.db.query<{ patient_id: string }>(
      `SELECT patient_id FROM appointments WHERE ${column} = ANY($1::uuid[]) AND status <> 'CANCELLED'
       UNION
       SELECT patient_id FROM queue_tickets WHERE ${column} = ANY($1::uuid[])
       ORDER BY patient_id`,
      [value],
    );
    return { patientIds: r.rows.map((row) => row.patient_id) };
  }
}
