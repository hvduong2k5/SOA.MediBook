import { Inject, Injectable } from '@nestjs/common';
import { Principal } from '../common/auth.guard';
import { pageMeta, resolvePage, validationProblem, WhereBuilder } from '../common/query';
import { accessTo, listScope, ScopeRule, SCOPES } from '../common/scope';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { toCheckIn } from './check-ins.service';
import {
  ListCheckInsQueryDto,
  ListMyQueueTicketsQueryDto,
  ListQueueAssignmentsQueryDto,
  ListQueueEventsQueryDto,
  ListQueueTicketsQueryDto,
  ListQueueTransfersQueryDto,
} from './queue.dto';
import { forbidden, loadQueuePolicy, readTicket, ticketNotFound, today } from './queue-support';
import { PositionedTicketRow, ticketSelect, toQueueTicket } from './ticket.mapper';

const TICKET_SCOPE_COLUMNS = {
  patient: 't.patient_id',
  doctor: 't.doctor_id',
  branch: 't.branch_id',
};
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

interface EventRow {
  queue_event_id: string;
  queue_ticket_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string;
  actor_user_id: string | null;
  reason: string | null;
  occurred_at: Date;
}

interface AssignmentRow {
  assignment_id: string;
  queue_ticket_id: string;
  doctor_id: string;
  room_id: string | null;
  assigned_by_user_id: string | null;
  assigned_at: Date;
  unassigned_at: Date | null;
  reason: string | null;
}

interface TransferRow {
  transfer_id: string;
  queue_ticket_id: string;
  branch_id: string;
  from_doctor_id: string;
  to_doctor_id: string;
  from_room_id: string | null;
  to_room_id: string | null;
  reason: string | null;
  transferred_by_user_id: string | null;
  transferred_at: Date;
}

type CheckInTicketRow = PositionedTicketRow & {
  check_in_id: string;
  ci_checked_in_at: Date;
  check_in_method: string;
  arrival_type: string;
  ci_created_at: Date;
};

@Injectable()
export class QueueReadService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Queue snapshot in queue order (one day, default today), limited to the principal's data scope. */
  async list(principal: Principal, q: ListQueueTicketsQueryDto) {
    const where = this.staffWhere(principal, q.branchId);
    this.addDay(where, q.date);
    where
      .add('t.branch_id = ?', q.branchId)
      .add('t.doctor_id = ?', q.doctorId)
      .add('t.room_id = ?', q.roomId)
      .add('t.status = ?::queue_ticket_status', q.status);
    return this.pageOfTickets(where, q, 't.priority_score DESC, t.checked_in_at ASC, t.ticket_number ASC, t.queue_ticket_id ASC');
  }

  async listMine(principal: Principal, q: ListMyQueueTicketsQueryDto) {
    if (principal.patientId === undefined) throw forbidden('Token thiếu claim patientId.');
    const where = new WhereBuilder()
      .add('t.patient_id = ?', principal.patientId)
      .add('t.status = ?::queue_ticket_status', q.status);
    const dir = q.sort === 'checkedInAt,asc' ? 'ASC' : 'DESC';
    return this.pageOfTickets(where, q, `t.checked_in_at ${dir}, t.queue_ticket_id ${dir}`);
  }

  async get(principal: Principal, ticketId: string) {
    const row = await readTicket(this.db, await loadQueuePolicy(this.db), ticketId);
    if (!row || !accessTo(principal, SCOPES.queueRead, ticketTarget(row))) throw ticketNotFound();
    return toQueueTicket(row);
  }

  async listCheckIns(principal: Principal, q: ListCheckInsQueryDto) {
    const where = this.staffWhere(principal, q.branchId);
    this.addDay(where, q.date);
    where.add('t.branch_id = ?', q.branchId).add('t.doctor_id = ?', q.doctorId);
    const { page, size } = resolvePage(q, this.config.pagination);
    const rules = await loadQueuePolicy(this.db);
    const join = 'JOIN check_ins ci ON ci.queue_ticket_id = t.queue_ticket_id';
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*) AS total FROM queue_tickets t ${join} ${where.clause}`,
      where.params,
    );
    const dir = q.sort === 'checkedInAt,desc' ? 'DESC' : 'ASC';
    const rows = await this.db.query<CheckInTicketRow>(
      `${ticketSelect(
        rules.averageMinutes,
        `ci.check_in_id, ci.checked_in_at AS ci_checked_in_at, ci.check_in_method, ci.arrival_type, ci.created_at AS ci_created_at`,
      )} ${join} ${where.clause}
       ORDER BY ci.checked_in_at ${dir}, ci.check_in_id ${dir}
       LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    return {
      data: rows.rows.map((r) =>
        toCheckIn(
          {
            check_in_id: r.check_in_id,
            appointment_id: r.appointment_id!,
            patient_id: r.patient_id,
            checked_in_at: r.ci_checked_in_at,
            check_in_method: r.check_in_method,
            arrival_type: r.arrival_type,
            created_at: r.ci_created_at,
          },
          r,
        ),
      ),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  async events(principal: Principal, ticketId: string, q: ListQueueEventsQueryDto) {
    await this.assertTicketInScope(principal, ticketId, SCOPES.queueAudit);
    const { page, size } = resolvePage(q, this.config.pagination);
    const dir = q.sort === 'occurredAt,desc' ? 'DESC' : 'ASC';
    const [total, rows] = await Promise.all([
      this.db.query<{ total: string }>(`SELECT count(*) AS total FROM queue_ticket_events WHERE queue_ticket_id = $1`, [
        ticketId,
      ]),
      this.db.query<EventRow>(
        `SELECT queue_event_id, queue_ticket_id, event_type, from_status, to_status, actor_user_id, reason, occurred_at
         FROM queue_ticket_events WHERE queue_ticket_id = $1
         ORDER BY occurred_at ${dir}, queue_event_id ${dir} LIMIT $2 OFFSET $3`,
        [ticketId, size, page * size],
      ),
    ]);
    return {
      data: rows.rows.map((e) => ({
        queueEventId: e.queue_event_id,
        queueTicketId: e.queue_ticket_id,
        eventType: e.event_type,
        fromStatus: e.from_status,
        toStatus: e.to_status,
        actorUserId: e.actor_user_id,
        reason: e.reason,
        occurredAt: e.occurred_at.toISOString(),
      })),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  async assignments(principal: Principal, ticketId: string, q: ListQueueAssignmentsQueryDto) {
    await this.assertTicketInScope(principal, ticketId, SCOPES.queueAudit);
    const { page, size } = resolvePage(q, this.config.pagination);
    const dir = q.sort === 'assignedAt,desc' ? 'DESC' : 'ASC';
    const [total, rows] = await Promise.all([
      this.db.query<{ total: string }>(`SELECT count(*) AS total FROM queue_assignments WHERE queue_ticket_id = $1`, [ticketId]),
      this.db.query<AssignmentRow>(
        `SELECT assignment_id, queue_ticket_id, doctor_id, room_id, assigned_by_user_id, assigned_at, unassigned_at, reason
         FROM queue_assignments WHERE queue_ticket_id = $1
         ORDER BY assigned_at ${dir}, unassigned_at ${dir} NULLS LAST, assignment_id ${dir} LIMIT $2 OFFSET $3`,
        [ticketId, size, page * size],
      ),
    ]);
    return {
      data: rows.rows.map((a) => ({
        assignmentId: a.assignment_id,
        queueTicketId: a.queue_ticket_id,
        doctorId: a.doctor_id,
        roomId: a.room_id,
        assignedByUserId: a.assigned_by_user_id,
        assignedAt: a.assigned_at.toISOString(),
        unassignedAt: iso(a.unassigned_at),
        reason: a.reason,
      })),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  async transfers(principal: Principal, q: ListQueueTransfersQueryDto) {
    const scope = listScope(principal, SCOPES.queueTransfers, {
      patient: 'NULL',
      doctor: 'NULL',
      branch: 'branch_id',
    });
    if (!scope.global && scope.parts.length === 0) throw forbidden('Token thiếu claim phạm vi dữ liệu (branchIds).');
    if (scope.branchIds && q.branchId && !scope.branchIds.includes(q.branchId)) {
      throw forbidden('branchId nằm ngoài phạm vi được cấp.');
    }
    if (q.from && q.to && Date.parse(q.from) > Date.parse(q.to)) {
      throw validationProblem([{ field: 'from', reason: 'from must not be after to' }]);
    }
    const { page, size } = resolvePage(q, this.config.pagination);
    const where = new WhereBuilder();
    if (!scope.global) where.any(scope.parts);
    where
      .add('branch_id = ?', q.branchId)
      .add('queue_ticket_id = ?', q.queueTicketId)
      .add('transferred_at >= ?', q.from)
      .add('transferred_at <= ?', q.to);
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*) AS total FROM queue_transfer_histories ${where.clause}`,
      where.params,
    );
    const dir = q.sort === 'transferredAt,asc' ? 'ASC' : 'DESC';
    const rows = await this.db.query<TransferRow>(
      `SELECT transfer_id, queue_ticket_id, branch_id, from_doctor_id, to_doctor_id, from_room_id, to_room_id, reason,
         transferred_by_user_id, transferred_at
       FROM queue_transfer_histories ${where.clause}
       ORDER BY transferred_at ${dir}, transfer_id ${dir} LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    return {
      data: rows.rows.map((t) => ({
        transferId: t.transfer_id,
        queueTicketId: t.queue_ticket_id,
        branchId: t.branch_id,
        fromDoctorId: t.from_doctor_id,
        toDoctorId: t.to_doctor_id,
        fromRoomId: t.from_room_id,
        toRoomId: t.to_room_id,
        reason: t.reason,
        transferredByUserId: t.transferred_by_user_id,
        transferredAt: t.transferred_at.toISOString(),
      })),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  /** WHERE for staff lists: ASSIGNED (own doctor id) or BRANCH/GLOBAL; 403 without any scope or for a foreign branch. */
  private staffWhere(principal: Principal, branchId: string | undefined): WhereBuilder {
    const scope = listScope(principal, SCOPES.queueStaffRead, TICKET_SCOPE_COLUMNS);
    if (!scope.global && scope.parts.length === 0) {
      throw forbidden('Token thiếu claim phạm vi dữ liệu (doctorId hoặc branchIds).');
    }
    if (scope.branchIds && branchId && !scope.branchIds.includes(branchId)) {
      throw forbidden('branchId nằm ngoài phạm vi được cấp.');
    }
    const where = new WhereBuilder();
    if (!scope.global) where.any(scope.parts);
    return where;
  }

  private addDay(where: WhereBuilder, date: string | undefined): void {
    if (date) where.add('t.queue_date = ?::date', date);
    else where.add(`t.queue_date = ${today('?')}`, this.config.timezone);
  }

  private async pageOfTickets(where: WhereBuilder, q: { page?: number; size?: number }, orderBy: string) {
    const { page, size } = resolvePage(q, this.config.pagination);
    const rules = await loadQueuePolicy(this.db);
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*) AS total FROM queue_tickets t ${where.clause}`,
      where.params,
    );
    const rows = await this.db.query<PositionedTicketRow>(
      `${ticketSelect(rules.averageMinutes)} ${where.clause}
       ORDER BY ${orderBy} LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    return {
      data: rows.rows.map(toQueueTicket),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  private async assertTicketInScope(principal: Principal, ticketId: string, rule: ScopeRule): Promise<void> {
    const r = await this.db.query<{
      patient_id: string;
      doctor_id: string;
      branch_id: string;
    }>(`SELECT patient_id, doctor_id, branch_id FROM queue_tickets WHERE queue_ticket_id = $1`, [ticketId]);
    if (!r.rows[0] || !accessTo(principal, rule, ticketTarget(r.rows[0]))) throw ticketNotFound();
  }
}

export const ticketTarget = (t: { patient_id: string; doctor_id: string; branch_id: string }) => ({
  patientId: t.patient_id,
  doctorId: t.doctor_id,
  branchId: t.branch_id,
});
