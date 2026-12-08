import type { PoolClient } from "pg";
import type { Grant, Principal } from "./auth/auth.service.js";
import type { Operation } from "./contract.js";
import { contract } from "./contract.js";
import { ApiError } from "./http.js";
import { toWire } from "./resources.js";
import type { Resource, Row } from "./resources.js";

export interface RequestContext {
  principal?: Principal;
  grants: Grant[];
  operation: Operation;
  correlationId: string;
}

export function project(
  row: Row,
  resource: Resource,
  privateView = false,
): Row {
  const wire = toWire(row);
  const properties = contract.components.schemas[resource.schema].properties!;
  const result = Object.fromEntries(
    Object.entries(wire).filter(([key]) => key in properties),
  );
  if (!privateView) {
    delete result.userId;
    delete result.licenseNumber;
    delete result.createdByUserId;
  }
  if (resource.table === "service_prices" && result.amount !== undefined)
    result.amount = Number(result.amount);
  if (resource.table === "provider_audit_logs")
    result.auditId = Number(result.auditId);
  return result;
}

export function scopeSql(
  resource: Resource,
  context: RequestContext,
  values: unknown[],
): string {
  const { principal, grants } = context;
  const bind = (value: unknown) => {
    values.push(value);
    return "$" + values.length;
  };
  const global = grants.some((g) => g.scope === "GLOBAL");
  if (global) return "TRUE";
  if (!principal) return "FALSE";
  const terms: string[] = [];
  for (const grant of grants) {
    if (resource.doctor && grant.scope === "SELF") {
      terms.push(
        `r.${resource.doctor} IN (SELECT doctor_id FROM doctors WHERE user_id=${bind(principal.sub)})`,
      );
    }
    if (
      resource.doctor &&
      grant.scope === "ASSIGNED" &&
      grant.doctorIds?.length
    ) {
      terms.push(`r.${resource.doctor}=ANY(${bind(grant.doctorIds)}::uuid[])`);
    }
    if (grant.scope === "BRANCH" && grant.branchIds?.length) {
      if (resource.branch)
        terms.push(
          `r.${resource.branch}=ANY(${bind(grant.branchIds)}::uuid[])`,
        );
      else if (resource.doctor)
        terms.push(`EXISTS (SELECT 1 FROM doctor_assignments scope_assignment
        WHERE scope_assignment.doctor_id=r.${resource.doctor}
        AND scope_assignment.branch_id=ANY(${bind(grant.branchIds)}::uuid[])
        AND scope_assignment.valid_from <= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        AND (scope_assignment.valid_to IS NULL OR scope_assignment.valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))`);
    }
  }
  return terms.length ? "(" + terms.join(" OR ") + ")" : "FALSE";
}

export async function assertScope(
  client: PoolClient,
  resource: Resource,
  row: Row,
  context: RequestContext,
) {
  if (
    context.operation["x-data-scope"] === "GLOBAL" &&
    !context.grants.some((g) => g.scope === "GLOBAL")
  ) {
    throw new ApiError(403, "SCOPE_DENIED", "Global scope required");
  }
  // Evaluate scope on proposed values as well as existing resources.
  const values: unknown[] = [];
  const columns = [
    ...new Set([resource.id, resource.doctor, resource.branch]),
  ].filter((key): key is string => key !== undefined);
  const projection = columns.map((key) => {
    values.push(row[key] ?? null);
    return "$" + values.length + "::uuid AS " + key;
  });
  const predicate = scopeSql(resource, context, values);
  const allowed = await client.query(
    `SELECT 1 FROM (SELECT ${projection.join(", ") || "NULL AS unused"}) r WHERE ${predicate}`,
    values,
  );
  if (!allowed.rowCount)
    throw new ApiError(403, "SCOPE_DENIED", "Resource is outside your scope");
}

export async function audit(
  client: PoolClient,
  resource: Resource,
  before: Row | undefined,
  after: Row | undefined,
  context: RequestContext,
  reason?: string,
) {
  const sanitize = (row?: Row) => {
    if (!row) return null;
    const safe = { ...row };
    for (const key of ["license_number", "biography", "reason", "user_id"])
      delete safe[key];
    return safe;
  };
  await client.query(
    `INSERT INTO provider_audit_logs
    (actor_user_id,entity_type,entity_id,action_code,before_data,after_data,reason,correlation_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      context.principal!.sub,
      resource.table,
      after?.[resource.id] ?? before?.[resource.id],
      context.operation.operationId,
      sanitize(before),
      sanitize(after),
      reason ?? null,
      context.correlationId,
    ],
  );
}
