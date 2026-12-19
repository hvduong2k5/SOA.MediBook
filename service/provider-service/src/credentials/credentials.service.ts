import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { Request } from "express";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service.js";
import { AuthService } from "../auth/auth.service.js";
import type { Principal } from "../auth/auth.service.js";
import { operations, validateRequest } from "../contract.js";
import type { Operation } from "../contract.js";
import { ApiError } from "../http.js";
import type { Row } from "../resources.js";
import { CredentialStorageService } from "./credential-storage.service.js";
import { CREDENTIAL_VERIFIED } from "./credential-event.js";

type Sql = { query(sql: string, values?: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }> };
type Context = { principal: Principal; admin: boolean; operation: Operation; correlationId: string };
const metadata = ["credentialType", "credentialNumber", "issuer", "issuedAt", "expiresAt"] as const;
const columns = ["credential_type", "credential_number", "issuer", "issued_at", "expires_at"];
const date = (value: Date | string) => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
  : value.slice(0, 10);
const time = (value: Date | string) => new Date(value).toISOString();
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, canonical(val)]));
  return value;
}

@Injectable()
export class CredentialsService {
  constructor(private readonly db: DatabaseService, private readonly auth: AuthService, private readonly storage: CredentialStorageService) {}

  async execute(operationId: string, request: Request, correlationId: string): Promise<unknown> {
    const operation = operations.get(operationId)!;
    const principal = await this.auth.authenticate(request);
    const grants = this.auth.require(principal, operation["x-any-of-permissions"] ?? operation["x-required-permissions"], Boolean(operation["x-any-of-permissions"]));
    const admin = grants.some((g) => g.permission === "doctor.manage" && g.scope === "GLOBAL");
    const selfPermission = request.method === "GET" ? "doctor.profile.read.self" : "doctor.profile.update.self";
    if (!admin && (operationId === "verifyCredential" || !grants.some((g) => g.permission === selfPermission && g.scope === "SELF")))
      throw new ApiError(403, "SCOPE_DENIED", "Credential access requires GLOBAL administration or owner SELF scope");
    const query = validateRequest(operation, request);
    const context: Context = { principal: principal!, admin, operation, correlationId };
    const body: Row = request.body ?? {};
    if (typeof body.reason === "string" && body.reason.trim().length < 3)
      throw new ApiError(422, "INVALID_CREDENTIAL_REASON", "Provide a reason with at least three non-padding characters");
    const credentialId = request.params.credentialId as string | undefined;
    let target: Row | undefined;
    if (credentialId) target = await this.credential(this.db, credentialId, context);
    else if (operationId === "createCredential") await this.doctor(this.db, body.doctorId, context);
    else if (query.doctorId) await this.doctor(this.db, query.doctorId as string, context);

    const key = request.header("Idempotency-Key");
    const hash = createHash("sha256").update(JSON.stringify(canonical({ params: request.params, body }))).digest("hex");
    if (operation["x-idempotency-required"]) {
      if (!key || !/^[\x21-\x7E]{1,120}$/.test(key)) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A printable Idempotency-Key up to 120 characters is required");
      const replay = await this.replay(this.db, context, key, hash);
      if (replay) return replay;
    }

    // Authorize before storage I/O, then recheck authorization/version under the DB lock.
    // No network request is made while holding Provider's global write lock.
    let prepared: Row | undefined;
    if (operationId === "createCredentialDocumentUpload") {
      this.pending(target!); this.version(target!, body.expectedVersion);
      if (/[\\/\x00-\x1f\x7f]/.test(body.fileName)) throw new ApiError(422, "INVALID_DOCUMENT_NAME", "Use a file name without paths or control characters");
      const documentId = randomUUID();
      const objectKey = `credentials/${credentialId}/${documentId}`;
      prepared = { documentId, objectKey, ...await this.storage.upload(objectKey, body.contentType, body.fileSize, body.sha256) };
    } else if (operationId === "completeCredentialDocument") {
      this.pending(target!); this.version(target!, body.expectedVersion);
      const document = await this.document(this.db, credentialId!, request.params.documentId as string);
      if (document.completed_at) throw new ApiError(409, "DOCUMENT_ALREADY_COMPLETED", "This document upload is already complete");
      if (document.credential_version !== target!.credential_version) throw new ApiError(409, "STALE_RESOURCE_VERSION", "Upload belongs to an older credential revision");
      prepared = { document, storageVersionId: await this.storage.inspect(document.object_key, document.content_type, document.file_size, document.sha256) };
    } else if (operationId === "getCredentialDocumentDownload") {
      const document = await this.document(this.db, credentialId!, request.params.documentId as string);
      if (!document.completed_at) throw new ApiError(404, "RESOURCE_NOT_FOUND", "Completed document not found");
      prepared = { document, ...await this.storage.download(document.object_key, document.storage_version_id) };
    }

    return this.db.transaction(async (client) => {
      const current = credentialId ? await this.credential(client, credentialId, context, true) : undefined;
      if (operationId === "createCredential") await this.doctor(client, body.doctorId, context);
      if (operation["x-idempotency-required"]) {
        const replay = await this.replay(client, context, key!, hash);
        if (replay) return replay;
      }
      let response: Row;
      if (operationId === "listCredentials") {
        response = await this.list(client, context, query);
      } else if (operationId === "listCredentialVerifications") {
        const page = Number(query.page ?? 0), size = Number(query.size ?? 20);
        const rows = await client.query(`SELECT * FROM credential_verifications WHERE credential_id=$1
          ORDER BY credential_version DESC LIMIT $2 OFFSET $3`, [credentialId, size, page * size]);
        const count = await client.query("SELECT count(*)::int AS total FROM credential_verifications WHERE credential_id=$1", [credentialId]);
        await this.audit(client, context, current!, "READ_HISTORY");
        response = { data: rows.rows.map((row) => this.verificationDto(row)), meta: this.page(page, size, count.rows[0].total) };
      } else if (operationId === "getCredential") {
        await this.audit(client, context, current!, "READ");
        response = this.envelope(this.dto(current!), context);
      } else if (operationId === "createCredential") {
        this.validDates(body.issuedAt, body.expiresAt);
        const row = (await client.query(`INSERT INTO credentials
          (doctor_id,credential_type,credential_number,issuer,issued_at,expires_at)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [body.doctorId, body.credentialType.trim(), body.credentialNumber.trim(), body.issuer.trim(), body.issuedAt, body.expiresAt ?? null])).rows[0];
        await this.audit(client, context, row, "CREATE");
        response = this.envelope(this.dto(row), context);
      } else if (operationId === "updateCredential") {
        this.version(current!, body.expectedVersion);
        const input = Object.fromEntries(metadata.filter((key) => key in body).map((key) => [key, body[key]]));
        this.validDates(input.issuedAt ?? date(current!.issued_at), "expiresAt" in input ? input.expiresAt : current!.expires_at && date(current!.expires_at));
        const entries = Object.entries(input);
        if (!entries.length) throw new ApiError(422, "EMPTY_PATCH", "Credential metadata is required");
        const sets = entries.map(([key], index) => `${columns[metadata.indexOf(key as typeof metadata[number])]}=$${index + 1}`);
        const row = (await client.query(`UPDATE credentials SET ${sets.join(",")},
          verification_status='PENDING',verified_by_user_id=NULL,verified_at=NULL,
          -- A document proves the metadata it was uploaded for; a new revision needs a new upload.
          active_document_id=NULL,
          credential_version=credential_version+1,updated_at=clock_timestamp()
          WHERE credential_id=$${entries.length + 1} RETURNING *`, [...entries.map(([key, value]) => typeof value === "string" && !key.endsWith("At") ? value.trim() : value), credentialId])).rows[0];
        await this.audit(client, context, row, "UPDATE", current!, body.reason);
        response = this.envelope(this.dto(row), context);
      } else if (operationId === "verifyCredential") {
        this.pending(current!); this.version(current!, body.expectedVersion);
        if (current!.user_id === context.principal.sub) throw new ApiError(403, "SELF_VERIFICATION_FORBIDDEN", "You cannot verify your own professional credential");
        if (body.decision === "VERIFIED") {
          const today = (await client.query("SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today")).rows[0].today;
          if (date(current!.issued_at) > today) throw new ApiError(422, "CREDENTIAL_NOT_ISSUED", "Credential has not been issued yet");
          if (current!.expires_at && date(current!.expires_at) < today) throw new ApiError(422, "CREDENTIAL_EXPIRED", "Credential has expired");
          if (!current!.active_document_id) throw new ApiError(422, "CREDENTIAL_DOCUMENT_REQUIRED", "A completed document is required for verification");
          const document = await this.document(client, credentialId!, current!.active_document_id);
          if (!document.completed_at || !document.storage_version_id) throw new ApiError(422, "CREDENTIAL_DOCUMENT_REQUIRED", "A completed versioned document is required");
        }
        const verificationId = randomUUID();
        const currentDto = this.dto(current!);
        const snapshot = Object.fromEntries(metadata.map((key) => [key, currentDto[key as keyof typeof currentDto]]));
        await client.query(`INSERT INTO credential_verifications
          (verification_id,credential_id,credential_version,decision,reviewed_by_user_id,reason,document_id,snapshot)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [verificationId, credentialId, current!.credential_version, body.decision,
          context.principal.sub, body.reason.trim(), current!.active_document_id, snapshot]);
        const row = (await client.query(`UPDATE credentials SET verification_status=$2,verified_by_user_id=$3,
          verified_at=now(),credential_version=credential_version+1,updated_at=clock_timestamp()
          WHERE credential_id=$1 RETURNING *`, [credentialId, body.decision, context.principal.sub])).rows[0];
        await this.audit(client, context, row, "VERIFY", current!, body.reason);
        if (body.decision === "VERIFIED") await this.event(client, row, verificationId, context);
        response = this.envelope(this.dto(row), context);
      } else if (operationId === "createCredentialDocumentUpload") {
        this.pending(current!); this.version(current!, body.expectedVersion);
        const count = (await client.query(`SELECT count(*)::int AS total FROM credential_documents
          WHERE credential_id=$1 AND completed_at IS NULL AND upload_expires_at>now()`, [credentialId])).rows[0].total;
        if (count >= 10) throw new ApiError(409, "TOO_MANY_DOCUMENT_UPLOADS", "Wait for pending upload URLs to expire");
        await client.query(`INSERT INTO credential_documents
          (document_id,credential_id,credential_version,object_key,file_name,content_type,file_size,sha256,uploaded_by_user_id,upload_expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [prepared!.documentId, credentialId, current!.credential_version,
          prepared!.objectKey, body.fileName.trim(), body.contentType, body.fileSize, body.sha256, context.principal.sub, prepared!.expiresAt]);
        await this.audit(client, context, current!, "REQUEST_UPLOAD");
        response = this.envelope({ documentId: prepared!.documentId, uploadUrl: prepared!.uploadUrl,
          expiresAt: prepared!.expiresAt, requiredHeaders: prepared!.requiredHeaders }, context);
      } else if (operationId === "completeCredentialDocument") {
        this.pending(current!); this.version(current!, body.expectedVersion);
        const document = await this.document(client, credentialId!, request.params.documentId as string);
        if (document.completed_at || document.credential_version !== current!.credential_version)
          throw new ApiError(409, "STALE_RESOURCE_VERSION", "Credential or document upload has changed");
        await client.query("UPDATE credential_documents SET completed_at=now(),storage_version_id=$2 WHERE document_id=$1", [document.document_id, prepared!.storageVersionId]);
        const row = (await client.query(`UPDATE credentials SET active_document_id=$2,
          credential_version=credential_version+1,updated_at=clock_timestamp() WHERE credential_id=$1 RETURNING *`, [credentialId, document.document_id])).rows[0];
        await this.audit(client, context, row, "COMPLETE_UPLOAD", current!);
        response = this.envelope(this.dto(row), context);
      } else if (operationId === "getCredentialDocumentDownload") {
        const document = await this.document(client, credentialId!, request.params.documentId as string);
        if (!document.completed_at || document.storage_version_id !== prepared!.document.storage_version_id)
          throw new ApiError(409, "STALE_RESOURCE_VERSION", "Document version has changed");
        await this.audit(client, context, current!, "REQUEST_DOWNLOAD");
        response = this.envelope({ downloadUrl: prepared!.downloadUrl, expiresAt: prepared!.expiresAt }, context);
      } else throw new ApiError(404, "OPERATION_NOT_FOUND", "Credential operation not found");

      if (operation["x-idempotency-required"]) {
        const status = operationId.startsWith("create") ? 201 : 200;
        await client.query(`INSERT INTO idempotency_records(principal_key,operation_id,idempotency_key,payload_hash,response_status,response_body)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(principal_key,operation_id,idempotency_key)
          DO UPDATE SET payload_hash=EXCLUDED.payload_hash,response_status=EXCLUDED.response_status,
            response_body=EXCLUDED.response_body,expires_at=EXCLUDED.expires_at
          WHERE idempotency_records.expires_at<=now()`, [context.principal.sub, operationId, key, hash, status, response]);
      }
      return response;
    });
  }

  private assertOwner(doctor: Row, context: Context) {
    if (!context.admin && doctor.user_id !== context.principal.sub) throw new ApiError(403, "SCOPE_DENIED", "Credential belongs to another doctor");
  }
  private async doctor(client: Sql, id: string, context: Context) {
    const row = (await client.query("SELECT doctor_id,user_id FROM doctors WHERE doctor_id=$1", [id])).rows[0];
    if (!row) throw new ApiError(404, "RESOURCE_NOT_FOUND", "Doctor not found");
    this.assertOwner(row, context); return row;
  }
  private async credential(client: Sql, id: string, context: Context, lock = false) {
    const row = (await client.query(`SELECT c.*,d.user_id FROM credentials c JOIN doctors d USING(doctor_id)
      WHERE credential_id=$1${lock ? " FOR UPDATE OF c" : ""}`, [id])).rows[0];
    if (!row) throw new ApiError(404, "RESOURCE_NOT_FOUND", "Credential not found");
    this.assertOwner(row, context); return row;
  }
  private async document(client: Sql, credentialId: string, documentId: string) {
    const row = (await client.query("SELECT * FROM credential_documents WHERE credential_id=$1 AND document_id=$2", [credentialId, documentId])).rows[0];
    if (!row) throw new ApiError(404, "RESOURCE_NOT_FOUND", "Credential document not found");
    return row;
  }
  private async replay(client: Sql, context: Context, key: string, hash: string): Promise<Row | undefined> {
    const row = (await client.query(`SELECT payload_hash,response_body FROM idempotency_records
      WHERE principal_key=$1 AND operation_id=$2 AND idempotency_key=$3 AND expires_at>now()`, [context.principal.sub, context.operation.operationId, key])).rows[0];
    if (!row) return;
    if (row.payload_hash !== hash) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "Idempotency key was used for another request");
    return row.response_body;
  }
  private version(row: Row, expected: number) {
    if (row.credential_version !== expected) throw new ApiError(409, "STALE_RESOURCE_VERSION", "Credential has changed since it was read");
  }
  private pending(row: Row) {
    if (row.verification_status !== "PENDING") throw new ApiError(409, "CREDENTIAL_ALREADY_REVIEWED", "Update metadata to submit a new revision before changing the document or decision");
  }
  private validDates(issuedAt: string, expiresAt: string | null | undefined) {
    if (expiresAt && expiresAt < issuedAt) throw new ApiError(422, "INVALID_CREDENTIAL_DATES", "Expiry must be on or after the issue date");
  }
  private envelope(data: Row, context: Context) { return { data, requestId: context.correlationId }; }
  private dto(row: Row) {
    return { credentialId: row.credential_id, doctorId: row.doctor_id, credentialType: row.credential_type,
      credentialNumber: row.credential_number, issuer: row.issuer, issuedAt: date(row.issued_at),
      expiresAt: row.expires_at ? date(row.expires_at) : null, verificationStatus: row.verification_status,
      verifiedByUserId: row.verified_by_user_id ?? null, verifiedAt: row.verified_at ? time(row.verified_at) : null,
      credentialVersion: row.credential_version, activeDocumentId: row.active_document_id ?? null,
      createdAt: time(row.created_at), updatedAt: time(row.updated_at) };
  }
  private verificationDto(row: Row) {
    return { verificationId: row.verification_id, credentialId: row.credential_id,
      credentialVersion: row.credential_version, decision: row.decision, reviewedByUserId: row.reviewed_by_user_id,
      reviewedAt: time(row.reviewed_at), reason: row.reason, documentId: row.document_id ?? null };
  }
  private page(page: number, size: number, total: number) { return { page, size, totalElements: total, totalPages: Math.ceil(total / size) }; }
  private async list(client: PoolClient, context: Context, query: Row) {
    const values: unknown[] = [];
    const terms: string[] = [];
    const bind = (value: unknown) => { values.push(value); return "$" + values.length; };
    if (!context.admin) terms.push(`d.user_id=${bind(context.principal.sub)}`);
    if (query.doctorId) terms.push(`c.doctor_id=${bind(query.doctorId)}`);
    if (query.verificationStatus) terms.push(`c.verification_status=${bind(query.verificationStatus)}`);
    const where = terms.length ? " WHERE " + terms.join(" AND ") : "";
    const count = (await client.query(`SELECT count(*)::int AS total FROM credentials c JOIN doctors d USING(doctor_id)${where}`, values)).rows[0].total;
    const page = Number(query.page ?? 0), size = Number(query.size ?? 20);
    const rows = await client.query(`SELECT c.* FROM credentials c JOIN doctors d USING(doctor_id)${where}
      ORDER BY c.created_at DESC,c.credential_id LIMIT ${bind(size)} OFFSET ${bind(page * size)}`, values);
    await this.audit(client, context, { credential_id: query.doctorId ?? null }, "LIST");
    return { data: rows.rows.map((row) => this.dto(row)), meta: this.page(page, size, count) };
  }
  private async audit(client: PoolClient, context: Context, row: Row, action: string, before?: Row, reason?: string) {
    const safe = (value?: Row) => value ? { credentialVersion: value.credential_version, verificationStatus: value.verification_status } : null;
    let auditReason = reason?.trim() ?? null;
    for (const value of new Set([row.credential_number, before?.credential_number])) {
      if (value && auditReason) auditReason = auditReason.split(value).join("[REDACTED]");
    }
    await client.query(`INSERT INTO provider_audit_logs(actor_user_id,entity_type,entity_id,action_code,before_data,after_data,reason,correlation_id)
      VALUES($1,'credentials',$2,$3,$4,$5,$6,$7)`, [context.principal.sub, row.credential_id,
      context.operation.operationId + ":" + action, safe(before), safe(row), auditReason, context.correlationId]);
  }
  private async event(client: PoolClient, row: Row, verificationId: string, context: Context) {
    const eventId = randomUUID(), occurredAt = new Date().toISOString();
    const eventType = CREDENTIAL_VERIFIED;
    const payload = { eventId, eventType, eventVersion: 1, occurredAt, producer: "PROVIDER_RESOURCE_SERVICE",
      correlationId: context.correlationId, aggregateId: row.credential_id, aggregateVersion: row.credential_version,
      data: { doctorId: row.doctor_id, credentialId: row.credential_id, credentialVersion: row.credential_version, verificationId } };
    await client.query(`INSERT INTO outbox_events(event_id,aggregate_type,aggregate_id,aggregate_version,event_type,routing_key,payload,occurred_at)
      VALUES($1,'Credential',$2,$3,$4,$4,$5,$6)`, [eventId, row.credential_id, row.credential_version, eventType, payload, occurredAt]);
  }
}
