import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "../http.js";
import { column, resources } from "../resources.js";
import type { Resource, Row } from "../resources.js";
import { assertScope, audit, project } from "../resource-policy.js";
import type { RequestContext } from "../resource-policy.js";

@Injectable()
export class SchedulesService {
  async write(
    client: PoolClient,
    resource: Resource,
    id: string | undefined,
    body: Row,
    context: RequestContext,
  ) {
    if (resource.table === "doctor_leaves")
      return this.leave(client, id, body, context);
    const before = id
      ? (
          await client.query(
            "SELECT * FROM doctor_schedules WHERE schedule_id=$1 FOR UPDATE",
            [id],
          )
        ).rows[0]
      : undefined;
    const input = Object.fromEntries(
      Object.entries(body).map(([key, value]) => [column(key), value]),
    );
    delete input.reason;
    const action = context.operation.operationId;
    if (action === "publishDoctorSchedule") input.status = "PUBLISHED";
    if (action === "cancelDoctorSchedule") input.status = "CANCELLED";
    if (action === "updateDoctorSchedule" && !Object.keys(input).length)
      throw new ApiError(422, "EMPTY_PATCH", "At least one field required");
    const schedule = { status: "DRAFT", ...before, ...input };
    await assertScope(client, resources["doctor-schedules"], schedule, context);
    if (before?.status === "CANCELLED") {
      if (action === "cancelDoctorSchedule")
        return project(before, resource, true);
      throw new ApiError(
        409,
        "SCHEDULE_CANCELLED",
        "Cancelled schedules are immutable",
      );
    }
    if (before?.status === "PUBLISHED") {
      for (const key of ["doctor_id", "specialty_id", "branch_id"]) {
        if (schedule[key] !== before[key])
          throw new ApiError(
            409,
            "PUBLISHED_SCHEDULE_IDENTITY",
            "Cancel and create a replacement schedule",
          );
      }
      if (schedule.status === "DRAFT")
        throw new ApiError(
          409,
          "INVALID_TRANSITION",
          "Published schedule cannot become draft",
        );
    }
    if (
      before?.status === schedule.status &&
      ["publishDoctorSchedule", "cancelDoctorSchedule"].includes(action)
    )
      return project(before, resource, true);
    if (!before && schedule.status === "CANCELLED")
      throw new ApiError(
        422,
        "INVALID_INITIAL_STATUS",
        "Initial status must be draft or published",
      );
    if (schedule.status !== "CANCELLED")
      await this.validateSchedule(client, schedule);
    let row: Row;
    const entries = Object.entries(input);
    const values = entries.map(([, value]) => value);
    if (before) {
      const sets = entries.map(([key], i) => key + "=$" + (i + 1));
      sets.push(
        "updated_at=now()",
        "schedule_version=schedule_version+1",
        "published_at=CASE WHEN $" +
          (values.length + 1) +
          "='PUBLISHED' THEN COALESCE(published_at,now()) ELSE published_at END",
      );
      values.push(schedule.status, id);
      row = (
        await client.query(
          "UPDATE doctor_schedules SET " +
            sets.join(",") +
            " WHERE schedule_id=$" +
            values.length +
            " RETURNING *",
          values,
        )
      ).rows[0];
    } else {
      const columns = entries.map(([key]) => key);
      const params = entries.map((_, i) => "$" + (i + 1));
      columns.push("created_by_user_id", "published_at");
      params.push(
        "$" + (values.length + 1),
        "CASE WHEN $" +
          (values.length + 2) +
          "='PUBLISHED' THEN now() ELSE NULL END",
      );
      values.push(context.principal!.sub, schedule.status);
      row = (
        await client.query(
          "INSERT INTO doctor_schedules (" +
            columns.join(",") +
            ") VALUES(" +
            params.join(",") +
            ") RETURNING *",
          values,
        )
      ).rows[0];
    }
    await audit(client, resource, before, row, context, body.reason);
    if (row.status === "PUBLISHED" || before?.status === "PUBLISHED") {
      const change =
        row.status === "CANCELLED"
          ? "CANCELLED"
          : before?.status === "PUBLISHED"
            ? "UPDATED"
            : "PUBLISHED";
      await this.event(client, row, change, context);
    }
    return project(row, resource, true);
  }

  private async validateSchedule(client: PoolClient, schedule: Row) {
    if (
      new Date(schedule.starts_at).getTime() >=
      new Date(schedule.ends_at).getTime()
    )
      throw new ApiError(
        422,
        "INVALID_SCHEDULE_TIMES",
        "Start must precede end",
      );
    const doctor = await client.query(
      "SELECT 1 FROM doctors WHERE doctor_id=$1 FOR UPDATE",
      [schedule.doctor_id],
    );
    if (!doctor.rowCount)
      throw new ApiError(422, "INVALID_DOCTOR", "Doctor not found");
    const assignment = await client.query(
      `SELECT 1 FROM doctor_assignments a
      JOIN doctor_specialties ds ON ds.doctor_id=a.doctor_id AND ds.specialty_id=a.specialty_id
      WHERE a.doctor_id=$1 AND a.specialty_id=$2 AND a.branch_id=$3
      AND ($4::uuid IS NULL OR a.room_id IS NULL OR a.room_id=$4)
      AND a.valid_from <= ($5::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
      AND (a.valid_to IS NULL OR a.valid_to >= (($6::timestamptz-INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)`,
      [
        schedule.doctor_id,
        schedule.specialty_id,
        schedule.branch_id,
        schedule.room_id ?? null,
        schedule.starts_at,
        schedule.ends_at,
      ],
    );
    if (!assignment.rowCount)
      throw new ApiError(
        422,
        "ASSIGNMENT_REQUIRED",
        "Effective doctor assignment required",
      );
    if (schedule.room_id) {
      const room = await client.query(
        "SELECT 1 FROM rooms WHERE room_id=$1 AND branch_id=$2 AND status='ACTIVE'",
        [schedule.room_id, schedule.branch_id],
      );
      if (!room.rowCount)
        throw new ApiError(
          422,
          "ROOM_BRANCH_MISMATCH",
          "Active room in branch required",
        );
    }
    if (schedule.shift_id) {
      const shift = await client.query(
        `SELECT 1 FROM work_shifts WHERE shift_id=$1 AND branch_id=$2 AND status='ACTIVE'
        AND starts_at_time <= ($3::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::time
        AND ends_at_time >= ($4::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::time
        AND ($3::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date =
            ($4::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`,
        [
          schedule.shift_id,
          schedule.branch_id,
          schedule.starts_at,
          schedule.ends_at,
        ],
      );
      if (!shift.rowCount)
        throw new ApiError(
          422,
          "SHIFT_MISMATCH",
          "Schedule must fit its branch shift",
        );
    }
    if (schedule.status !== "PUBLISHED") return;
    const active = await client.query(
      `SELECT 1 FROM doctors d
      JOIN specialties sp ON sp.specialty_id=$2 JOIN branches b ON b.branch_id=$3
      JOIN hospitals h ON h.hospital_id=b.hospital_id
      WHERE d.doctor_id=$1 AND d.work_status='ACTIVE' AND sp.status='ACTIVE' AND b.status='ACTIVE' AND h.status='ACTIVE'`,
      [schedule.doctor_id, schedule.specialty_id, schedule.branch_id],
    );
    if (!active.rowCount)
      throw new ApiError(
        422,
        "INACTIVE_RESOURCE",
        "Published schedule requires active resources",
      );
    const blocked = await client.query(
      `SELECT 1 FROM doctor_leaves WHERE doctor_id=$1 AND status='APPROVED'
      AND starts_at<$3 AND ends_at>$2 UNION ALL
      SELECT 1 FROM holidays WHERE (branch_id IS NULL OR branch_id=$4)
      AND tstzrange(holiday_date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh',
        (holiday_date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh','[)')
        && tstzrange($2::timestamptz,$3::timestamptz,'[)') LIMIT 1`,
      [
        schedule.doctor_id,
        schedule.starts_at,
        schedule.ends_at,
        schedule.branch_id,
      ],
    );
    if (blocked.rowCount)
      throw new ApiError(
        409,
        "SCHEDULE_UNAVAILABLE",
        "Schedule overlaps approved leave or holiday",
      );
  }

  private async leave(
    client: PoolClient,
    id: string | undefined,
    body: Row,
    context: RequestContext,
  ) {
    const resource = resources["doctor-leaves"];
    const before = id
      ? (
          await client.query(
            "SELECT * FROM doctor_leaves WHERE leave_id=$1 FOR UPDATE",
            [id],
          )
        ).rows[0]
      : undefined;
    if (before && before.status !== "PENDING") {
      if (
        context.operation.operationId === "decideDoctorLeave" &&
        before.status === body.decision
      )
        return { ...project(before, resource, true), affectedScheduleIds: await this.affectedSchedules(client, id!) };
      throw new ApiError(
        409,
        "LEAVE_ALREADY_DECIDED",
        "Leave decision is final",
      );
    }
    if (!id) {
      await client.query(
        "SELECT 1 FROM doctors WHERE doctor_id=$1 FOR UPDATE",
        [body.doctorId],
      );
      const row = (
        await client.query(
          `INSERT INTO doctor_leaves(doctor_id,starts_at,ends_at,reason,requested_by_user_id)
        VALUES($1,$2,$3,$4,$5) RETURNING *`,
          [
            body.doctorId,
            body.startsAt,
            body.endsAt,
            body.reason ?? null,
            context.principal!.sub,
          ],
        )
      ).rows[0];
      await audit(client, resource, undefined, row, context);
      return project(row, resource, true);
    }
    await client.query("SELECT 1 FROM doctors WHERE doctor_id=$1 FOR UPDATE", [
      before!.doctor_id,
    ]);
    const decision =
      context.operation.operationId === "decideDoctorLeave"
        ? body.decision
        : undefined;
    if (!decision && body.status && body.status !== "PENDING")
      throw new ApiError(
        422,
        "DECISION_ROUTE_REQUIRED",
        "Use decision operation",
      );
    const input: Row = decision
      ? {
          status: decision,
          reviewed_by_user_id: context.principal!.sub,
          reviewed_at: new Date(),
        }
      : Object.fromEntries(
          Object.entries(body).map(([key, value]) => [column(key), value]),
        );
    if (input.doctor_id && input.doctor_id !== before!.doctor_id)
      throw new ApiError(
        422,
        "LEAVE_DOCTOR_IMMUTABLE",
        "Doctor cannot be changed",
      );
    const entries = Object.entries(input);
    const row = (
      await client.query(
        "UPDATE doctor_leaves SET " +
          entries.map(([key], i) => key + "=$" + (i + 1)).join(",") +
          ",updated_at=now() WHERE leave_id=$" +
          (entries.length + 1) +
          " RETURNING *",
        [...entries.map(([, value]) => value), id],
      )
    ).rows[0];
    if (decision === "APPROVED") {
      const overlaps = await client.query(
        `SELECT * FROM doctor_schedules WHERE doctor_id=$1 AND status='PUBLISHED'
        AND starts_at<$3 AND ends_at>$2 ORDER BY starts_at FOR UPDATE`,
        [row.doctor_id, row.starts_at, row.ends_at],
      );
      for (const original of overlaps.rows) {
        const cancelled = (
          await client.query(
            `UPDATE doctor_schedules SET status='CANCELLED',
          schedule_version=schedule_version+1,updated_at=now() WHERE schedule_id=$1 RETURNING *`,
            [original.schedule_id],
          )
        ).rows[0];
        await this.event(client, cancelled, "LEAVE_APPROVED", context, id);
        await audit(
          client,
          resources["doctor-schedules"],
          original,
          cancelled,
          context,
        );
        const intervals = [
          [
            new Date(original.starts_at),
            new Date(
              Math.min(+new Date(row.starts_at), +new Date(original.ends_at)),
            ),
          ],
          [
            new Date(
              Math.max(+new Date(row.ends_at), +new Date(original.starts_at)),
            ),
            new Date(original.ends_at),
          ],
        ];
        for (const [start, end] of intervals) {
          if (start >= end) continue;
          const replacement = (
            await client.query(
              `INSERT INTO doctor_schedules
            (doctor_id,specialty_id,branch_id,room_id,shift_id,starts_at,ends_at,status,published_at,
             created_by_user_id,replaces_schedule_id)
            VALUES($1,$2,$3,$4,$5,$6,$7,'PUBLISHED',now(),$8,$9) RETURNING *`,
              [
                original.doctor_id,
                original.specialty_id,
                original.branch_id,
                original.room_id,
                original.shift_id,
                start,
                end,
                context.principal!.sub,
                original.schedule_id,
              ],
            )
          ).rows[0];
          await this.event(client, replacement, "PUBLISHED", context, id);
          await audit(
            client,
            resources["doctor-schedules"],
            undefined,
            replacement,
            context,
          );
        }
      }
    }
    await audit(client, resource, before, row, context, body.reason);
    const result = project(row, resource, true);
    return decision
      ? { ...result, affectedScheduleIds: await this.affectedSchedules(client, row.leave_id) }
      : result;
  }

  private async affectedSchedules(client: PoolClient, leaveId: string): Promise<string[]> {
    const result = await client.query<{ aggregate_id: string }>(
      `SELECT aggregate_id FROM outbox_events
       WHERE event_type='provider.doctor.schedule.changed.v1'
         AND payload->'data'->>'changeType'='LEAVE_APPROVED' AND payload->'data'->>'leaveId'=$1
       ORDER BY aggregate_id`,
      [leaveId],
    );
    return result.rows.map((row) => row.aggregate_id);
  }

  private async event(
    client: PoolClient,
    row: Row,
    changeType: string,
    context: RequestContext,
    leaveId?: string,
  ) {
    const eventId = randomUUID();
    const type = "provider.doctor.schedule.changed.v1";
    const data: Row = {
      doctorId: row.doctor_id,
      scheduleId: row.schedule_id,
      branchId: row.branch_id,
      startsAt: new Date(row.starts_at).toISOString(),
      endsAt: new Date(row.ends_at).toISOString(),
      changeType,
      scheduleVersion: row.schedule_version,
      specialtyId: row.specialty_id,
    };
    for (const [field, key] of [
      ["roomId", "room_id"],
      ["shiftId", "shift_id"],
      ["replacesScheduleId", "replaces_schedule_id"],
    ]) {
      if (row[key]) data[field] = row[key];
    }
    if (leaveId) data.leaveId = leaveId;
    const occurredAt = new Date().toISOString();
    const payload = {
      eventId,
      eventType: type,
      eventVersion: 1,
      occurredAt,
      producer: "PROVIDER_RESOURCE_SERVICE",
      correlationId: context.correlationId,
      aggregateId: row.schedule_id,
      aggregateVersion: row.schedule_version,
      data,
    };
    await client.query(
      `INSERT INTO outbox_events(event_id,aggregate_type,aggregate_id,aggregate_version,
      event_type,routing_key,payload,occurred_at) VALUES($1,'DoctorSchedule',$2,$3,$4,$4,$5,$6)`,
      [
        eventId,
        row.schedule_id,
        row.schedule_version,
        type,
        payload,
        occurredAt,
      ],
    );
  }
}
