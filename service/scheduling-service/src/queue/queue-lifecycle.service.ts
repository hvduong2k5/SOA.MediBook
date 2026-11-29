import { Inject, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuditLogsService } from '../admin/audit-logs.service';
import { Principal } from '../common/auth.guard';
import { validationProblem } from '../common/query';
import { coversBranch, ScopeRule, SCOPES } from '../common/scope';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { OutboxService, ROUTING } from '../events/outbox.service';
import { CallNextDto, DispatchDto, ReprioritizeDto, TransferDto } from './queue.dto';
import {
  doctorRoom,
  emitAppointmentExpired,
  emitDoctorStatus,
  emitTicketEvent,
  forbidden,
  graceExceeded,
  invalidTransition,
  isDoctorActive,
  loadQueuePolicy,
  lockDoctorQueues,
  lockHeadTicket,
  orderConflict,
  readTicket,
  reassign,
  recordEvent,
  releaseDoctor,
  setDoctorBusy,
  syncCheckIn,
  ticketNotFound,
  writeAppointmentHistory,
} from './queue-support';
import { PositionedTicketRow, TICKET_COLUMNS, TicketRow, toQueueTicket } from './ticket.mapper';

const WAITING = ['WAITING', 'LATE'];

/**
 * Ticket state machine (agent.md §12): WAITING/LATE → CALLED → IN_PROGRESS → COMPLETED, plus LATE, NO_SHOW,
 * dispatch, transfer and reprioritize by the branch desk. A doctor holds at most one CALLED/IN_PROGRESS ticket.
 */
@Injectable()
export class QueueLifecycleService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditLogsService,
    private readonly outbox: OutboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The backend picks the head of the calling doctor's queue for today. */
  async callNext(principal: Principal, dto: CallNextDto) {
    const doctorId = requireDoctor(principal);
    return this.db.withTransaction(async (client) => {
      await lockDoctorQueues(client, [doctorId]);
      await assertCanCall(client, doctorId);
      const headId = await lockHeadTicket(client, doctorId, this.config.timezone);
      if (!headId) throw orderConflict('Không có ticket nào đang chờ trong hàng đợi của bác sĩ hôm nay.');
      return this.markCalled(client, principal, (await lockTicket(client, headId))!, dto.roomId ?? null);
    });
  }

  /** Recall of the CALLED ticket, or a call of the WAITING/LATE ticket at the head of the queue. */
  async call(principal: Principal, ticketId: string) {
    const doctorId = requireDoctor(principal);
    return this.db.withTransaction(async (client) => {
      await lockDoctorQueues(client, [doctorId]);
      const t = await lockOwnTicket(client, ticketId, doctorId);
      if (t.status === 'CALLED') {
        await client.query(`UPDATE queue_tickets SET called_at = now(), updated_at = now() WHERE queue_ticket_id = $1`, [
          ticketId,
        ]);
        await recordEvent(client, ticketId, 'RECALLED', 'CALLED', 'CALLED', principal.userId, null);
        await this.emitCalled(client, ticketId);
        return this.read(client, ticketId);
      }
      if (!WAITING.includes(t.status)) throw invalidTransition(`Không thể gọi ticket đang ở trạng thái ${t.status}.`);
      await assertCanCall(client, doctorId);
      const head = await client.query<{ queue_ticket_id: string }>(
        `SELECT h.queue_ticket_id FROM queue_tickets h JOIN queue_tickets t ON t.queue_ticket_id = $2
         WHERE h.doctor_id = $1 AND h.queue_date = t.queue_date AND h.status IN ('WAITING', 'LATE')
         ORDER BY h.priority_score DESC, h.checked_in_at ASC, h.ticket_number ASC, h.queue_ticket_id ASC LIMIT 1`,
        [doctorId, ticketId],
      );
      if (head.rows[0]?.queue_ticket_id !== ticketId) {
        throw orderConflict('Ticket không ở đầu hàng đợi; gọi ticket đầu hàng hoặc dùng call-next.');
      }
      return this.markCalled(client, principal, t, null);
    });
  }

  /** CALLED → IN_PROGRESS. */
  async start(principal: Principal, ticketId: string) {
    const doctorId = requireDoctor(principal);
    return this.db.withTransaction(async (client) => {
      await lockDoctorQueues(client, [doctorId]);
      const t = await lockOwnTicket(client, ticketId, doctorId);
      if (t.status !== 'CALLED') throw invalidTransition(`Chỉ bắt đầu khám được ticket CALLED (hiện tại ${t.status}).`);
      await this.setStatus(client, principal, t, 'IN_PROGRESS', 'STARTED', null, 'started_at = now()');
      if (t.appointment_id) {
        await client.query(`UPDATE appointments SET started_at = now(), updated_at = now() WHERE appointment_id = $1`, [
          t.appointment_id,
        ]);
      }
      await emitDoctorStatus(
        this.outbox,
        client,
        await setDoctorBusy(client, doctorId, t.branch_id, null, ticketId, principal.userId),
      );
      const now = (await lockTicket(client, ticketId))!;
      await emitTicketEvent(this.outbox, client, ticketId, ROUTING.ticketStarted, {
        ...ticketRef(now),
        roomId: now.room_id,
        startedAt: now.started_at!.toISOString(),
      });
      return this.read(client, ticketId);
    });
  }

  /** IN_PROGRESS → COMPLETED; the appointment completes and the doctor is AVAILABLE again. */
  async complete(principal: Principal, ticketId: string) {
    const doctorId = requireDoctor(principal);
    return this.db.withTransaction(async (client) => {
      await lockDoctorQueues(client, [doctorId]);
      const t = await lockOwnTicket(client, ticketId, doctorId);
      if (t.status !== 'IN_PROGRESS') throw invalidTransition(`Chỉ hoàn tất được ticket IN_PROGRESS (hiện tại ${t.status}).`);
      await this.setStatus(client, principal, t, 'COMPLETED', 'COMPLETED', null, 'completed_at = now()');
      if (t.appointment_id) {
        const a = await client.query<{ status: string }>(`SELECT status FROM appointments WHERE appointment_id = $1 FOR UPDATE`, [
          t.appointment_id,
        ]);
        await client.query(
          `UPDATE appointments SET status = 'COMPLETED', completed_at = now(), updated_at = now() WHERE appointment_id = $1`,
          [t.appointment_id],
        );
        await writeAppointmentHistory(
          client,
          t.appointment_id,
          'COMPLETED',
          a.rows[0].status,
          'COMPLETED',
          null,
          principal.userId,
        );
      }
      const now = (await lockTicket(client, ticketId))!;
      await emitTicketEvent(this.outbox, client, ticketId, ROUTING.ticketCompleted, {
        ...ticketRef(now),
        completedAt: now.completed_at!.toISOString(),
        completionCode: 'NORMAL',
      });
      await emitDoctorStatus(this.outbox, client, await releaseDoctor(client, doctorId, principal.userId));
      return this.read(client, ticketId);
    });
  }

  /** Inside the grace period of the appointment: LATE with the late score. Past it: 422 GRACE_PERIOD_EXCEEDED. */
  async markLate(principal: Principal, ticketId: string, reason: string | undefined) {
    return this.db.withTransaction(async (client) => {
      const t = await this.lockForDesk(client, principal, ticketId, SCOPES.reprioritize);
      if (t.source !== 'APPOINTMENT' || !['WAITING', 'CALLED'].includes(t.status)) {
        throw invalidTransition(
          `Chỉ ticket APPOINTMENT đang WAITING/CALLED mới được đánh dấu trễ (hiện tại ${t.source}/${t.status}).`,
        );
      }
      const rules = await loadQueuePolicy(client);
      const g = await client.query<{ past: boolean }>(
        `SELECT now() > scheduled_at + make_interval(mins => $2) AS past FROM appointments WHERE appointment_id = $1`,
        [t.appointment_id, rules.graceMinutes],
      );
      if (g.rows[0].past) throw graceExceeded();
      const before = (await readTicket(client, rules, ticketId))!;
      await this.setStatus(client, principal, t, 'LATE', 'MARKED_LATE', reason ?? null, 'priority_score = $3', [rules.lateScore]);
      if (t.status === 'CALLED')
        await emitDoctorStatus(this.outbox, client, await releaseDoctor(client, t.doctor_id, principal.userId));
      await this.emitReordered(client, principal, before, 'LATE_ARRIVAL');
      await this.auditChange(client, principal, t, 'QUEUE_TICKET_MARKED_LATE', {
        before: { status: t.status, priorityScore: t.priority_score },
        after: { status: 'LATE', priorityScore: rules.lateScore },
      });
      return this.read(client, ticketId);
    });
  }

  /** NO_SHOW; the appointment, if any, becomes EXPIRED with history NO_SHOW. */
  async markNoShow(principal: Principal, ticketId: string, reason: string | undefined) {
    return this.db.withTransaction(async (client) => {
      const t = await this.lockForDesk(client, principal, ticketId, SCOPES.reprioritize);
      if (!['WAITING', 'CALLED', 'LATE'].includes(t.status)) {
        throw invalidTransition(`Không thể đánh dấu vắng mặt ticket đang ở trạng thái ${t.status}.`);
      }
      await this.setStatus(client, principal, t, 'NO_SHOW', 'NO_SHOW', reason ?? null);
      if (t.appointment_id) {
        const a = await client.query<{ status: string }>(`SELECT status FROM appointments WHERE appointment_id = $1 FOR UPDATE`, [
          t.appointment_id,
        ]);
        const status = a.rows[0].status;
        if (status === 'PENDING' || status === 'CONFIRMED') {
          const expired = await client.query<{ appointment_id: string; patient_id: string; updated_at: Date }>(
            `UPDATE appointments SET status = 'EXPIRED', updated_at = now() WHERE appointment_id = $1
             RETURNING appointment_id, patient_id, updated_at`,
            [t.appointment_id],
          );
          await writeAppointmentHistory(client, t.appointment_id, 'NO_SHOW', status, 'EXPIRED', reason ?? null, principal.userId);
          await emitAppointmentExpired(this.outbox, client, expired.rows[0], 'NO_SHOW');
        }
      }
      if (t.status === 'CALLED')
        await emitDoctorStatus(this.outbox, client, await releaseDoctor(client, t.doctor_id, principal.userId));
      await this.auditChange(client, principal, t, 'QUEUE_TICKET_NO_SHOW', {
        before: { status: t.status },
        after: { status: 'NO_SHOW' },
      });
      return this.read(client, ticketId);
    });
  }

  /** Assigns a waiting ticket to a doctor/room of the same branch. */
  async dispatch(principal: Principal, ticketId: string, dto: DispatchDto) {
    return this.db.withTransaction(async (client) => {
      const t = await this.lockForDesk(client, principal, ticketId, SCOPES.dispatch, dto.doctorId);
      assertWaiting(t, 'phân công');
      const sameDoctor = dto.doctorId === t.doctor_id;
      const roomId = dto.roomId ?? (sameDoctor ? t.room_id : await doctorRoom(client, dto.doctorId));
      if (sameDoctor && roomId === t.room_id) {
        throw validationProblem([
          {
            field: 'doctorId',
            reason: 'ticket is already assigned to this doctor and room',
          },
        ]);
      }
      if (!sameDoctor) await this.assertActive(client, dto.doctorId, t.branch_id, 'doctorId');
      await this.move(client, principal, t, dto.doctorId, roomId, 'DISPATCHED', null);
      await this.emitDispatched(client, principal, ticketId, 'DISPATCH');
      await this.auditChange(client, principal, t, 'QUEUE_TICKET_DISPATCHED', {
        before: { doctorId: t.doctor_id, roomId: t.room_id },
        after: { doctorId: dto.doctorId, roomId },
      });
      return this.read(client, ticketId);
    });
  }

  /** Moves a waiting ticket to another doctor, keeping checkedInAt and priorityScore. */
  async transfer(principal: Principal, ticketId: string, dto: TransferDto) {
    return this.db.withTransaction(async (client) => {
      const t = await this.lockForDesk(client, principal, ticketId, SCOPES.transfer, dto.toDoctorId);
      assertWaiting(t, 'chuyển');
      if (dto.toDoctorId === t.doctor_id) {
        throw validationProblem([
          {
            field: 'toDoctorId',
            reason: 'toDoctorId must differ from the current doctor',
          },
        ]);
      }
      await this.assertActive(client, dto.toDoctorId, t.branch_id, 'toDoctorId');
      const roomId = dto.toRoomId ?? (await doctorRoom(client, dto.toDoctorId));
      await client.query(
        `INSERT INTO queue_transfer_histories (queue_ticket_id, branch_id, from_doctor_id, to_doctor_id, from_room_id, to_room_id,
           reason, transferred_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [ticketId, t.branch_id, t.doctor_id, dto.toDoctorId, t.room_id, roomId, dto.reason, principal.userId],
      );
      await this.move(client, principal, t, dto.toDoctorId, roomId, 'TRANSFERRED', dto.reason);
      await this.emitDispatched(client, principal, ticketId, 'TRANSFER');
      await this.auditChange(client, principal, t, 'QUEUE_TICKET_TRANSFERRED', {
        before: { doctorId: t.doctor_id, roomId: t.room_id },
        after: { doctorId: dto.toDoctorId, roomId },
      });
      return this.read(client, ticketId);
    });
  }

  async reprioritize(principal: Principal, ticketId: string, dto: ReprioritizeDto) {
    return this.db.withTransaction(async (client) => {
      const t = await this.lockForDesk(client, principal, ticketId, SCOPES.reprioritize);
      assertWaiting(t, 'đổi độ ưu tiên');
      if (dto.priorityScore === t.priority_score) {
        throw validationProblem([
          {
            field: 'priorityScore',
            reason: 'priorityScore must differ from the current score',
          },
        ]);
      }
      const before = (await readTicket(client, await loadQueuePolicy(client), ticketId))!;
      await client.query(`UPDATE queue_tickets SET priority_score = $2, updated_at = now() WHERE queue_ticket_id = $1`, [
        ticketId,
        dto.priorityScore,
      ]);
      await recordEvent(client, ticketId, 'REPRIORITIZED', t.status, t.status, principal.userId, dto.reason);
      await this.emitReordered(client, principal, before, 'REPRIORITIZE');
      await this.auditChange(client, principal, t, 'QUEUE_TICKET_REPRIORITIZED', {
        before: { priorityScore: t.priority_score },
        after: { priorityScore: dto.priorityScore },
        reason: dto.reason,
      });
      return this.read(client, ticketId);
    });
  }

  private async markCalled(client: PoolClient, principal: Principal, t: TicketRow, roomId: string | null) {
    await this.setStatus(client, principal, t, 'CALLED', 'CALLED', null, 'called_at = now(), room_id = COALESCE($3, room_id)', [
      roomId,
    ]);
    await emitDoctorStatus(
      this.outbox,
      client,
      await setDoctorBusy(client, t.doctor_id, t.branch_id, roomId, t.queue_ticket_id, principal.userId),
    );
    await this.emitCalled(client, t.queue_ticket_id);
    return this.read(client, t.queue_ticket_id);
  }

  /** QueueTicketCalled; callSequence counts the calls and recalls of the ticket so far. */
  private async emitCalled(client: PoolClient, ticketId: string): Promise<void> {
    const r = await client.query<TicketRow & { call_sequence: number }>(
      `SELECT ${TICKET_COLUMNS}, (SELECT count(*)::int FROM queue_ticket_events e
         WHERE e.queue_ticket_id = t.queue_ticket_id AND e.event_type IN ('CALLED', 'RECALLED')) AS call_sequence
       FROM queue_tickets t WHERE t.queue_ticket_id = $1`,
      [ticketId],
    );
    const t = r.rows[0];
    await emitTicketEvent(this.outbox, client, ticketId, ROUTING.ticketCalled, {
      ...ticketRef(t),
      roomId: t.room_id,
      ticketNumber: t.ticket_code,
      calledAt: t.called_at!.toISOString(),
      callSequence: t.call_sequence,
    });
  }

  /** QueueTicketDispatched for dispatch and transfer (the new doctor is toDoctorId). */
  private async emitDispatched(client: PoolClient, principal: Principal, ticketId: string, reasonCode: 'DISPATCH' | 'TRANSFER') {
    const t = (await lockTicket(client, ticketId))!;
    await emitTicketEvent(this.outbox, client, ticketId, ROUTING.ticketDispatched, {
      queueTicketId: t.queue_ticket_id,
      patientId: t.patient_id,
      branchId: t.branch_id,
      toDoctorId: t.doctor_id,
      dispatchedAt: t.updated_at.toISOString(),
      actorUserId: principal.userId,
      reasonCode,
    });
  }

  /** QueueTicketReordered with the queue position before and after (null while not waiting). */
  private async emitReordered(
    client: PoolClient,
    principal: Principal,
    before: PositionedTicketRow,
    reasonCode: 'LATE_ARRIVAL' | 'REPRIORITIZE',
  ): Promise<void> {
    const after = (await readTicket(client, await loadQueuePolicy(client), before.queue_ticket_id))!;
    await emitTicketEvent(this.outbox, client, before.queue_ticket_id, ROUTING.ticketReordered, {
      ...ticketRef(after),
      previousPosition: before.position,
      newPosition: after.position,
      reasonCode,
      actorUserId: principal.userId,
      changedAt: after.updated_at.toISOString(),
    });
  }

  /** Status change with its event and check-in sync; `set` adds columns, using $3.. for `extra` values. */
  private async setStatus(
    client: PoolClient,
    principal: Principal,
    t: TicketRow,
    to: string,
    eventType: string,
    reason: string | null,
    set = '',
    extra: unknown[] = [],
  ): Promise<void> {
    await client.query(
      `UPDATE queue_tickets SET status = $2::queue_ticket_status, ${set ? `${set}, ` : ''}updated_at = now() WHERE queue_ticket_id = $1`,
      [t.queue_ticket_id, to, ...extra],
    );
    await syncCheckIn(client, t.queue_ticket_id, to);
    await recordEvent(client, t.queue_ticket_id, eventType, t.status, to, principal.userId, reason);
  }

  private async move(
    client: PoolClient,
    principal: Principal,
    t: TicketRow,
    doctorId: string,
    roomId: string | null,
    eventType: 'DISPATCHED' | 'TRANSFERRED',
    reason: string | null,
  ): Promise<void> {
    await client.query(`UPDATE queue_tickets SET doctor_id = $2, room_id = $3, updated_at = now() WHERE queue_ticket_id = $1`, [
      t.queue_ticket_id,
      doctorId,
      roomId,
    ]);
    await reassign(client, t.queue_ticket_id, doctorId, roomId, principal.userId, reason);
    await recordEvent(client, t.queue_ticket_id, eventType, t.status, t.status, principal.userId, reason);
  }

  /**
   * Desk operations: the ticket must be in a branch the principal covers (404 otherwise). The doctor queues involved
   * are locked before the ticket row, in the same order as the doctor operations.
   */
  private async lockForDesk(client: PoolClient, principal: Principal, ticketId: string, rule: ScopeRule, otherDoctor?: string) {
    const peek = await client.query<{ doctor_id: string; branch_id: string }>(
      `SELECT doctor_id, branch_id FROM queue_tickets WHERE queue_ticket_id = $1`,
      [ticketId],
    );
    const p = peek.rows[0];
    if (!p || !coversBranch(principal, rule, p.branch_id)) throw ticketNotFound();
    await lockDoctorQueues(client, otherDoctor ? [p.doctor_id, otherDoctor] : [p.doctor_id]);
    const t = (await lockTicket(client, ticketId))!;
    if (t.doctor_id !== p.doctor_id) throw orderConflict('Ticket vừa được chuyển cho bác sĩ khác; hãy thử lại.');
    return t;
  }

  private async assertActive(client: PoolClient, doctorId: string, branchId: string, field: string): Promise<void> {
    if (!(await isDoctorActive(client, doctorId, branchId, this.config.timezone))) {
      throw validationProblem([
        {
          field,
          reason: 'doctor has no slot at this branch today or is OFFLINE/ON_BREAK',
        },
      ]);
    }
  }

  private async auditChange(
    client: PoolClient,
    principal: Principal,
    t: TicketRow,
    action: string,
    detail: Record<string, unknown>,
  ) {
    await this.audit.record(client, {
      actorUserId: principal.userId,
      action,
      resourceType: 'QUEUE_TICKET',
      resourceId: t.queue_ticket_id,
      branchId: t.branch_id,
      detail,
    });
  }

  private async read(client: PoolClient, ticketId: string) {
    return toQueueTicket((await readTicket(client, await loadQueuePolicy(client), ticketId))!);
  }
}

/** Fields every queue ticket event starts with. */
function ticketRef(t: TicketRow) {
  return { queueTicketId: t.queue_ticket_id, patientId: t.patient_id, doctorId: t.doctor_id, branchId: t.branch_id };
}

function requireDoctor(principal: Principal): string {
  if (principal.doctorId === undefined) throw forbidden('Token thiếu claim doctorId.');
  return principal.doctorId;
}

function assertWaiting(t: TicketRow, verb: string): void {
  if (!WAITING.includes(t.status)) throw invalidTransition(`Chỉ ${verb} được ticket đang WAITING/LATE (hiện tại ${t.status}).`);
}

async function lockTicket(client: PoolClient, ticketId: string): Promise<TicketRow | undefined> {
  const r = await client.query<TicketRow>(
    `SELECT ${TICKET_COLUMNS} FROM queue_tickets t WHERE t.queue_ticket_id = $1 FOR UPDATE`,
    [ticketId],
  );
  return r.rows[0];
}

/** Ticket of the calling doctor; another doctor's ticket is 404 like a missing one. */
async function lockOwnTicket(client: PoolClient, ticketId: string, doctorId: string): Promise<TicketRow> {
  const t = await lockTicket(client, ticketId);
  if (!t || t.doctor_id !== doctorId) throw ticketNotFound();
  return t;
}

/** The doctor must be available and not already holding a CALLED/IN_PROGRESS ticket. */
async function assertCanCall(client: PoolClient, doctorId: string): Promise<void> {
  const s = await client.query<{ state: string }>(`SELECT state FROM doctor_operational_status WHERE doctor_id = $1`, [doctorId]);
  const state = s.rows[0]?.state;
  if (state === 'OFFLINE' || state === 'ON_BREAK') throw invalidTransition(`Bác sĩ đang ở trạng thái ${state}.`);
  const active = await client.query(
    `SELECT 1 FROM queue_tickets WHERE doctor_id = $1 AND status IN ('CALLED', 'IN_PROGRESS') LIMIT 1`,
    [doctorId],
  );
  if (active.rows.length > 0) {
    throw orderConflict('Bác sĩ đang có ticket được gọi hoặc đang khám; hoàn tất ticket đó trước khi gọi ticket khác.');
  }
}
