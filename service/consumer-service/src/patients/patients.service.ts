import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { PoolClient } from 'pg';
import { Principal } from '../common/auth.guard';
import { ProblemException } from '../common/problem-details';
import { DatabaseService } from '../db/database.service';
import { OutboxService } from '../outbox/outbox.service';
import { ASSIGNMENT_RESOLVER, AssignmentResolver } from './assignment.resolver';
import { isReceptionistBranchScope } from './patient-scope.helper';
import {
  CreatePatientDto,
  ListPatientsQueryDto,
  PatientDto,
  PatientGender,
  PatientProfileStatus,
  UpdatePatientDto,
} from './patients.dto';

interface PatientRow {
  phone?: string;
  address?: string;
  patient_id: string;
  patient_code: string;
  user_id: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  date_of_birth: Date | string | null;
  gender: PatientGender;
  profile_status: PatientProfileStatus;
  note: string | null;
  created_by_user_id: string | null;
  updated_by_user_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SORT_WHITELIST: Record<string, string> = {
  createdAt: 'p.created_at',
  updatedAt: 'p.updated_at',
  patientCode: 'p.patient_code',
  lastName: 'p.last_name',
  firstName: 'p.first_name',
};

@Injectable()
export class PatientsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly outboxService: OutboxService,
    @Inject(ASSIGNMENT_RESOLVER) private readonly assignmentResolver: AssignmentResolver,
  ) {}

  async getMyProfile(principal: Principal): Promise<PatientDto> {
    const res = await this.db.query<PatientRow>(
      `SELECT * FROM patients WHERE user_id = $1 LIMIT 1`,
      [principal.userId],
    );
    if (res.rowCount === 0) {
      throw new ProblemException(
        HttpStatus.NOT_FOUND,
        'PATIENT_PROFILE_NOT_FOUND',
        'Chưa có hồ sơ Patient liên kết với tài khoản hiện tại.',
      );
    }
    return this.toDto(res.rows[0]);
  }

  async createPatient(
    principal: Principal,
    idempotencyKey: string | undefined,
    dto: CreatePatientDto,
    correlationId = 'unknown-correlation',
  ): Promise<PatientDto> {
    if (!idempotencyKey || idempotencyKey.trim().length < 8 || idempotencyKey.trim().length > 128) {
      throw new ProblemException(
        HttpStatus.BAD_REQUEST,
        'MISSING_IDEMPOTENCY_KEY',
        'Header Idempotency-Key là bắt buộc (8–128 ký tự).',
      );
    }

    const phone = dto.phone?.trim();
    const address = dto.address?.trim();
    if ((phone && !principal.permissions.includes('patient.contact.manage.all')) ||
        (address && !principal.permissions.includes('patient.address.manage.all'))) {
      throw new ProblemException(HttpStatus.FORBIDDEN, 'DATA_SCOPE_FORBIDDEN',
        'Không có quyền tạo thông tin liên hệ cho bệnh nhân.');
    }
    this.validateDateOfBirth(dto.dateOfBirth);
    const trimmedKey = idempotencyKey.trim();
    const principalKey = principal.principalKey;
    const operationScope = 'createPatient';
    const requestHash = this.hashPayload(dto);
    const actorUuid = principal.isService ? (dto.userId ?? null) : principal.userId;

    return this.db.withTransaction(async (client) => {
      // Purge expired idempotency entries so 48h TTL is strictly enforced
      await client.query(
        `DELETE FROM idempotency_records
         WHERE principal_key = $1 AND operation_scope = $2 AND idempotency_key = $3 AND expires_at <= now()`,
        [principalKey, operationScope, trimmedKey],
      );

      // Lock or insert idempotency record
      const existingIdem = await client.query<{
        request_hash: string;
        state: string;
        response_body_encrypted: Buffer | null;
        expires_at: Date;
      }>(
        `SELECT request_hash, state, response_body_encrypted, expires_at
         FROM idempotency_records
         WHERE principal_key = $1 AND operation_scope = $2 AND idempotency_key = $3
         FOR UPDATE`,
        [principalKey, operationScope, trimmedKey],
      );

      if (existingIdem.rowCount && existingIdem.rowCount > 0) {
        const rec = existingIdem.rows[0];
        if (rec.request_hash !== requestHash) {
          throw new ProblemException(
            HttpStatus.CONFLICT,
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency-Key đã được dùng cho một nội dung request khác.',
          );
        }
        if (rec.state === 'COMPLETED' && rec.response_body_encrypted) {
          return this.decryptIdempotencyBody(rec.response_body_encrypted);
        }
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'IDEMPOTENCY_IN_PROGRESS',
          'Yêu cầu với Idempotency-Key này đang được xử lý.',
        );
      }

      // Saga idempotency by userId for service-to-service registration retries
      if (principal.isService && dto.userId) {
        const existingByUser = await client.query<PatientRow>(
          `SELECT * FROM patients WHERE user_id = $1 LIMIT 1`,
          [dto.userId],
        );
        if (existingByUser.rowCount && existingByUser.rowCount > 0) {
          const existingDto = this.toDto(existingByUser.rows[0]);
          const { ciphertext, keyVersion } = this.encryptIdempotencyBody(existingDto);
          await client.query(
            `INSERT INTO idempotency_records (
              principal_key, operation_scope, idempotency_key, request_hash, state,
              response_status, response_body_encrypted, response_key_version, resource_type, resource_id, completed_at
            ) VALUES ($1, $2, $3, $4, 'COMPLETED', 201, $5, $6, 'Patient', $7, now())`,
            [
              principalKey,
              operationScope,
              trimmedKey,
              requestHash,
              ciphertext,
              keyVersion,
              existingDto.patientId,
            ],
          );
          return existingDto;
        }
      }

      await client.query(
        `INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash, state)
         VALUES ($1, $2, $3, $4, 'IN_PROGRESS')`,
        [principalKey, operationScope, trimmedKey, requestHash],
      );

      const patientCode = dto.patientCode?.trim() || this.generatePatientCode();
      let inserted: PatientRow;
      try {
        const res = await client.query<PatientRow>(
          `INSERT INTO patients (
            patient_code, user_id, first_name, middle_name, last_name,
            date_of_birth, gender, profile_status, note, created_by_user_id, updated_by_user_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
          RETURNING *`,
          [
            patientCode,
            dto.userId ?? null,
            dto.firstName.trim(),
            dto.middleName?.trim() ?? null,
            dto.lastName.trim(),
            dto.dateOfBirth ?? null,
            dto.gender ?? PatientGender.UNKNOWN,
            dto.profileStatus ?? PatientProfileStatus.ACTIVE,
            dto.note ?? null,
            actorUuid,
          ],
        );
        inserted = res.rows[0];
      } catch (err) {
        this.mapPgUniqueError(err);
        throw err;
      }

      // A walk-in has no scheduling assignment until the ticket is issued.
      // Initialize only this new profile, within its idempotent transaction.
      if (phone) {
        await client.query(
          `INSERT INTO patient_contacts (patient_id, contact_type, contact_value, is_primary)
           VALUES ($1, 'PHONE', $2, TRUE)`, [inserted.patient_id, phone],
        );
      }
      if (address) {
        await client.query(
          `INSERT INTO patient_addresses (patient_id, address_line, is_primary)
           VALUES ($1, $2, TRUE)`, [inserted.patient_id, address],
        );
      }
      const patientDto = this.toDto(inserted);

      await this.insertAudit(client, {
        patientId: patientDto.patientId,
        actorUserId: actorUuid,
        actionCode: 'CREATE',
        beforeData: null,
        afterData: patientDto,
        reason: dto.reason || 'Tạo hồ sơ bệnh nhân mới',
      });

      await this.outboxService.enqueuePatientProfileCreated(
        client,
        patientDto,
        correlationId,
      );

      const { ciphertext, keyVersion } = this.encryptIdempotencyBody(patientDto);
      await client.query(
        `UPDATE idempotency_records
         SET state = 'COMPLETED',
             response_status = 201,
             response_body_encrypted = $1,
             response_key_version = $2,
             resource_type = 'Patient',
             resource_id = $3,
             completed_at = now(),
             updated_at = now()
         WHERE principal_key = $4 AND operation_scope = $5 AND idempotency_key = $6`,
        [
          ciphertext,
          keyVersion,
          patientDto.patientId,
          principalKey,
          operationScope,
          trimmedKey,
        ],
      );

      return patientDto;
    });
  }

  async listPatients(
    principal: Principal,
    query: ListPatientsQueryDto,
    correlationId?: string,
  ): Promise<{
    data: PatientDto[];
    meta: { page: number; size: number; totalElements: number; totalPages: number };
  }> {
    const page = query.page ?? 0;
    const size = query.size ?? query.pageSize ?? 20;

    const perms = new Set(principal.permissions);
    const hasAll = perms.has('patient.read.all');
    const hasAssigned = perms.has('patient.read.assigned');

    const conditions: string[] = [];
    const params: unknown[] = [];

    const isReceptionistBranch = isReceptionistBranchScope(principal);

    if (!hasAll && !hasAssigned) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'INSUFFICIENT_PERMISSION',
        'Thiếu quyền xem danh sách bệnh nhân.',
      );
    }

    // branchId only narrows within the server-side scope granted by the token;
    // it never grants access. Receptionist (BRANCH) may only filter by a branch
    // that belongs to principal.branchIds.
    if (
      query.branchId &&
      isReceptionistBranch &&
      !(principal.branchIds ?? []).includes(query.branchId)
    ) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'DATA_SCOPE_FORBIDDEN',
        'Chi nhánh nằm ngoài phạm vi được phân công.',
      );
    }

    let scopedIds: string[] | undefined;
    if (query.branchId) {
      if (isReceptionistBranch || hasAll) {
        scopedIds = await this.assignmentResolver.getScopedPatientIds(principal, 'BRANCH', {
          branchIds: [query.branchId],
          correlationId,
        });
      } else {
        // ASSIGNED-only caller: intersect ASSIGNED scope with the branch's patients.
        const [assignedIds, branchScopedIds] = await Promise.all([
          this.assignmentResolver.getScopedPatientIds(principal, 'ASSIGNED', { correlationId }),
          this.assignmentResolver.getScopedPatientIds(principal, 'BRANCH', {
            branchIds: [query.branchId],
            correlationId,
          }),
        ]);
        const branchIdSet = new Set(branchScopedIds);
        scopedIds = assignedIds.filter((id) => branchIdSet.has(id));
      }
    } else if (!hasAll || isReceptionistBranch) {
      const scopeMode = isReceptionistBranch ? 'BRANCH' : 'ASSIGNED';
      scopedIds = await this.assignmentResolver.getScopedPatientIds(principal, scopeMode, {
        correlationId,
      });
    }

    if (scopedIds) {
      if (scopedIds.length === 0) {
        return {
          data: [],
          meta: { page, size, totalElements: 0, totalPages: 0 },
        };
      }
      params.push(scopedIds);
      conditions.push(`p.patient_id = ANY($${params.length}::uuid[])`);
    }

    if (query.profileStatus) {
      params.push(query.profileStatus);
      conditions.push(`p.profile_status = $${params.length}`);
    }

    if (query.userId) {
      params.push(query.userId);
      conditions.push(`p.user_id = $${params.length}`);
    }

    if (query.keyword && query.keyword.trim().length > 0) {
      const kw = `%${query.keyword.trim()}%`;
      params.push(kw);
      const idx = params.length;
      conditions.push(
        `(
          p.patient_code ILIKE $${idx}
          OR p.first_name ILIKE $${idx}
          OR p.last_name ILIKE $${idx}
          OR COALESCE(p.middle_name, '') ILIKE $${idx}
          OR (p.last_name || ' ' || COALESCE(p.middle_name || ' ', '') || p.first_name) ILIKE $${idx}
          OR p.patient_id IN (
            SELECT pc.patient_id FROM patient_contacts pc
            WHERE pc.contact_value ILIKE $${idx}
          )
        )`,
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderBy = this.parseSort(query.sort);

    const countRes = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM patients p ${whereClause}`,
      params,
    );
    const totalElements = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / size);

    const listParams = [...params, size, page * size];
    const rowsRes = await this.db.query<PatientRow>(
      `SELECT p.*
       ${perms.has('patient.contact.manage.all') ? `,
         (SELECT contact_value FROM patient_contacts
          WHERE patient_id = p.patient_id AND contact_type = 'PHONE' AND is_primary) AS phone` : ''}
       ${perms.has('patient.address.manage.all') ? `,
         (SELECT address_line FROM patient_addresses
          WHERE patient_id = p.patient_id AND is_primary) AS address` : ''}
       FROM patients p
       ${whereClause}
       ORDER BY ${orderBy}
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      data: rowsRes.rows.map((r) => this.toDto(r)),
      meta: { page, size, totalElements, totalPages },
    };
  }

  /** Patient counts grouped by profile status (contract scope GLOBAL: ADMIN role only). */
  async patientCountStatistics(
    principal: Principal,
    query: { from?: string; to?: string },
  ): Promise<Array<{ profileStatus: string; patientCount: number }>> {
    if (!principal.roles.includes('ADMIN')) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'DATA_SCOPE_FORBIDDEN',
        'Thống kê bệnh nhân yêu cầu phạm vi toàn hệ thống (GLOBAL).',
      );
    }
    const from = query.from?.slice(0, 10);
    const to = query.to?.slice(0, 10);
    if (from && to && from > to) {
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'VALIDATION_ERROR',
        'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
        [{ field: 'to', reason: 'to must be on or after from' }],
      );
    }
    const rows = await this.db.query<{ profile_status: string; patient_count: number }>(
      `SELECT profile_status, COUNT(*)::int AS patient_count
       FROM patients
       WHERE ($1::date IS NULL OR created_at >= $1::date)
         AND ($2::date IS NULL OR created_at < ($2::date + 1))
       GROUP BY profile_status
       ORDER BY profile_status`,
      [from ?? null, to ?? null],
    );
    return rows.rows.map((r) => ({
      profileStatus: r.profile_status,
      patientCount: Number(r.patient_count),
    }));
  }

  async getPatient(
    principal: Principal,
    patientId: string,
    correlationId?: string,
  ): Promise<PatientDto> {
    this.assertUuid(patientId, 'patientId');

    const res = await this.db.query<PatientRow>(
      `SELECT * FROM patients WHERE patient_id = $1`,
      [patientId],
    );
    if (res.rowCount === 0) {
      throw new ProblemException(
        HttpStatus.NOT_FOUND,
        'PATIENT_NOT_FOUND',
        'Không tìm thấy hồ sơ bệnh nhân.',
      );
    }

    const patient = res.rows[0];
    const perms = new Set(principal.permissions);

    const isReceptionistBranch = isReceptionistBranchScope(principal);

    const allowed =
      (perms.has('patient.read.all') &&
        (!isReceptionistBranch ||
          (await this.assignmentResolver.isPatientInScope(
            principal,
            patient.patient_id,
            'BRANCH',
            { correlationId },
          )))) ||
      (perms.has('patient.read.self') && patient.user_id === principal.userId) ||
      (perms.has('patient.read.assigned') &&
        (await this.assignmentResolver.isPatientInScope(
          principal,
          patient.patient_id,
          'ASSIGNED',
          { correlationId },
        )));

    if (!allowed) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'DATA_SCOPE_FORBIDDEN',
        'Không có quyền truy cập hồ sơ bệnh nhân này.',
      );
    }

    return this.toDto(patient);
  }

  async updatePatient(
    principal: Principal,
    patientId: string,
    dto: UpdatePatientDto,
    correlationId = 'unknown-correlation',
  ): Promise<PatientDto> {
    this.assertUuid(patientId, 'patientId');

    const hasPatchField =
      dto.patientCode !== undefined ||
      dto.userId !== undefined ||
      dto.firstName !== undefined ||
      dto.middleName !== undefined ||
      dto.lastName !== undefined ||
      dto.dateOfBirth !== undefined ||
      dto.gender !== undefined ||
      dto.profileStatus !== undefined ||
      dto.note !== undefined;

    if (!hasPatchField) {
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'EMPTY_PATCH_PAYLOAD',
        'Cần ít nhất một trường hợp lệ để cập nhật.',
      );
    }

    this.validateDateOfBirth(dto.dateOfBirth);

    return this.db.withTransaction(async (client) => {
      const existingRes = await client.query<PatientRow>(
        `SELECT * FROM patients WHERE patient_id = $1 FOR UPDATE`,
        [patientId],
      );
      if (existingRes.rowCount === 0) {
        throw new ProblemException(
          HttpStatus.NOT_FOUND,
          'PATIENT_NOT_FOUND',
          'Không tìm thấy hồ sơ bệnh nhân.',
        );
      }

      const current = existingRes.rows[0];
      const perms = new Set(principal.permissions);
      const isReceptionistBranch = isReceptionistBranchScope(principal);
      const hasAll =
        perms.has('patient.update.all') &&
        (!isReceptionistBranch ||
          (await this.assignmentResolver.isPatientInScope(principal, patientId, 'BRANCH', {
            correlationId,
          })));
      const isSelf = perms.has('patient.update.self') && current.user_id === principal.userId;

      if (!hasAll && !isSelf) {
        throw new ProblemException(
          HttpStatus.FORBIDDEN,
          'DATA_SCOPE_FORBIDDEN',
          'Không có quyền cập nhật hồ sơ bệnh nhân này.',
        );
      }

      // SELF scope cannot change administrative linking/status fields
      if (!hasAll && (dto.userId !== undefined || dto.profileStatus !== undefined)) {
        throw new ProblemException(
          HttpStatus.FORBIDDEN,
          'SELF_SCOPE_FIELD_FORBIDDEN',
          'Bệnh nhân không được tự thay đổi userId hoặc profileStatus.',
        );
      }

      // Forbid changing patientCode once issued/used
      if (dto.patientCode !== undefined && dto.patientCode !== current.patient_code) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'PATIENT_CODE_IMMUTABLE',
          'Không được phép thay đổi patientCode đã cấp.',
        );
      }

      const beforeDto = this.toDto(current);
      let updatedRow: PatientRow;
      try {
        const res = await client.query<PatientRow>(
          `UPDATE patients
           SET user_id = $1,
               first_name = $2,
               middle_name = $3,
               last_name = $4,
               date_of_birth = $5,
               gender = $6,
               profile_status = $7,
               note = $8,
               updated_by_user_id = $9,
               updated_at = now()
           WHERE patient_id = $10
           RETURNING *`,
          [
            dto.userId !== undefined ? dto.userId : current.user_id,
            dto.firstName !== undefined ? dto.firstName.trim() : current.first_name,
            dto.middleName !== undefined ? dto.middleName : current.middle_name,
            dto.lastName !== undefined ? dto.lastName.trim() : current.last_name,
            dto.dateOfBirth !== undefined ? dto.dateOfBirth : current.date_of_birth,
            dto.gender !== undefined ? dto.gender : current.gender,
            dto.profileStatus !== undefined ? dto.profileStatus : current.profile_status,
            dto.note !== undefined ? dto.note : current.note,
            principal.userId,
            patientId,
          ],
        );
        updatedRow = res.rows[0];
      } catch (err) {
        this.mapPgUniqueError(err);
        throw err;
      }

      const afterDto = this.toDto(updatedRow);

      await this.insertAudit(client, {
        patientId,
        actorUserId: principal.userId,
        actionCode: 'UPDATE',
        beforeData: beforeDto,
        afterData: afterDto,
        reason: dto.reason || 'Cập nhật hồ sơ bệnh nhân',
      });

      if (!current.user_id && afterDto.userId) {
        await this.outboxService.enqueuePatientProfileCreated(
          client,
          afterDto,
          correlationId,
        );
      }

      return afterDto;
    });
  }

  private async insertAudit(
    client: PoolClient,
    input: {
      patientId: string;
      actorUserId: string | null;
      actionCode: string;
      beforeData: PatientDto | null;
      afterData: PatientDto;
      reason: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO patient_profile_audit (
        patient_id, actor_user_id, action_code, before_data, after_data, reason
      ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)`,
      [
        input.patientId,
        input.actorUserId,
        input.actionCode,
        input.beforeData ? JSON.stringify(input.beforeData) : null,
        JSON.stringify(input.afterData),
        input.reason,
      ],
    );
  }

  private assertUuid(value: string, field: string): void {
    if (!UUID_REGEX.test(value)) {
      throw new ProblemException(
        HttpStatus.BAD_REQUEST,
        'INVALID_UUID',
        `Tham số ${field} phải là UUID hợp lệ.`,
        [{ field, reason: 'Invalid UUID format' }],
      );
    }
  }

  private validateDateOfBirth(dob: string | null | undefined): void {
    if (!dob) return;
    const today = new Date().toISOString().slice(0, 10);
    if (dob.slice(0, 10) > today) {
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_DATE_OF_BIRTH',
        'Ngày sinh không được lớn hơn ngày hiện tại.',
        [{ field: 'dateOfBirth', reason: 'Must not be in the future' }],
      );
    }
  }

  private parseSort(sort?: string): string {
    if (!sort) return 'p.created_at DESC';
    const [field, dirRaw] = sort.split(',');
    const col = SORT_WHITELIST[field?.trim() ?? ''];
    if (!col) {
      throw new ProblemException(
        HttpStatus.BAD_REQUEST,
        'INVALID_SORT_FIELD',
        `Trường sắp xếp không hợp lệ: ${sort}`,
      );
    }
    const dir = dirRaw?.trim().toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    return `${col} ${dir}`;
  }

  private generatePatientCode(): string {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = randomBytes(3).toString('hex').toUpperCase();
    return `BN-${datePart}-${rand}`;
  }

  private getIdempotencyKeyConfig(): { key: Buffer; keyVersion: string } {
    const secret =
      process.env.IDEMPOTENCY_ENCRYPTION_KEY || 'medibook-consumer-dev-idempotency-key-32b';
    const keyVersion = process.env.IDEMPOTENCY_KEY_VERSION || 'v1';
    return {
      key: createHash('sha256').update(secret).digest(),
      keyVersion,
    };
  }

  private encryptIdempotencyBody(dto: PatientDto): {
    ciphertext: Buffer;
    keyVersion: string;
  } {
    const { key, keyVersion } = this.getIdempotencyKeyConfig();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(dto), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      ciphertext: Buffer.concat([iv, tag, enc]),
      keyVersion,
    };
  }

  private decryptIdempotencyBody(payload: Buffer): PatientDto {
    const { key } = this.getIdempotencyKeyConfig();
    const iv = payload.subarray(0, 12);
    const tag = payload.subarray(12, 28);
    const enc = payload.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const raw = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    return JSON.parse(raw) as PatientDto;
  }

  private hashPayload(payload: unknown): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private mapPgUniqueError(err: unknown): void {
    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr?.code === '23505') {
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'PATIENT_CONFLICT',
        'Dữ liệu bệnh nhân bị trùng (patientCode hoặc userId đã tồn tại).',
      );
    }
  }

  private toDto(row: PatientRow): PatientDto {
    const dob =
      row.date_of_birth instanceof Date
        ? // pg decodes SQL DATE as local midnight. UTC conversion can shift the day.
          [row.date_of_birth.getFullYear(), row.date_of_birth.getMonth() + 1, row.date_of_birth.getDate()]
            .map((part) => String(part).padStart(2, '0')).join('-')
        : row.date_of_birth
          ? String(row.date_of_birth).slice(0, 10)
          : null;

    return {
      patientId: row.patient_id,
      patientCode: row.patient_code,
      userId: row.user_id,
      firstName: row.first_name,
      middleName: row.middle_name,
      lastName: row.last_name,
      dateOfBirth: dob,
      ...(row.phone ? { phone: row.phone } : {}),
      ...(row.address ? { address: row.address } : {}),
      gender: row.gender,
      profileStatus: row.profile_status,
      note: row.note,
      createdByUserId: row.created_by_user_id,
      updatedByUserId: row.updated_by_user_id,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }
}
