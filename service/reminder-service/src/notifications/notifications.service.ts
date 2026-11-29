import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Principal } from '../auth/auth.types';
import type { ChannelListQueryDto, CreateChannelDto, CreateTemplateDto, InboxQueryDto, ReplacePreferencesDto, TemplateListQueryDto, UpdateChannelDto, UpdateTemplateDto } from './notification.dto';

const TEMPLATE_PLACEHOLDERS = new Set(['appointmentDate', 'appointmentTime', 'clinicName', 'doctorDisplayName', 'patientDisplayName', 'deepLink']);
type Page<T> = { data: { items: T[]; page: number; pageSize: number; total: number }; requestId: string };
type Envelope<T> = { data: T; requestId: string };
type DbRow = Record<string, any>;

@Injectable()
export class NotificationsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async listNotifications(principal: Principal, query: InboxQueryDto, requestId: string): Promise<Page<unknown>> {
    const page = query.page ?? 0;
    const pageSize = query.pageSize ?? 20;
    const where: string[] = ['recipient_user_id = $1'];
    const args: unknown[] = [principal.userId];
    if (query.unreadOnly ?? false) where.push('read_at IS NULL');
    if (query.notificationType) { args.push(query.notificationType); where.push(`notification_type = $${args.length}`); }
    const clause = where.join(' AND ');
    const count = await this.db.query(`SELECT COUNT(*)::int AS total FROM notifications WHERE ${clause}`, args);
    args.push(pageSize, page * pageSize);
    const rows: DbRow[] = await this.db.query(`
      SELECT notification_id, notification_type, title, body, payload->>'deepLink' AS deep_link, read_at, created_at
      FROM notifications WHERE ${clause} ORDER BY created_at DESC, notification_id DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
    return { data: { items: rows.map(mapNotification), page, pageSize, total: count[0].total }, requestId };
  }

  async getNotification(principal: Principal, id: string, requestId: string): Promise<Envelope<unknown>> {
    const rows: DbRow[] = await this.db.query(`
      SELECT notification_id, notification_type, title, body, payload->>'deepLink' AS deep_link, read_at, created_at
      FROM notifications WHERE notification_id = $1 AND recipient_user_id = $2`, [id, principal.userId]);
    if (!rows[0]) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    return { data: mapNotification(rows[0]), requestId };
  }

  async markRead(principal: Principal, id: string, requestId: string): Promise<Envelope<unknown>> {
    const raw = await this.db.query(`
      UPDATE notifications SET read_at = COALESCE(read_at, now()), status = 'READ', updated_at = now()
      WHERE notification_id = $1 AND recipient_user_id = $2
      RETURNING notification_id, notification_type, title, body, payload->>'deepLink' AS deep_link, read_at, created_at`, [id, principal.userId]);
    const rows: DbRow[] = rowsFromMutation(raw);
    if (!rows[0]) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    return { data: mapNotification(rows[0]), requestId };
  }

  async markAllRead(principal: Principal, requestId: string): Promise<Envelope<{ updatedCount: number }>> {
    const result = await this.db.query(`UPDATE notifications SET read_at = now(), status = 'READ', updated_at = now()
      WHERE recipient_user_id = $1 AND read_at IS NULL RETURNING notification_id`, [principal.userId]);
    const updatedCount = Array.isArray(result[1]) ? result[1].length : typeof result[1] === 'number' ? result[1] : result.length;
    return { data: { updatedCount }, requestId };
  }

  async getPreferences(principal: Principal, requestId: string): Promise<Envelope<unknown[]>> {
    const rows: DbRow[] = await this.db.query(`
      SELECT c.channel_code, p.is_enabled AND o.opt_out_id IS NULL AS is_enabled, p.updated_at
      FROM notification_preferences p
      JOIN notification_channels c ON c.channel_id = p.channel_id
      LEFT JOIN opt_outs o ON o.channel_id = c.channel_id AND o.user_id = $1
      WHERE p.user_id = $1 AND c.is_active = TRUE ORDER BY c.channel_code`, [principal.userId]);
    return { data: rows.map((row) => ({ channelCode: row.channel_code, isEnabled: row.is_enabled, updatedAt: iso(row.updated_at) })), requestId };
  }

  async replacePreferences(principal: Principal, input: ReplacePreferencesDto, requestId: string): Promise<Envelope<unknown[]>> {
    const duplicate = input.preferences.find((item, index, all) => all.findIndex((other) => other.channelCode === item.channelCode) !== index);
    if (duplicate) throw new UnprocessableEntityException({ code: 'DUPLICATE_CHANNEL_PREFERENCE', message: 'Each channel may appear once.' });
    return this.db.transaction(async (manager) => {
      const channels: DbRow[] = await manager.query('SELECT channel_id, channel_code FROM notification_channels WHERE is_active = TRUE ORDER BY channel_code FOR UPDATE');
      const channelByCode = new Map(channels.map((row) => [row.channel_code, row]));
      for (const item of input.preferences) {
        if (!channelByCode.has(item.channelCode)) {
          throw new UnprocessableEntityException({ code: 'CHANNEL_UNAVAILABLE', message: `Channel ${item.channelCode} is unknown or globally disabled.` });
        }
      }
      const requested = new Map(input.preferences.map((item) => [item.channelCode, item.isEnabled]));
      for (const channel of channels) {
        const enabled = requested.get(channel.channel_code) ?? false;
        await manager.query(`INSERT INTO notification_preferences (user_id, channel_id, is_enabled, updated_at)
          VALUES ($1, $2, $3, now()) ON CONFLICT (user_id, channel_id)
          DO UPDATE SET is_enabled = EXCLUDED.is_enabled, updated_at = now()`, [principal.userId, channel.channel_id, enabled]);
        if (enabled) {
          await manager.query('DELETE FROM opt_outs WHERE user_id = $1 AND channel_id = $2', [principal.userId, channel.channel_id]);
        } else {
          await manager.query('INSERT INTO opt_outs (user_id, channel_id) VALUES ($1, $2) ON CONFLICT (user_id, channel_id) DO NOTHING', [principal.userId, channel.channel_id]);
        }
      }
      await manager.query(`INSERT INTO notification_audit_logs (actor_user_id, entity_type, action_code, metadata)
        VALUES ($1, 'PREFERENCE', 'PREFERENCES_REPLACED', $2::jsonb)`, [principal.userId, JSON.stringify({ channelCount: channels.length })]);
      const rows: DbRow[] = await manager.query(`SELECT c.channel_code, p.is_enabled AND o.opt_out_id IS NULL AS is_enabled, p.updated_at
        FROM notification_channels c JOIN notification_preferences p ON p.channel_id = c.channel_id AND p.user_id = $1
        LEFT JOIN opt_outs o ON o.channel_id = c.channel_id AND o.user_id = $1
        WHERE c.is_active = TRUE ORDER BY c.channel_code`, [principal.userId]);
      return { data: rows.map((row) => ({ channelCode: row.channel_code, isEnabled: row.is_enabled, updatedAt: iso(row.updated_at) })), requestId };
    });
  }

  async listChannels(query: ChannelListQueryDto, requestId: string): Promise<Page<unknown>> {
    return this.paged(`SELECT channel_id, channel_code, display_name, provider_name, is_active, configuration, secret_reference, created_at, updated_at FROM notification_channels ORDER BY channel_code`, [], query, requestId, mapChannel);
  }

  async getChannel(id: string, requestId: string): Promise<Envelope<unknown>> {
    const row = await this.one('SELECT channel_id, channel_code, display_name, provider_name, is_active, configuration, secret_reference, created_at, updated_at FROM notification_channels WHERE channel_id = $1', [id], 'CHANNEL_NOT_FOUND');
    return { data: mapChannel(row), requestId };
  }

  async createChannel(principal: Principal, input: CreateChannelDto, key: string, requestId: string): Promise<Envelope<unknown>> {
    validateChannel(input);
    const channelCode = input.channelCode.toUpperCase();
    const payload = { ...input, channelCode };
    return this.idempotent(principal, 'createNotificationChannel', key, payload, async (manager) => {
      const rows: DbRow[] = await manager.query(`INSERT INTO notification_channels
        (channel_code, display_name, provider_name, is_active, configuration, secret_reference)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6)
        RETURNING channel_id, channel_code, display_name, provider_name, is_active, configuration, secret_reference, created_at, updated_at`,
      [channelCode, input.displayName, input.providerName ?? null, input.isActive ?? false, JSON.stringify(input.configuration ?? {}), validateSecretReference(input.secretReference)]);
      await audit(manager, principal.userId, 'CHANNEL', rows[0].channel_id, 'CHANNEL_CREATED', { channelCode });
      return { status: 201, body: { data: mapChannel(rows[0]), requestId } };
    });
  }

  async updateChannel(principal: Principal, id: string, input: UpdateChannelDto, requestId: string): Promise<Envelope<unknown>> {
    const fields: string[] = [];
    const values: unknown[] = [id];
    const set = (column: string, value: unknown, cast = '') => { values.push(value); fields.push(`${column} = $${values.length}${cast}`); };
    if (input.displayName !== undefined) set('display_name', input.displayName);
    if (input.providerName !== undefined) set('provider_name', input.providerName);
    if (input.isActive !== undefined) set('is_active', input.isActive);
    if (input.configuration !== undefined) set('configuration', JSON.stringify(validateConfiguration(input.configuration)), '::jsonb');
    if (input.secretReference !== undefined) set('secret_reference', validateSecretReference(input.secretReference));
    if (!fields.length) throw new UnprocessableEntityException({ code: 'EMPTY_PATCH', message: 'At least one mutable field is required.' });
    const rows: DbRow[] = await this.db.transaction(async (manager) => {
      const result = rowsFromMutation(await manager.query(`UPDATE notification_channels SET ${fields.join(', ')}, updated_at = now() WHERE channel_id = $1
        RETURNING channel_id, channel_code, display_name, provider_name, is_active, configuration, secret_reference, created_at, updated_at`, values));
      if (!result[0]) throw new NotFoundException({ code: 'CHANNEL_NOT_FOUND', message: 'Notification channel not found.' });
      await audit(manager, principal.userId, 'CHANNEL', result[0].channel_id, 'CHANNEL_UPDATED', { fields: fields.map((field) => field.split(' = ')[0]) });
      return result;
    });
    return { data: mapChannel(rows[0]), requestId };
  }

  async listTemplates(query: TemplateListQueryDto, requestId: string): Promise<Page<unknown>> {
    const filters: string[] = [];
    const args: unknown[] = [];
    for (const [field, column] of [['notificationChannelId', 'channel_id'], ['templateCode', 'template_code'], ['locale', 'locale']] as const) {
      const value = query[field];
      if (value !== undefined) { args.push(value); filters.push(`${column} = $${args.length}`); }
    }
    const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
    const sql = `SELECT template_id, channel_id, template_code, locale, version, subject_template, body_template, is_active, created_at, updated_at FROM notification_templates${where} ORDER BY channel_id, template_code, locale, version DESC`;
    return this.paged(sql, args, query, requestId, mapTemplate, where ? `SELECT COUNT(*)::int AS total FROM notification_templates${where}` : undefined);
  }

  async getTemplate(id: string, requestId: string): Promise<Envelope<unknown>> {
    const row = await this.one('SELECT template_id, channel_id, template_code, locale, version, subject_template, body_template, is_active, created_at, updated_at FROM notification_templates WHERE template_id = $1', [id], 'TEMPLATE_NOT_FOUND');
    return { data: mapTemplate(row), requestId };
  }

  async createTemplate(principal: Principal, input: CreateTemplateDto, key: string, requestId: string): Promise<Envelope<unknown>> {
    validateTemplate(input);
    return this.idempotent(principal, 'createNotificationTemplate', key, input, async (manager) => {
      const channel: DbRow[] = await manager.query('SELECT channel_id FROM notification_channels WHERE channel_id = $1 AND is_active = TRUE FOR UPDATE', [input.notificationChannelId]);
      if (!channel[0]) throw new UnprocessableEntityException({ code: 'CHANNEL_UNAVAILABLE', message: 'Notification channel is unknown or globally disabled.' });
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`template:${input.notificationChannelId}:${input.templateCode}:${input.locale}`]);
      const previous: DbRow[] = await manager.query(`SELECT template_id, version FROM notification_templates
        WHERE channel_id = $1 AND template_code = $2 AND locale = $3 ORDER BY version DESC LIMIT 1 FOR UPDATE`, [input.notificationChannelId, input.templateCode, input.locale]);
      const version = Number(previous[0]?.version ?? 0) + 1;
      if (previous[0]) {
        await manager.query('UPDATE notification_templates SET is_active = FALSE, updated_at = now() WHERE template_id = $1 AND is_active = TRUE', [previous[0].template_id]);
        await audit(manager, principal.userId, 'TEMPLATE', previous[0].template_id, 'TEMPLATE_SUPERSEDED', { nextVersion: version });
      }
      const rows: DbRow[] = await manager.query(`INSERT INTO notification_templates
        (channel_id, template_code, locale, version, subject_template, body_template, is_active)
        VALUES ($1, $2, $3, $4, $5, $6, TRUE)
        RETURNING template_id, channel_id, template_code, locale, version, subject_template, body_template, is_active, created_at, updated_at`,
      [input.notificationChannelId, input.templateCode, input.locale, version, input.subjectTemplate ?? null, input.bodyTemplate]);
      await audit(manager, principal.userId, 'TEMPLATE', rows[0].template_id, 'TEMPLATE_VERSION_CREATED', { templateCode: input.templateCode, locale: input.locale, version });
      return { status: 201, body: { data: mapTemplate(rows[0]), requestId } };
    });
  }

  async updateTemplate(principal: Principal, id: string, input: UpdateTemplateDto, requestId: string): Promise<Envelope<unknown>> {
    const rows: DbRow[] = await this.db.transaction(async (manager) => {
      const result = rowsFromMutation(await manager.query(`UPDATE notification_templates SET is_active = $2, updated_at = now() WHERE template_id = $1
        RETURNING template_id, channel_id, template_code, locale, version, subject_template, body_template, is_active, created_at, updated_at`, [id, input.isActive]));
      if (!result[0]) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Notification template not found.' });
      if (input.isActive) {
        const siblings: DbRow[] = await manager.query(`SELECT template_id, version FROM notification_templates
          WHERE channel_id = $1 AND template_code = $2 AND locale = $3 AND template_id <> $4 AND is_active = TRUE FOR UPDATE`,
        [result[0].channel_id, result[0].template_code, result[0].locale, id]);
        if (siblings.length) {
          await manager.query(`UPDATE notification_templates SET is_active = FALSE, updated_at = now()
            WHERE channel_id = $1 AND template_code = $2 AND locale = $3 AND template_id <> $4 AND is_active = TRUE`,
          [result[0].channel_id, result[0].template_code, result[0].locale, id]);
          for (const sibling of siblings) await audit(manager, principal.userId, 'TEMPLATE', sibling.template_id, 'TEMPLATE_DEACTIVATED', { reason: 'another-version-activated' });
        }
      }
      await audit(manager, principal.userId, 'TEMPLATE', id, input.isActive ? 'TEMPLATE_ACTIVATED' : 'TEMPLATE_DEACTIVATED', { version: result[0].version });
      return result;
    });
    return { data: mapTemplate(rows[0]), requestId };
  }

  private async paged<T>(sql: string, filters: unknown[], query: ChannelListQueryDto, requestId: string, mapper: (row: DbRow) => T, customCount?: string): Promise<Page<T>> {
    const page = query.page ?? 0;
    const pageSize = query.pageSize ?? 20;
    const countSql = customCount ?? `SELECT COUNT(*)::int AS total FROM ${sql.split(' FROM ')[1].split(' ORDER BY ')[0]}`;
    const count = await this.db.query(countSql, filters);
    const rows: DbRow[] = await this.db.query(`${sql} LIMIT $${filters.length + 1} OFFSET $${filters.length + 2}`, [...filters, pageSize, page * pageSize]);
    return { data: { items: rows.map(mapper), page, pageSize, total: count[0].total }, requestId };
  }

  private async one(sql: string, args: unknown[], notFound: string): Promise<DbRow> {
    const rows: DbRow[] = await this.db.query(sql, args);
    if (!rows[0]) throw new NotFoundException({ code: notFound, message: 'Resource not found.' });
    return rows[0];
  }

  private async idempotent(principal: Principal, operation: string, key: string, input: unknown,
    execute: (manager: import('typeorm').EntityManager) => Promise<{ status: number; body: unknown }>): Promise<any> {
    if (!key || key.length > 128) throw new UnprocessableEntityException({ code: 'INVALID_IDEMPOTENCY_KEY', message: 'Idempotency-Key must be 1–128 characters.' });
    const payloadHash = createHash('sha256').update(canonical(input)).digest('hex');
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${principal.userId}:${operation}:${key}`]);
      const prior: DbRow[] = await manager.query(`SELECT payload_hash, response_status, response_body, expires_at FROM idempotency_records
        WHERE principal_id = $1 AND operation_id = $2 AND idempotency_key = $3 FOR UPDATE`, [principal.userId, operation, key]);
      if (prior[0] && new Date(prior[0].expires_at ?? 0).getTime() > Date.now()) {
        if (prior[0].payload_hash !== payloadHash) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Idempotency-Key was previously used with a different request.' });
        if (prior[0].response_body) return prior[0].response_body;
      }
      if (prior[0]) await manager.query('DELETE FROM idempotency_records WHERE principal_id = $1 AND operation_id = $2 AND idempotency_key = $3', [principal.userId, operation, key]);
      await manager.query(`INSERT INTO idempotency_records (principal_id, operation_id, idempotency_key, payload_hash)
        VALUES ($1, $2, $3, $4)`, [principal.userId, operation, key, payloadHash]);
      try {
        const result = await execute(manager);
        await manager.query(`UPDATE idempotency_records SET response_status = $4, response_body = $5::jsonb
          WHERE principal_id = $1 AND operation_id = $2 AND idempotency_key = $3`, [principal.userId, operation, key, result.status, JSON.stringify(result.body)]);
        return result.body;
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictException({ code: 'RESOURCE_ALREADY_EXISTS', message: 'The resource conflicts with an existing unique value.' });
        throw error;
      }
    });
  }
}

function mapNotification(row: DbRow): unknown {
  const deepLink = typeof row.deep_link === 'string' && row.deep_link.startsWith('/') && !row.deep_link.startsWith('//') && !/[\r\n\\]/.test(row.deep_link) ? row.deep_link : null;
  return { notificationId: row.notification_id, notificationType: row.notification_type, title: row.title, body: row.body,
    deepLink, readAt: row.read_at ? iso(row.read_at) : null, createdAt: iso(row.created_at) };
}

function mapChannel(row: DbRow): unknown {
  return { notificationChannelId: row.channel_id, channelCode: row.channel_code, displayName: row.display_name,
    providerName: row.provider_name, isActive: row.is_active, configuration: safeConfiguration(row.configuration ?? {}),
    secretConfigured: Boolean(row.secret_reference), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}

function safeConfiguration(configuration: unknown): Record<string, unknown> {
  const sensitive = /secret|password|token|credential|private.?key/i;
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !sensitive.test(key)).map(([key, nested]) => [key, clean(nested)]));
    return value;
  };
  return clean(configuration) as Record<string, unknown>;
}

function mapTemplate(row: DbRow): unknown {
  return { notificationTemplateId: row.template_id, notificationChannelId: row.channel_id, templateCode: row.template_code,
    locale: row.locale, version: row.version, subjectTemplate: row.subject_template, bodyTemplate: row.body_template,
    isActive: row.is_active, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}

function iso(value: Date | string): string { return new Date(value).toISOString(); }

function validateTemplate(input: CreateTemplateDto): void {
  for (const text of [input.subjectTemplate ?? '', input.bodyTemplate]) {
    const matches = [...text.matchAll(/{{\s*([A-Za-z][A-Za-z0-9]*)\s*}}/g)];
    const scrubbed = text.replace(/{{\s*[A-Za-z][A-Za-z0-9]*\s*}}/g, '');
    if (/[{}]/.test(scrubbed) || matches.some((match) => !TEMPLATE_PLACEHOLDERS.has(match[1]))) {
      throw new UnprocessableEntityException({ code: 'TEMPLATE_PLACEHOLDER_NOT_ALLOWED', message: 'Template contains an unsupported or malformed placeholder.' });
    }
  }
}

function validateChannel(input: CreateChannelDto): void { validateConfiguration(input.configuration ?? {}); validateSecretReference(input.secretReference); }
function validateConfiguration(configuration: Record<string, unknown>): Record<string, unknown> {
  const scan = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(scan);
    if (value && typeof value === 'object') return Object.entries(value).some(([key, nested]) => /secret|password|token|credential|private.?key/i.test(key) || scan(nested));
    return false;
  };
  if (scan(configuration)) throw new UnprocessableEntityException({ code: 'SECRET_IN_CONFIGURATION', message: 'Secret values must use secretReference and must not be stored in configuration.' });
  return configuration;
}
function validateSecretReference(reference?: string | null): string | null {
  if (reference == null) return null;
  if (!/^(env|vault|secret|aws-secretsmanager|azure-keyvault):\/\/[A-Za-z0-9._/:-]+$/.test(reference)) {
    throw new UnprocessableEntityException({ code: 'INVALID_SECRET_REFERENCE', message: 'secretReference must be an opaque secret-manager reference.' });
  }
  return reference;
}

async function audit(manager: import('typeorm').EntityManager, actor: string, type: string, id: string, action: string, metadata: object): Promise<void> {
  await manager.query(`INSERT INTO notification_audit_logs (actor_user_id, entity_type, entity_id, action_code, metadata)
    VALUES ($1, $2, $3, $4, $5::jsonb)`, [actor, type, id, action, JSON.stringify(metadata)]);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}
function isUniqueViolation(error: unknown): boolean {
  return error instanceof QueryFailedError && (error as QueryFailedError & { driverError?: { code?: string } }).driverError?.code === '23505';
}

function rowsFromMutation(result: unknown): DbRow[] {
  if (!Array.isArray(result)) return [];
  return Array.isArray(result[0]) ? result[0] as DbRow[] : result as DbRow[];
}
