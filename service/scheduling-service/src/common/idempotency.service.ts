import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { PoolClient } from 'pg';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { Principal } from './auth.guard';
import { ProblemException } from './problem-details';

const KEY_MIN = 8; // Contract IdempotencyKey: minLength 8, maxLength 128.
const KEY_MAX = 128;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 hex of the canonical JSON of a request (key order does not matter). */
export function canonicalRequestHash(payload: unknown): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

/** AES-256-GCM; stored as iv | auth tag | ciphertext. */
export function encryptResponse(key: Buffer, body: unknown): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptResponse(key: Buffer, sealed: Buffer): unknown {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV_BYTES));
  decipher.setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  const plain = Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

export interface IdempotentCall {
  principal: Principal;
  operation: string; // operationId from the contract.
  key: string | undefined; // Raw Idempotency-Key header.
  payload: unknown; // Path params + body that define "the same request".
  successStatus: number;
  resourceType: string;
}

export interface IdempotentResult<T> {
  status: number;
  data: T;
}

/**
 * Idempotency-Key handling (demo-scope rule 2, database.md §1.10), inside the business transaction:
 * same principal + operation + key + payload replays the stored response; another payload returns
 * 409 IDEMPOTENCY_KEY_REUSED. A concurrent request with the same key waits on the unique index until
 * the first transaction ends. A failed operation rolls back its record, so the client can retry.
 */
@Injectable()
export class IdempotencyService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run<T>(
    call: IdempotentCall,
    work: (client: PoolClient) => Promise<{ data: T; resourceId: string }>,
  ): Promise<IdempotentResult<T>> {
    const key = call.key?.trim();
    if (!key || key.length < KEY_MIN || key.length > KEY_MAX) {
      throw new ProblemException(
        HttpStatus.BAD_REQUEST,
        'IDEMPOTENCY_KEY_REQUIRED',
        `Header Idempotency-Key là bắt buộc, dài ${KEY_MIN}–${KEY_MAX} ký tự.`,
      );
    }
    const scope = [`user:${call.principal.userId}`, call.operation, key];
    const requestHash = canonicalRequestHash(call.payload);
    const { encryptionKey, keyVersion } = this.config.idempotency;

    return this.db.withTransaction(async (client) => {
      await client.query(
        `DELETE FROM idempotency_records
         WHERE principal_key = $1 AND operation_scope = $2 AND idempotency_key = $3 AND expires_at <= now()`,
        scope,
      );
      const inserted = await client.query<{ idempotency_record_id: string }>(
        `INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT ON CONSTRAINT uq_idempotency_principal_operation_key DO NOTHING
         RETURNING idempotency_record_id`,
        [...scope, requestHash],
      );

      if (inserted.rows.length === 0) {
        const existing = await client.query<{
          request_hash: string;
          response_status: number;
          response_body_encrypted: Buffer;
        }>(
          `SELECT request_hash, response_status, response_body_encrypted FROM idempotency_records
           WHERE principal_key = $1 AND operation_scope = $2 AND idempotency_key = $3`,
          scope,
        );
        const row = existing.rows[0];
        if (row.request_hash !== requestHash) {
          throw new ProblemException(
            HttpStatus.CONFLICT,
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency-Key đã được dùng cho một request khác.',
          );
        }
        return { status: row.response_status, data: decryptResponse(encryptionKey, row.response_body_encrypted) as T };
      }

      const { data, resourceId } = await work(client);
      await client.query(
        `UPDATE idempotency_records SET state = 'COMPLETED', response_status = $2, response_body_encrypted = $3,
           response_key_version = $4, resource_type = $5, resource_id = $6, completed_at = now(), updated_at = now()
         WHERE idempotency_record_id = $1`,
        [
          inserted.rows[0].idempotency_record_id,
          call.successStatus,
          encryptResponse(encryptionKey, data),
          keyVersion,
          call.resourceType,
          resourceId,
        ],
      );
      return { status: call.successStatus, data };
    });
  }
}
