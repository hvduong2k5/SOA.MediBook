import { HttpStatus } from '@nestjs/common';
import { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { ProblemException } from '../common/problem-details';
import { OutboxService, ROUTING } from '../events/outbox.service';
import { PositionedTicketRow, QUEUE_ORDER, ticketSelect } from './ticket.mapper';

/** DatabaseService or a transaction's PoolClient. */
export interface Queryable {
  query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<T>>;
}

export const ticketNotFound = () =>
  new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy queue ticket.');
export const forbidden = (detail: string) => new ProblemException(HttpStatus.FORBIDDEN, 'INSUFFICIENT_PERMISSION', detail);
export const invalidTransition = (detail: string) =>
  new ProblemException(HttpStatus.CONFLICT, 'INVALID_STATE_TRANSITION', detail);
export const orderConflict = (detail: string) => new ProblemException(HttpStatus.CONFLICT, 'QUEUE_ORDER_CONFLICT', detail);
export const graceExceeded = () =>
  new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'GRACE_PERIOD_EXCEEDED',
    'Đã quá grace period của lịch hẹn; tiếp nhận ngoại lệ bằng walk-in.',
  );

/** Local date of now() in the clinic zone; `tz` is the placeholder holding config.timezone. */
export const today = (tz: string) => `(now() AT TIME ZONE ${tz})::date`;

export interface QueueRules {
  onTimeScore: number;
  lateScore: number;
  walkInScore: number;
  graceMinutes: number;
  averageMinutes: number;
}

/** The DEFAULT queue policy (seeded, edited through PUT /admin/queue-policy). */
export async function loadQueuePolicy(db: Queryable): Promise<QueueRules> {
  const r = await db.query<{
    on_time_priority_score: number;
    late_priority_score: number;
    walk_in_priority_score: number;
    grace_period_minutes: number;
    average_consultation_minutes: number;
  }>(
    `SELECT on_time_priority_score, late_priority_score, walk_in_priority_score, grace_period_minutes,
            average_consultation_minutes
     FROM queue_policies WHERE policy_name = 'DEFAULT'`,
  );
  if (r.rows.length === 0) throw new Error('Queue policy "DEFAULT" is missing: run seeds/scheduling_seed.sql.');
  const p = r.rows[0];
  return {
    onTimeScore: p.on_time_priority_score,
    lateScore: p.late_priority_score,
    walkInScore: p.walk_in_priority_score,
    graceMinutes: p.grace_period_minutes,
    averageMinutes: p.average_consultation_minutes,
  };
}

/** One ticket with its current position, or undefined. */
export async function readTicket(db: Queryable, rules: QueueRules, ticketId: string): Promise<PositionedTicketRow | undefined> {
  const r = await db.query<PositionedTicketRow>(`${ticketSelect(rules.averageMinutes)} WHERE t.queue_ticket_id = $1`, [ticketId]);
  return r.rows[0];
}

/**
 * Serialises changes to doctors' queues (call, start, complete, late, no-show, dispatch, transfer, status) so two
 * requests cannot pick the same head ticket or give one doctor two active tickets. Locks are taken in id order.
 */
export async function lockDoctorQueues(client: Queryable, doctorIds: string[]): Promise<void> {
  for (const id of [...new Set(doctorIds)].sort()) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('doctor-queue:' || $1::text))`, [id]);
  }
}

/** Head of the doctor's queue on the given day (default today), locked; undefined when nobody waits. */
export async function lockHeadTicket(client: Queryable, doctorId: string, timezone: string): Promise<string | undefined> {
  const r = await client.query<{ queue_ticket_id: string }>(
    `SELECT queue_ticket_id FROM queue_tickets
     WHERE doctor_id = $1 AND queue_date = ${today('$2')} AND status IN ('WAITING', 'LATE')
     ORDER BY ${QUEUE_ORDER} LIMIT 1 FOR UPDATE`,
    [doctorId, timezone],
  );
  return r.rows[0]?.queue_ticket_id;
}

export interface NewTicket {
  appointmentId: string | null;
  patientId: string;
  doctorId: string;
  branchId: string;
  roomId: string | null;
  source: 'APPOINTMENT' | 'WALK_IN';
  priorityScore: number;
  actorUserId: string;
  eventType: 'CHECKED_IN' | 'WALK_IN_REGISTERED';
  timezone: string;
}

/**
 * Issues the next ticket number of the branch and day (advisory lock, then MAX+1; the unique constraint is the
 * backstop), inserts the WAITING ticket, its first assignment and its first event. Returns the ticket id.
 */
export async function issueTicket(client: Queryable, t: NewTicket): Promise<string> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('ticket-number:' || $1::text || ':' || ${today('$2')}::text))`, [
    t.branchId,
    t.timezone,
  ]);
  const n = await client.query<{ n: number }>(
    `SELECT COALESCE(MAX(ticket_number), 0) + 1 AS n FROM queue_tickets WHERE branch_id = $1 AND queue_date = ${today('$2')}`,
    [t.branchId, t.timezone],
  );
  const number = n.rows[0].n;
  const code = `${t.source === 'APPOINTMENT' ? 'A' : 'W'}${String(number).padStart(3, '0')}`;
  const ins = await client.query<{ queue_ticket_id: string }>(
    `INSERT INTO queue_tickets (appointment_id, patient_id, doctor_id, branch_id, room_id, source, status, queue_date,
       ticket_number, ticket_code, priority_score, checked_in_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'WAITING', ${today('$7')}, $8, $9, $10, now())
     RETURNING queue_ticket_id`,
    [t.appointmentId, t.patientId, t.doctorId, t.branchId, t.roomId, t.source, t.timezone, number, code, t.priorityScore],
  );
  const id = ins.rows[0].queue_ticket_id;
  await client.query(
    `INSERT INTO queue_assignments (queue_ticket_id, doctor_id, room_id, assigned_by_user_id) VALUES ($1, $2, $3, $4)`,
    [id, t.doctorId, t.roomId, t.actorUserId],
  );
  await recordEvent(client, id, t.eventType, null, 'WAITING', t.actorUserId, null);
  return id;
}

export async function recordEvent(
  client: Queryable,
  ticketId: string,
  eventType: string,
  from: string | null,
  to: string,
  actorUserId: string,
  reason: string | null,
): Promise<void> {
  await client.query(
    `INSERT INTO queue_ticket_events (queue_ticket_id, event_type, from_status, to_status, actor_user_id, reason)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [ticketId, eventType, from, to, actorUserId, reason],
  );
}

/** Keeps check_ins.status equal to the APPOINTMENT ticket status (no-op for walk-ins). */
export async function syncCheckIn(client: Queryable, ticketId: string, status: string): Promise<void> {
  await client.query(`UPDATE check_ins SET status = $2, updated_at = now() WHERE queue_ticket_id = $1`, [ticketId, status]);
}

/** Closes the current assignment and opens a new one. */
export async function reassign(
  client: Queryable,
  ticketId: string,
  doctorId: string,
  roomId: string | null,
  actorUserId: string,
  reason: string | null,
): Promise<void> {
  await client.query(`UPDATE queue_assignments SET unassigned_at = now() WHERE queue_ticket_id = $1 AND unassigned_at IS NULL`, [
    ticketId,
  ]);
  await client.query(
    `INSERT INTO queue_assignments (queue_ticket_id, doctor_id, room_id, assigned_by_user_id, reason) VALUES ($1, $2, $3, $4, $5)`,
    [ticketId, doctorId, roomId, actorUserId, reason],
  );
}

export async function writeAppointmentHistory(
  client: Queryable,
  appointmentId: string,
  action: 'CHECKED_IN' | 'COMPLETED' | 'NO_SHOW',
  from: string,
  to: string,
  reason: string | null,
  actorUserId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO appointment_status_history (appointment_id, action_code, from_status, to_status, reason, actor_user_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [appointmentId, action, from, to, reason, actorUserId],
  );
}

/**
 * A doctor is active at a branch today when they have a non-cancelled slot there today (clinic time zone) and
 * their operational status is not OFFLINE/ON_BREAK (no status row yet counts as active).
 */
export async function isDoctorActive(db: Queryable, doctorId: string, branchId: string, timezone: string): Promise<boolean> {
  const r = await db.query<{ active: boolean }>(
    `SELECT EXISTS (
        SELECT 1 FROM slots WHERE doctor_id = $1 AND branch_id = $2 AND slot_status <> 'CANCELLED'
          AND (starts_at AT TIME ZONE $3)::date = ${today('$3')})
      AND NOT EXISTS (
        SELECT 1 FROM doctor_operational_status WHERE doctor_id = $1 AND state IN ('OFFLINE', 'ON_BREAK')) AS active`,
    [doctorId, branchId, timezone],
  );
  return r.rows[0].active;
}

/** The active doctor of the branch (matching the specialty when given) with the fewest waiting tickets today. */
export async function pickDoctor(
  db: Queryable,
  branchId: string,
  specialtyId: string | null,
  timezone: string,
): Promise<string | undefined> {
  const r = await db.query<{ doctor_id: string }>(
    `SELECT d.doctor_id
     FROM (SELECT DISTINCT doctor_id FROM slots
           WHERE branch_id = $1 AND doctor_id IS NOT NULL AND slot_status <> 'CANCELLED'
             AND (starts_at AT TIME ZONE $3)::date = ${today('$3')}
             AND ($2::uuid IS NULL OR specialty_id = $2::uuid)) d
     LEFT JOIN doctor_operational_status s ON s.doctor_id = d.doctor_id
     WHERE s.state IS NULL OR s.state NOT IN ('OFFLINE', 'ON_BREAK')
     ORDER BY (SELECT count(*) FROM queue_tickets q
               WHERE q.doctor_id = d.doctor_id AND q.queue_date = ${today('$3')} AND q.status IN ('WAITING', 'LATE')),
              d.doctor_id
     LIMIT 1`,
    [branchId, specialtyId, timezone],
  );
  return r.rows[0]?.doctor_id;
}

/**
 * The specialty of the doctor's slots today at the branch, when they all share one (null otherwise). A walk-in
 * without a requested specialty takes it, so walk-in.registered carries specialtyId as the contract example does.
 */
export async function doctorSpecialtyToday(
  db: Queryable,
  doctorId: string,
  branchId: string,
  timezone: string,
): Promise<string | null> {
  const r = await db.query<{ specialty_id: string }>(
    `SELECT DISTINCT specialty_id FROM slots
     WHERE doctor_id = $1 AND branch_id = $2 AND specialty_id IS NOT NULL AND slot_status <> 'CANCELLED'
       AND (starts_at AT TIME ZONE $3)::date = ${today('$3')}
     LIMIT 2`,
    [doctorId, branchId, timezone],
  );
  return r.rows.length === 1 ? r.rows[0].specialty_id : null;
}

/** Room recorded in the doctor's operational status, if any. */
export async function doctorRoom(db: Queryable, doctorId: string): Promise<string | null> {
  const r = await db.query<{ room_id: string | null }>(`SELECT room_id FROM doctor_operational_status WHERE doctor_id = $1`, [
    doctorId,
  ]);
  return r.rows[0]?.room_id ?? null;
}

/** Status row after a change, with the state before it (null when the row is new). */
export interface DoctorStatusChange {
  doctor_id: string;
  branch_id: string | null;
  room_id: string | null;
  state: string;
  previous_state: string | null;
  current_queue_ticket_id: string | null;
  updated_at: Date;
}

const STATUS_CHANGE_RETURNING = `RETURNING doctor_id, branch_id, room_id, state, current_queue_ticket_id, updated_at,
  (SELECT state FROM prev) AS previous_state`;

/** The change, or undefined when the state did not actually change (no event for BUSY → BUSY). */
function changed(r: QueryResult<DoctorStatusChange>): DoctorStatusChange | undefined {
  const row = r.rows[0];
  return row && row.previous_state !== row.state ? row : undefined;
}

/** Doctor BUSY with this ticket; creates the status row on first call. Callers hold the doctor-queue lock. */
export async function setDoctorBusy(
  client: Queryable,
  doctorId: string,
  branchId: string,
  roomId: string | null,
  ticketId: string,
  actorUserId: string,
): Promise<DoctorStatusChange | undefined> {
  const r = await client.query<DoctorStatusChange>(
    `WITH prev AS (SELECT state FROM doctor_operational_status WHERE doctor_id = $1)
     INSERT INTO doctor_operational_status (doctor_id, branch_id, room_id, state, current_queue_ticket_id, updated_by_user_id)
     VALUES ($1, $2, $3, 'BUSY', $4, $5)
     ON CONFLICT (doctor_id) DO UPDATE SET state = 'BUSY', branch_id = EXCLUDED.branch_id,
       room_id = COALESCE(EXCLUDED.room_id, doctor_operational_status.room_id),
       current_queue_ticket_id = EXCLUDED.current_queue_ticket_id, updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = now()
     ${STATUS_CHANGE_RETURNING}`,
    [doctorId, branchId, roomId, ticketId, actorUserId],
  );
  return changed(r);
}

/** Doctor AVAILABLE again after the active ticket ends. */
export async function releaseDoctor(
  client: Queryable,
  doctorId: string,
  actorUserId: string,
): Promise<DoctorStatusChange | undefined> {
  const r = await client.query<DoctorStatusChange>(
    `WITH prev AS (SELECT state FROM doctor_operational_status WHERE doctor_id = $1)
     UPDATE doctor_operational_status SET state = 'AVAILABLE', current_queue_ticket_id = NULL, updated_by_user_id = $2,
       updated_at = now()
     WHERE doctor_id = $1
     ${STATUS_CHANGE_RETURNING}`,
    [doctorId, actorUserId],
  );
  return changed(r);
}

/**
 * DoctorOperationalStatusChanged (the contract example has no data). Named `status` as in realtime-contract.md
 * (doctor.status.updated); the REST resource keeps `state`. No free-text note is published.
 */
export async function emitDoctorStatus(
  outbox: OutboxService,
  client: PoolClient,
  change: DoctorStatusChange | undefined,
): Promise<void> {
  if (!change) return;
  await outbox.enqueue(client, {
    aggregateType: 'DOCTOR_OPERATIONAL_STATUS',
    aggregateId: change.doctor_id,
    routingKey: ROUTING.doctorStatusChanged,
    data: {
      doctorId: change.doctor_id,
      branchId: change.branch_id,
      roomId: change.room_id,
      status: change.state,
      previousStatus: change.previous_state,
      currentQueueTicketId: change.current_queue_ticket_id,
      changedAt: change.updated_at.toISOString(),
    },
  });
}

/** An event of the queue ticket aggregate. */
export async function emitTicketEvent(
  outbox: OutboxService,
  client: PoolClient,
  ticketId: string,
  routingKey: string,
  data: Record<string, unknown>,
): Promise<void> {
  await outbox.enqueue(client, { aggregateType: 'QUEUE_TICKET', aggregateId: ticketId, routingKey, data });
}

/** AppointmentExpired; `reasonCode` is NO_SHOW or GRACE_PERIOD_EXCEEDED. */
export async function emitAppointmentExpired(
  outbox: OutboxService,
  client: PoolClient,
  a: { appointment_id: string; patient_id: string; updated_at: Date },
  reasonCode: 'NO_SHOW' | 'GRACE_PERIOD_EXCEEDED',
): Promise<void> {
  await outbox.enqueue(client, {
    aggregateType: 'APPOINTMENT',
    aggregateId: a.appointment_id,
    routingKey: ROUTING.appointmentExpired,
    data: { appointmentId: a.appointment_id, patientId: a.patient_id, expiredAt: a.updated_at.toISOString(), reasonCode },
  });
}
