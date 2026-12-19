import { Injectable, Logger } from "@nestjs/common";
import type { OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Request } from "express";
import { DatabaseService } from "./database/database.service.js";
import { AuthService } from "./auth/auth.service.js";
import {
  contract,
  operations,
  requestProperties,
  validateRequest,
  resolve,
} from "./contract.js";
import type { Operation } from "./contract.js";
import { ApiError } from "./http.js";
import { column, field, resources, toWire } from "./resources.js";
import type { Resource, Row } from "./resources.js";
import { assertScope, audit, project, scopeSql } from "./resource-policy.js";
import type { RequestContext } from "./resource-policy.js";
import { SchedulesService } from "./schedules/schedules.service.js";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonical(child)]),
    );
  return value;
}

export function extractResourceId(
  operation: Operation,
  params: Request["params"],
  resource: Resource,
): string | undefined {
  const pathParams = operation.parameters
    .map((ref) =>
      ref.$ref
        ? contract.components.parameters[ref.$ref.split("/").at(-1)!]
        : ref,
    )
    .filter((p) => p.in === "path");
  const exact = pathParams.find(
    (p) =>
      column(p.name) === resource.id ||
      column(p.name).endsWith(`_${resource.id}`),
  );
  const pick = (name: string | undefined) => {
    const value = name ? params[name] : undefined;
    return typeof value === "string" ? value : undefined;
  };
  return (
    pick(exact?.name) ??
    pick(pathParams.at(-1)?.name) ??
    pick(field(resource.id))
  );
}

@Injectable()
export class ProviderService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(ProviderService.name);
  private identityFailures = 0;
  private identityOpenUntil = 0;
  private idempotencyCleanupTimer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly schedules: SchedulesService,
  ) {}

  onModuleInit(): void {
    const intervalMs = 15 * 60 * 1000;
    this.idempotencyCleanupTimer = setInterval(() => {
      void this.cleanupExpiredIdempotency();
    }, intervalMs);
    this.idempotencyCleanupTimer.unref();
  }

  onApplicationShutdown(): void {
    if (this.idempotencyCleanupTimer) {
      clearInterval(this.idempotencyCleanupTimer);
      this.idempotencyCleanupTimer = undefined;
    }
  }

  async cleanupExpiredIdempotency(): Promise<void> {
    try {
      await this.db.query(
        "DELETE FROM idempotency_records WHERE expires_at <= now()",
      );
    } catch (error) {
      this.logger.warn(
        "Failed to clean up expired idempotency records: " + String(error),
      );
    }
  }

  async execute(
    operationId: string,
    request: Request,
    correlationId: string,
  ): Promise<unknown> {
    const operation = operations.get(operationId)!;
    const action = operation["x-provider-action"] ?? operationId;
    const versionHeader = operation.parameters.map((parameter) => parameter.$ref
      ? contract.components.parameters[parameter.$ref.split("/").at(-1)!] : parameter)
      .find((parameter) => parameter.in === "header" &&
        ["X-Expected-Updated-At", "X-Expected-Schedule-Version"].includes(parameter.name))?.name;
    const principal = await this.auth.authenticate(request);
    const publicRead = operation.security.length === 0;
    const service = operation["x-data-scope"] === "SERVICE_IDENTITY";
    const permissions = service
      ? ["provider.availability.read"]
      : (operation["x-any-of-permissions"] ??
        operation["x-required-permissions"]);
    const grants = publicRead
      ? []
      : this.auth.require(
          principal,
          permissions,
          Boolean(operation["x-any-of-permissions"]),
          service,
        );
    if (versionHeader && !operation["x-provider-action"] && process.env.PROVIDER_ALLOW_LEGACY_WRITES === "false") {
      throw new ApiError(409, "PROVIDER_V2_REQUIRED", "Use the v2 conditional write endpoint with the version you read");
    }
    const query = validateRequest(operation, request);
    const context: RequestContext = {
      principal,
      grants,
      operation: action === operationId ? operation : { ...operation, operationId: action },
      correlationId,
    };
    const group = request.path.split("/")[4];
    const resource =
      group === "resources" ? resources["doctor-schedules"] : resources[group];
    if (request.method === "GET")
      return this.read(resource, query, request, context, publicRead);

    const routeId = extractResourceId(operation, request.params, resource);
    const allowed = requestProperties(operation);
    const body: Row = Object.fromEntries(
      Object.entries(request.body ?? {}).filter(([key]) => key in allowed),
    );
    if (resource.table === "doctors" && typeof body.userId === "string") {
      const key = request.header("Idempotency-Key");
      const existingDoctor = routeId
        ? await this.db.query(
            "SELECT user_id FROM doctors WHERE doctor_id=$1",
            [routeId],
          )
        : undefined;
      const shouldCheckIdentity =
        !routeId ||
        (existingDoctor?.rowCount &&
          existingDoctor.rows[0].user_id !== body.userId);
      if (shouldCheckIdentity) {
        const isReplay =
          operation["x-idempotency-required"] &&
          key &&
          (
            await this.db.query(
              `SELECT 1 FROM idempotency_records
               WHERE principal_key=$1 AND operation_id=$2 AND idempotency_key=$3 AND expires_at > now()`,
              [principal!.sub, operationId, key],
            )
          ).rowCount;
        if (!isReplay) {
          await this.checkIdentity(body.userId, correlationId);
        }
      }
    }

    return this.db.transaction(async (client) => {
      // Replays are authorized before reading any stored response.
      let id = routeId;
      let current: Row | undefined;
      if (action === "updateMyDoctorProfile") {
        const doctor = await client.query(
          "SELECT * FROM doctors WHERE user_id=$1 FOR UPDATE",
          [principal!.sub],
        );
        if (!doctor.rowCount)
          throw new ApiError(
            404,
            "DOCTOR_NOT_LINKED",
            "Doctor profile not linked",
          );
        id = doctor.rows[0].doctor_id;
        request.params.doctorId = id as string;
      }
      if (id) {
        const row = await client.query(
          `SELECT * FROM ${resource.table} WHERE ${resource.id}=$1 FOR UPDATE`,
          [id],
        );
        if (!row.rowCount)
          throw new ApiError(404, "RESOURCE_NOT_FOUND", "Resource not found");
        const locked = row.rows[0];
        current = locked;
        await assertScope(client, resource, locked, context);
      } else {
        await assertScope(client, resource, this.toRow(body), context);
      }
      const key = request.header("Idempotency-Key");
      const hash = createHash("sha256")
        .update(JSON.stringify(canonical(body)))
        .digest("hex");
      if (operation["x-idempotency-required"]) {
        if (!key || !/^[\x21-\x7E]{1,120}$/.test(key)) {
          throw new ApiError(
            400,
            "IDEMPOTENCY_KEY_REQUIRED",
            "Idempotency-Key header is required and must be a printable ASCII string <= 120 chars",
          );
        }
        const replay = await client.query(
          `SELECT * FROM idempotency_records
          WHERE principal_key=$1 AND operation_id=$2 AND idempotency_key=$3 AND expires_at > now()`,
          [principal!.sub, operationId, key],
        );
        if (replay.rowCount) {
          if (replay.rows[0].payload_hash !== hash)
            throw new ApiError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "Payload differs",
            );
          const replayBody = replay.rows[0].response_body;
          return replayBody === null ? undefined : replayBody;
        }
      }
      // Stale-version checks run after replay so a retried request still gets its original result.
      if (current) {
        const expectedUpdatedAt = versionHeader === "X-Expected-Updated-At"
          ? request.header("X-Expected-Updated-At")
          : undefined;
        const expectedVersion = versionHeader === "X-Expected-Schedule-Version"
          ? request.header("X-Expected-Schedule-Version")
          : undefined;
        if (
          (expectedUpdatedAt !== undefined &&
            current.updated_at instanceof Date &&
            Date.parse(expectedUpdatedAt) !== current.updated_at.getTime()) ||
          (expectedVersion !== undefined &&
            current.schedule_version !== undefined &&
            Number(expectedVersion) !== current.schedule_version)
        )
          throw new ApiError(
            409,
            "STALE_RESOURCE_VERSION",
            "The resource has changed since it was read",
          );
      }
      let result: unknown;
      if (
        resource.table === "doctor_schedules" ||
        resource.table === "doctor_leaves"
      ) {
        result = await this.schedules.write(
          client,
          resource,
          id as string | undefined,
          body,
          context,
        );
      } else if (action === "replaceDoctorSpecialties") {
        result = await this.replaceSpecialties(
          client,
          id as string,
          body,
          context,
        );
      } else {
        result = await this.write(
          client,
          resource,
          id as string | undefined,
          body,
          request.method,
          context,
        );
      }
      const status =
        request.method === "DELETE"
          ? 204
          : request.method === "POST"
            ? 201
            : 200;
      const successSchema = Object.entries(operation.responses).find(
        ([status]) => status.startsWith("2"),
      )?.[1].content?.["application/json"]?.schema;
      const response =
        result === undefined
          ? undefined
          : successSchema && resolve(successSchema).type === "array"
            ? result
            : { data: result, requestId: correlationId };
      if (operation["x-idempotency-required"]) {
        await client.query(
          `INSERT INTO idempotency_records
          (principal_key,operation_id,idempotency_key,payload_hash,response_status,response_body)
          VALUES($1,$2,$3,$4,$5,$6)
          ON CONFLICT (principal_key, operation_id, idempotency_key) DO UPDATE
          SET payload_hash=EXCLUDED.payload_hash,
              response_status=EXCLUDED.response_status,
              response_body=EXCLUDED.response_body,
              expires_at=EXCLUDED.expires_at
          WHERE idempotency_records.expires_at <= now()`,
          [principal!.sub, operationId, key, hash, status, response],
        );
      }
      return response;
    });
  }

  private toRow(body: Row): Row {
    return Object.fromEntries(
      Object.entries(body).map(([key, value]) => [column(key), value]),
    );
  }

  private async read(
    resource: Resource,
    query: Row,
    request: Request,
    context: RequestContext,
    publicRead: boolean,
  ) {
    const op = context.operation.operationId;
    const isMe = op === "getMyDoctorProfile";
    const isAvailability = op === "getProviderAvailability";
    const isMedicalService = resource.table === "medical_services";
    const isPrice = resource.table === "service_prices";
    const principal = context.principal;
    let privateView = !publicRead;
    if (publicRead && principal?.tokenUse === "access") {
      const required =
        resource.table === "doctor_schedules"
          ? [
              "doctor.schedule.read",
              "doctor.schedule.manage.self",
              "doctor.schedule.manage.all",
            ]
          : resource.table === "doctors"
            ? ["doctor.manage"]
            : ["catalog.manage"];
      context.grants = principal.grants.filter((g) =>
        required.includes(g.permission),
      );
      privateView = resource.branch || resource.doctor
        ? context.grants.length > 0
        : context.grants.some((grant) => grant.scope === "GLOBAL");
    }
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return "$" + values.length;
    };
    const terms: string[] = [];
    if (!publicRead || privateView) {
      if (
        context.operation["x-data-scope"] === "GLOBAL" &&
        !context.grants.some((g) => g.scope === "GLOBAL")
      ) {
        throw new ApiError(403, "SCOPE_DENIED", "Global scope required");
      }
      terms.push(scopeSql(resource, context, values));
    }
    const id = extractResourceId(context.operation, request.params, resource);
    if (id) terms.push(`r.${resource.id}=${bind(id)}`);
    if (isMe) terms.push("r.user_id=" + bind(principal!.sub));
    const propertyNames =
      contract.components.schemas[resource.schema].properties!;
    for (const [key, value] of Object.entries(query)) {
      if (
        [
          "page",
          "size",
          "sort",
          "keyword",
          "from",
          "to",
          "validOn",
          "effectiveOn",
        ].includes(key)
      )
        continue;
      if (key === "specialtyId" && resource.table === "doctors") {
        terms.push(
          `EXISTS(SELECT 1 FROM doctor_specialties ds WHERE ds.doctor_id=r.doctor_id AND ds.specialty_id=${bind(value)})`,
        );
      } else if (key === "branchId" && resource.table === "doctors") {
        terms.push(`EXISTS(SELECT 1 FROM doctor_assignments da WHERE da.doctor_id=r.doctor_id AND da.branch_id=${bind(value)}
          AND da.valid_from <= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AND (da.valid_to IS NULL OR da.valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))`);
      } else if (key === "branchId" && isMedicalService) {
        const branch = bind(value);
        terms.push(this.activeCatalogBranch(branch), this.serviceOfferedAt("r.medical_service_id", branch));
      } else if (key === "branchId" && isPrice && !privateView) {
        continue;
      } else if (resource.table === "branches" && (key === "province" || key === "district")) {
        terms.push(`lower(r.${key})=lower(${bind(value)})`);
      } else if (Object.hasOwn(propertyNames, key))
        terms.push("r." + column(key) + "=" + bind(value));
    }
    if (query.keyword) {
      const searchable = Object.keys(propertyNames).filter((key) =>
        /Name$|Code$/.test(key),
      );
      if (resource.table === "doctors" && privateView)
        searchable.push("licenseNumber");
      const keyword =
        "%" + String(query.keyword).replace(/[\\%_]/g, "\\$&") + "%";
      const parameter = bind(keyword);
      terms.push(
        "(" +
          searchable
            .map((key) => `r.${column(key)} ILIKE ${parameter}`)
            .join(" OR ") +
          ")",
      );
    }
    if (query.from)
      terms.push(
        "r." +
          (resource.table === "provider_audit_logs"
            ? "occurred_at"
            : "ends_at") +
          ">" +
          bind(query.from),
      );
    if (query.to)
      terms.push(
        "r." +
          (resource.table === "provider_audit_logs"
            ? "occurred_at"
            : "starts_at") +
          "<" +
          bind(query.to),
      );
    if (query.validOn)
      terms.push(
        `r.valid_from <= ${bind(query.validOn)} AND (r.valid_to IS NULL OR r.valid_to >= ${bind(query.validOn)})`,
      );
    if (isPrice && (query.effectiveOn || !privateView)) {
      const date = query.effectiveOn
        ? bind(query.effectiveOn) + "::date"
        : "(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date";
      terms.push(`daterange(r.effective_from,r.effective_to,'[]') @> ${date}`);
      if (!privateView) {
        terms.push(`EXISTS (SELECT 1 FROM medical_services s
          WHERE s.medical_service_id=r.medical_service_id AND s.status='ACTIVE')`);
        if (query.branchId) {
          const branch = bind(query.branchId);
          terms.push(this.activeCatalogBranch(branch), this.serviceOfferedAt("r.medical_service_id", branch));
          terms.push(`(r.branch_id=${branch} OR (r.branch_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM service_prices local_price
            WHERE local_price.medical_service_id=r.medical_service_id AND local_price.branch_id=${branch}
              AND daterange(local_price.effective_from,local_price.effective_to,'[]') @> ${date}
          )))`);
        } else if (id) {
          terms.push(`(r.branch_id IS NULL OR
            (${this.activeCatalogBranch("r.branch_id")} AND ${this.serviceOfferedAt("r.medical_service_id", "r.branch_id")}))`);
        } else {
          terms.push("r.branch_id IS NULL");
        }
      }
    }
    const catalogResource = [
      "hospitals", "branches", "specialties", "rooms", "doctors", "medical_services", "work_shifts",
    ].includes(resource.table);
    const defaultRoster = !id && !isMe && !query.status && !query.workStatus &&
      ["specialties", "doctors"].includes(resource.table);
    if (
      resource.status &&
      ((catalogResource && !privateView) || defaultRoster)
    ) {
      terms.push("r." + resource.status + "='ACTIVE'");
    }
    if (
      resource.table === "doctor_schedules" &&
      (!privateView || isAvailability)
    ) {
      if (query.status && query.status !== "PUBLISHED")
        throw new ApiError(403, "SCOPE_DENIED", "Published schedules only");
      terms.push("r.status='PUBLISHED'");
    }
    if (isAvailability)
      terms.push(`EXISTS(SELECT 1 FROM doctors d JOIN doctor_specialties ds USING(doctor_id)
      JOIN specialties sp USING(specialty_id) JOIN branches b ON b.branch_id=r.branch_id
      JOIN hospitals h ON h.hospital_id=b.hospital_id
      WHERE d.doctor_id=r.doctor_id AND ds.specialty_id=r.specialty_id
      AND d.work_status='ACTIVE' AND sp.status='ACTIVE' AND b.status='ACTIVE' AND h.status='ACTIVE')`);
    if (isAvailability) {
      terms.push(`EXISTS(SELECT 1 FROM doctor_assignments a WHERE a.doctor_id=r.doctor_id
        AND a.specialty_id=r.specialty_id AND a.branch_id=r.branch_id
        AND (r.room_id IS NULL OR a.room_id IS NULL OR a.room_id=r.room_id)
        AND a.valid_from <= (r.starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        AND (a.valid_to IS NULL OR a.valid_to >= ((r.ends_at-INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))`);
      terms.push(`(r.room_id IS NULL OR EXISTS(SELECT 1 FROM rooms room WHERE room.room_id=r.room_id
        AND room.branch_id=r.branch_id AND room.status='ACTIVE'))`);
      terms.push(`(r.shift_id IS NULL OR EXISTS(SELECT 1 FROM work_shifts shift WHERE shift.shift_id=r.shift_id
        AND shift.branch_id=r.branch_id AND shift.status='ACTIVE'))`);
      terms.push(`NOT EXISTS(SELECT 1 FROM doctor_leaves leave WHERE leave.doctor_id=r.doctor_id
        AND leave.status='APPROVED' AND leave.starts_at<r.ends_at AND leave.ends_at>r.starts_at)`);
      terms.push(`NOT EXISTS(SELECT 1 FROM holidays holiday WHERE (holiday.branch_id IS NULL OR holiday.branch_id=r.branch_id)
        AND tstzrange(holiday.holiday_date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh',
          (holiday.holiday_date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh','[)')
          && tstzrange(r.starts_at,r.ends_at,'[)'))`);
    }
    const where = terms.length ? " WHERE " + terms.join(" AND ") : "";
    const select = isMedicalService && privateView
      ? `r.*, ARRAY(SELECT branch_id FROM medical_service_branches m
          WHERE m.medical_service_id=r.medical_service_id ORDER BY branch_id) AS branch_ids`
      : "r.*";
    if (id || isMe) {
      const result = await this.db.query(
        `SELECT ${select} FROM ${resource.table} r${where}`,
        values,
      );
      if (!result.rowCount) {
        if (id && privateView) {
          const exists = await this.db.query(
            `SELECT 1 FROM ${resource.table} WHERE ${resource.id}=$1`,
            [id],
          );
          if (exists.rowCount)
            throw new ApiError(403, "SCOPE_DENIED", "Resource outside scope");
        }
        throw new ApiError(404, "RESOURCE_NOT_FOUND", "Resource not found");
      }
      if (op === "listDoctorSpecialties")
        return this.doctorSpecialties(result.rows[0].doctor_id, privateView);
      return {
        data: project(result.rows[0], resource, privateView),
        requestId: context.correlationId,
      };
    }
    const [sort, direction = "asc"] = String(
      query.sort ?? resource.sort + ",asc",
    ).split(",");
    if (
      !Object.hasOwn(propertyNames, sort) ||
      sort === "branchIds" ||
      !["asc", "desc"].includes(direction) ||
      String(query.sort ?? "").split(",").length > 2 ||
      (!privateView &&
        ["userId", "licenseNumber", "createdByUserId"].includes(sort))
    ) {
      throw new ApiError(
        400,
        "INVALID_SORT",
        "Sort field or direction is not allowed",
      );
    }
    const page = Number(query.page ?? 0);
    const size = Number(query.size ?? 20);
    // SAFETY: resource.table and resource.id are server-side constants from resources.ts;
    // sort and direction are validated against OpenAPI schema propertyNames and ["asc","desc"] above;
    // all user-controlled values are passed as bound parameters via bind().
    // One statement keeps the count and page on the same PostgreSQL snapshot.
    const result = await this.db.query(
      `WITH filtered AS (SELECT ${select} FROM ${resource.table} r${where}),
      page AS (SELECT * FROM filtered ORDER BY ${column(sort)} ${direction}, ${resource.id} ASC
        LIMIT ${bind(isAvailability ? 2147483647 : size)} OFFSET ${bind(isAvailability ? 0 : page * size)})
      SELECT (SELECT count(*) FROM filtered)::int AS total,
        COALESCE((SELECT json_agg(page) FROM page),'[]') AS items`,
      values,
    );
    const rows = result.rows[0].items as Row[];
    if (isAvailability)
      return rows.map((row) => {
        const dto = project(row, resource);
        return Object.fromEntries(
          Object.entries(dto).filter(([key]) =>
            [
              "scheduleId",
              "doctorId",
              "specialtyId",
              "branchId",
              "roomId",
              "startsAt",
              "endsAt",
              "scheduleVersion",
            ].includes(key),
          ),
        );
      });
    return {
      data: rows.map((row) => project(row, resource, privateView)),
      meta: {
        page,
        size,
        totalElements: result.rows[0].total,
        totalPages: Math.ceil(result.rows[0].total / size),
      },
    };
  }

  private activeCatalogBranch(branch: string): string {
    return `EXISTS (SELECT 1 FROM branches b JOIN hospitals h USING (hospital_id)
      WHERE b.branch_id=${branch} AND b.status='ACTIVE' AND h.status='ACTIVE')`;
  }

  private serviceOfferedAt(service: string, branch: string): string {
    return `(NOT EXISTS (SELECT 1 FROM medical_service_branches m WHERE m.medical_service_id=${service})
      OR EXISTS (SELECT 1 FROM medical_service_branches m WHERE m.medical_service_id=${service} AND m.branch_id=${branch}))`;
  }

  private async doctorSpecialties(doctorId: string, privateView: boolean) {
    const result = await this.db.query(
      `SELECT ds.* FROM doctor_specialties ds JOIN specialties s USING (specialty_id)
       WHERE ds.doctor_id=$1 AND ($2 OR s.status='ACTIVE') ORDER BY ds.specialty_id`,
      [doctorId, privateView],
    );
    return {
      data: result.rows.map(toWire),
      meta: {
        page: 0,
        size: result.rowCount,
        totalElements: result.rowCount,
        totalPages: result.rowCount ? 1 : 0,
      },
    };
  }

  private async write(
    client: PoolClient,
    resource: Resource,
    id: string | undefined,
    body: Row,
    method: string,
    context: RequestContext,
  ) {
    const before = id
      ? (
          await client.query(
            `SELECT * FROM ${resource.table} WHERE ${resource.id}=$1`,
            [id],
          )
        ).rows[0]
      : undefined;
    const input = this.toRow(body);
    delete input.reason;
    const rawServiceBranches: string[] | undefined = input.branch_ids;
    const serviceBranches = rawServiceBranches
      ? [...new Set(rawServiceBranches)]
      : undefined;
    delete input.branch_ids;
    if (context.operation.operationId.startsWith("change")) {
      for (const key of Object.keys(input))
        if (key !== "status") delete input[key];
      if (resource.table === "doctors") {
        input.work_status = input.status;
        delete input.status;
      }
    }
    await assertScope(client, resource, { ...before, ...input }, context);
    await this.validateRelations(
      client,
      resource,
      before,
      input,
      method,
    );
    if (resource.table === "medical_services" && before) {
      const branches = await client.query(
        "SELECT branch_id FROM medical_service_branches WHERE medical_service_id=$1 ORDER BY branch_id",
        [id],
      );
      before.branch_ids = branches.rows.map((branch) => branch.branch_id);
    }
    if (serviceBranches?.length) {
      const branches = await client.query("SELECT 1 FROM branches WHERE branch_id=ANY($1::uuid[])", [serviceBranches]);
      if (branches.rowCount !== serviceBranches.length)
        throw new ApiError(422, "INVALID_SERVICE_BRANCH", "Unknown branch in service configuration");
    }
    let row: Row | undefined;
    if (method === "DELETE") {
      const futurePriceOnly = resource.table === "service_prices";
      const deleted = await client.query(
        `DELETE FROM ${resource.table} WHERE ${resource.id}=$1${futurePriceOnly
          ? " AND effective_from > (statement_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date"
          : ""}`,
        [id],
      );
      if (futurePriceOnly && !deleted.rowCount)
        throw new ApiError(
          409,
          "SERVICE_PRICE_ALREADY_EFFECTIVE",
          "Only future service prices can be deleted",
        );
    } else if (id) {
      const entries = Object.entries(input);
      if (!entries.length && serviceBranches === undefined)
        throw new ApiError(422, "EMPTY_PATCH", "At least one field required");
      const sets = entries.map(([key], i) => key + "=$" + (i + 1));
      const timestamps = [
        "hospitals",
        "branches",
        "specialties",
        "doctors",
        "medical_services",
        "rooms",
        "doctor_assignments",
        "work_shifts",
        "holidays",
        // service_prices intentionally has no updated_at column in the schema.
      ];
      if (timestamps.includes(resource.table))
        // Public timestamps use millisecond precision; every write must advance that value.
        sets.push(
          "updated_at=GREATEST(clock_timestamp(), date_trunc('milliseconds', updated_at) + interval '1 millisecond')",
        );
      row = (
        await client.query(
          `UPDATE ${resource.table} SET ${sets.join(",")}
        WHERE ${resource.id}=$${entries.length + 1} RETURNING *`,
          [...entries.map(([, value]) => value), id],
        )
      ).rows[0];
    } else {
      const entries = Object.entries(input);
      row = (
        await client.query(
          `INSERT INTO ${resource.table} (${entries.map(([key]) => key).join(",")})
        VALUES(${entries.map((_, i) => "$" + (i + 1)).join(",")}) RETURNING *`,
          entries.map(([, value]) => value),
        )
      ).rows[0];
    }
    if (row && resource.table === "medical_services") {
      if (serviceBranches !== undefined) {
        await client.query("DELETE FROM medical_service_branches WHERE medical_service_id=$1", [row.medical_service_id]);
        await client.query(
          "INSERT INTO medical_service_branches (medical_service_id, branch_id) SELECT $1, unnest($2::uuid[])",
          [row.medical_service_id, serviceBranches],
        );
      }
      row.branch_ids = serviceBranches ? [...serviceBranches].sort() : before?.branch_ids ?? [];
    }
    await audit(client, resource, before, row, context, body.reason);
    if (resource.table === "doctors") {
      await this.enqueueDoctorAccountLinked(client, before, row, context);
    }
    return row ? project(row, resource, true) : undefined;
  }

  private async enqueueDoctorAccountLinked(
    client: PoolClient,
    before: Row | undefined,
    row: Row | undefined,
    context: RequestContext,
  ) {
    const previousUserId = before?.user_id ?? null;
    const nextUserId = row?.user_id ?? null;
    if (previousUserId === nextUserId) return;
    const doctorId = (row ?? before)!.doctor_id;
    const versionRows = await client.query<{ next_version: number }>(
      `SELECT COALESCE(MAX(aggregate_version), 0) + 1 AS next_version
       FROM outbox_events WHERE aggregate_type = 'Doctor' AND aggregate_id = $1`,
      [doctorId],
    );
    const aggregateVersion = Number(versionRows.rows[0].next_version);
    const occurredAt = new Date().toISOString();
    const payload = {
      eventId: randomUUID(),
      eventType: "provider.doctor.account-linked.v1",
      eventVersion: 1,
      occurredAt,
      producer: "PROVIDER_RESOURCE_SERVICE",
      correlationId: context.correlationId,
      aggregateId: doctorId,
      aggregateVersion,
      data: { doctorId, userId: nextUserId, linkedAt: occurredAt },
    };
    await client.query(
      `INSERT INTO outbox_events(event_id,aggregate_type,aggregate_id,aggregate_version,
      event_type,routing_key,payload,occurred_at)
      VALUES($1,'Doctor',$2,$3,'provider.doctor.account-linked.v1','provider.doctor.account-linked.v1',$4,$5)`,
      [payload.eventId, doctorId, aggregateVersion, payload, occurredAt],
    );
  }

  private async validateRelations(
    client: PoolClient,
    resource: Resource,
    before: Row | undefined,
    input: Row,
    method: string,
  ) {
    const row = { ...before, ...input };
    if (resource.table === "service_prices" && row.branch_id && method !== "DELETE") {
      const allowed = await client.query(
        `SELECT 1 FROM branches WHERE branch_id=$2 AND ${this.serviceOfferedAt("$1", "$2")}`,
        [row.medical_service_id, row.branch_id],
      );
      if (!allowed.rowCount)
        throw new ApiError(422, "INVALID_SERVICE_BRANCH", "Medical service is not offered at this branch");
    }
    if (
      before?.status === "ACTIVE" && input.status === "INACTIVE" &&
      (resource.table === "hospitals" || resource.table === "branches")
    ) {
      const parent = resource.table === "hospitals" ? "b.hospital_id" : "b.branch_id";
      const activeRoom = await client.query(
        `SELECT 1 FROM rooms r JOIN branches b USING (branch_id)
        WHERE r.status='ACTIVE' AND ${parent}=$1 LIMIT 1`,
        [before[resource.id]],
      );
      if (activeRoom.rowCount)
        throw new ApiError(409, "ACTIVE_ROOM_DEPENDENCY", "Deactivate affected rooms first");
    }
    if (resource.table === "doctor_assignments" && method !== "DELETE") {
      const related = await client.query(
        "SELECT 1 FROM doctor_specialties WHERE doctor_id=$1 AND specialty_id=$2",
        [row.doctor_id, row.specialty_id],
      );
      if (!related.rowCount)
        throw new ApiError(
          422,
          "SPECIALTY_NOT_ASSIGNED",
          "Doctor specialty required",
        );
      const active = await client.query(
        `SELECT 1 FROM doctors d CROSS JOIN branches b CROSS JOIN specialties s
         WHERE d.doctor_id=$1 AND b.branch_id=$2 AND s.specialty_id=$3
           AND d.work_status='ACTIVE' AND b.status='ACTIVE' AND s.status='ACTIVE'`,
        [row.doctor_id, row.branch_id, row.specialty_id],
      );
      if (!active.rowCount)
        throw new ApiError(422, "INACTIVE_ASSIGNMENT_RESOURCE", "Assignment resources must be active");
      if (row.valid_to && row.valid_to < row.valid_from)
        throw new ApiError(
          422,
          "INVALID_ASSIGNMENT_DATES",
          "Invalid assignment range",
        );
      if (row.room_id) {
        const room = await client.query(
          "SELECT 1 FROM rooms WHERE room_id=$1 AND branch_id=$2 AND status='ACTIVE'",
          [row.room_id, row.branch_id],
        );
        if (!room.rowCount)
          throw new ApiError(
            422,
            "ROOM_BRANCH_MISMATCH",
            "Room must be active and belong to branch",
          );
      }
    }
    // A mutation of a dependency must preserve already published availability.
    if (
      before &&
      [
        "doctors",
        "branches",
        "hospitals",
        "specialties",
        "rooms",
        "work_shifts",
        "doctor_assignments",
      ].includes(resource.table)
    ) {
      const predicates: Record<string, string> = {
        doctors: "s.doctor_id=$1",
        branches: "s.branch_id=$1",
        hospitals:
          "s.branch_id IN(SELECT branch_id FROM branches WHERE hospital_id=$1)",
        specialties: "s.specialty_id=$1",
        rooms: "s.room_id=$1",
        work_shifts: "s.shift_id=$1",
        doctor_assignments:
          "s.doctor_id=$1 AND s.branch_id=$2 AND s.specialty_id=$3",
      };
      const risky =
        method === "DELETE" ||
        [
          "status",
          "work_status",
          "branch_id",
          "hospital_id",
          "doctor_id",
          "specialty_id",
          "room_id",
          "valid_from",
          "valid_to",
          "starts_at_time",
          "ends_at_time",
        ].some((k) => k in input && input[k] !== before[k]);
      if (risky) {
        const values =
          resource.table === "doctor_assignments"
            ? [before.doctor_id, before.branch_id, before.specialty_id]
            : [before[resource.id]];
        const conflict = await client.query(
          `SELECT 1 FROM doctor_schedules s WHERE s.status='PUBLISHED'
          AND s.ends_at>now() AND ${predicates[resource.table]} LIMIT 1`,
          values,
        );
        if (conflict.rowCount)
          throw new ApiError(
            409,
            "PUBLISHED_SCHEDULE_DEPENDENCY",
            "Update affected published schedules first",
          );
      }
    }
    if (resource.table === "holidays") {
      const conflict = await client.query(
        `SELECT 1 FROM doctor_schedules WHERE status='PUBLISHED' AND ends_at>now()
        AND ($1::uuid IS NULL OR branch_id=$1)
        AND tstzrange(starts_at,ends_at,'[)') && tstzrange(
          $2::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh',
          ($2::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh','[)') LIMIT 1`,
        [row.branch_id ?? null, row.holiday_date],
      );
      if (conflict.rowCount)
        throw new ApiError(
          409,
          "PUBLISHED_SCHEDULE_DEPENDENCY",
          "Cancel affected schedules first",
        );
    }
  }

  private async checkIdentity(userId: string, correlationId: string) {
    const base = process.env.PROVIDER_IDENTITY_URL;
    const token = process.env.PROVIDER_IDENTITY_SERVICE_TOKEN;
    if (!base || !token)
      throw new ApiError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Identity adapter is not configured",
      );
    if (Date.now() < this.identityOpenUntil) {
      throw new ApiError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Identity circuit is open",
      );
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(
          new URL("/api/v1/identity/internal/users/" + userId, base),
          {
            headers: {
              Authorization: "Bearer " + token,
              "X-Correlation-Id": correlationId,
            },
            signal: AbortSignal.timeout(2000),
          },
        );
        if (response.status === 404)
          throw new ApiError(
            422,
            "IDENTITY_USER_NOT_FOUND",
            "Identity user not found",
          );
        if (!response.ok) throw new Error("Identity unavailable");
        const result = (await response.json()) as {
          data: { userId: string; status: string };
        };
        if (result.data.userId !== userId || result.data.status !== "ACTIVE") {
          throw new ApiError(
            422,
            "IDENTITY_USER_INACTIVE",
            "Identity user must be active",
          );
        }
        this.identityFailures = 0;
        return;
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (attempt === 0) continue;
        this.identityFailures++;
        if (this.identityFailures >= 3) {
          this.identityFailures = 0;
          this.identityOpenUntil = Date.now() + 30000;
        }
        throw new ApiError(
          503,
          "IDENTITY_UNAVAILABLE",
          "Identity lookup unavailable",
        );
      }
    }
  }

  private async replaceSpecialties(
    client: PoolClient,
    id: string,
    body: Row,
    context: RequestContext,
  ) {
    const specialtyIds = [...new Set(body.specialtyIds as string[])];
    const before = await client.query(
      "SELECT * FROM doctor_specialties WHERE doctor_id=$1 ORDER BY specialty_id",
      [id],
    );
    const future = await client.query(
      `SELECT 1 FROM doctor_schedules WHERE doctor_id=$1 AND status='PUBLISHED'
      AND ends_at>now() AND NOT(specialty_id=ANY($2::uuid[]))`,
      [id, specialtyIds],
    );
    if (future.rowCount)
      throw new ApiError(
        409,
        "PUBLISHED_SCHEDULE_DEPENDENCY",
        "Specialty is used by a published schedule",
      );
    if (
      body.primarySpecialtyId &&
      !specialtyIds.includes(body.primarySpecialtyId)
    )
      throw new ApiError(
        422,
        "INVALID_PRIMARY_SPECIALTY",
        "Primary specialty must be included",
      );
    const active = await client.query(
      "SELECT 1 FROM specialties WHERE specialty_id=ANY($1::uuid[]) AND status='ACTIVE'",
      [specialtyIds],
    );
    if (active.rowCount !== specialtyIds.length)
      throw new ApiError(422, "INACTIVE_DOCTOR_SPECIALTY", "Specialties must exist and be active");
    await client.query("DELETE FROM doctor_specialties WHERE doctor_id=$1", [
      id,
    ]);
    for (const specialty of specialtyIds)
      await client.query(
        `INSERT INTO doctor_specialties
      (doctor_id,specialty_id,is_primary) VALUES($1,$2,$3)`,
        [id, specialty, specialty === body.primarySpecialtyId],
      );
    const result = await client.query(
      "SELECT * FROM doctor_specialties WHERE doctor_id=$1 ORDER BY specialty_id",
      [id],
    );
    await audit(
      client,
      resources.doctors,
      { doctor_id: id, specialties: before.rows },
      { doctor_id: id, specialties: result.rows },
      context,
    );
    return result.rows.map(toWire);
  }
}
