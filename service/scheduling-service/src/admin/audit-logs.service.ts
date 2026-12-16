import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { ProblemException } from '../common/problem-details';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import type { Principal } from '../common/auth.guard';
import { ListAuditLogsQueryDto } from './admin.dto';

export interface AuditEntry {
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  branchId?: string | null;
  detail: Record<string, unknown>; // Never PHI: values, reason codes, before/after of config.
}

interface AuditRow {
  audit_log_id: string;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  branch_id: string | null;
  detail: Record<string, unknown>;
  occurred_at: Date;
}

/** SchedulingAuditLog (contract). Only these fields leave the service. */
function toAuditLog(r: AuditRow) {
  return {
    auditLogId: r.audit_log_id,
    actorUserId: r.actor_user_id,
    action: r.action,
    resourceType: r.resource_type,
    resourceId: r.resource_id,
    branchId: r.branch_id,
    detail: r.detail,
    occurredAt: r.occurred_at.toISOString(),
  };
}

@Injectable()
export class AuditLogsService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Writes an audit row inside the caller's transaction, so it commits or rolls back with the change. */
  async record(client: PoolClient, entry: AuditEntry): Promise<void> {
    await client.query(
      `INSERT INTO scheduling_audit_logs (actor_user_id, action, resource_type, resource_id, branch_id, detail)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        entry.actorUserId,
        entry.action,
        entry.resourceType,
        entry.resourceId,
        entry.branchId ?? null,
        JSON.stringify(entry.detail),
      ],
    );
  }

  async list(principal: Principal, q: ListAuditLogsQueryDto) {
    const { defaultSize, maxSize } = this.config.pagination;
    const size = q.size ?? defaultSize;
    const page = q.page ?? 0;
    const errors: { field: string; reason: string }[] = [];
    if (size > maxSize) errors.push({ field: 'size', reason: `size must not be greater than ${maxSize}` });
    if (q.from && q.to && Date.parse(q.from) > Date.parse(q.to)) {
      errors.push({ field: 'from', reason: 'from must not be after to' });
    }
    if (errors.length > 0) {
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'VALIDATION_ERROR',
        'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
        errors,
      );
    }

    const conditions: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      conditions.push(sql.replace('?', `$${params.length}`));
    };
    // Non-ADMIN principals (e.g. RECEPTIONIST holding scheduling.audit.read at
    // BRANCH scope) only see audit rows for their assigned branches.
    if (!principal.roles.includes('ADMIN')) {
      if (principal.branchIds.length === 0) {
        conditions.push('1 = 0');
      } else {
        const placeholders = principal.branchIds
          .map((_, i) => `$${params.length + i + 1}`)
          .join(', ');
        conditions.push(`branch_id IN (${placeholders})`);
        params.push(...principal.branchIds);
      }
    }
    if (q.actorUserId) add('actor_user_id = ?', q.actorUserId);
    if (q.resourceType) add('resource_type = ?', q.resourceType);
    if (q.resourceId) add('resource_id = ?', q.resourceId);
    if (q.from) add('occurred_at >= ?', q.from);
    if (q.to) add('occurred_at <= ?', q.to);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const direction = q.sort === 'occurredAt,asc' ? 'ASC' : 'DESC'; // Contract default: occurredAt,desc.

    const total = await this.db.query<{ total: string }>(
      `SELECT count(*) AS total FROM scheduling_audit_logs ${where}`,
      params,
    );
    const rows = await this.db.query<AuditRow>(
      `SELECT audit_log_id, actor_user_id, action, resource_type, resource_id, branch_id, detail, occurred_at
       FROM scheduling_audit_logs ${where}
       ORDER BY occurred_at ${direction}, audit_log_id ${direction}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, size, page * size],
    );

    const totalElements = Number(total.rows[0].total);
    return {
      data: rows.rows.map(toAuditLog),
      meta: { page, size, totalElements, totalPages: Math.ceil(totalElements / size) },
    };
  }
}
