import { Injectable } from '@nestjs/common';
import { Principal } from '../common/auth.guard';

export const ASSIGNMENT_RESOLVER = Symbol('ASSIGNMENT_RESOLVER');

export type ScopeMode = 'ASSIGNED' | 'BRANCH';

export interface ScopeResolveOptions {
  correlationId?: string;
  branchIds?: string[];
}

/**
 * Port for resolving ASSIGNED (Doctor) and BRANCH (Receptionist) patient scope
 * owned by Scheduling/Provider without duplicating assignment tables in consumer_db.
 */
export interface AssignmentResolver {
  isPatientInScope(
    principal: Principal,
    patientId: string,
    mode?: ScopeMode,
    options?: ScopeResolveOptions,
  ): Promise<boolean>;
  getScopedPatientIds(
    principal: Principal,
    mode?: ScopeMode,
    options?: ScopeResolveOptions,
  ): Promise<string[]>;
  // Backwards-compatible aliases
  isPatientAssigned(principal: Principal, patientId: string): Promise<boolean>;
  getAssignedPatientIds(principal: Principal): Promise<string[]>;
}

interface CacheEntry {
  patientIds: string[];
  expiresAt: number;
}

/**
 * Resolves ASSIGNED/BRANCH patient IDs from Scheduling/Provider internal API
 * with short timeout, short TTL cache, and fail-closed fallback (ADR-001).
 */
@Injectable()
export class HttpAssignmentResolver implements AssignmentResolver {
  private readonly cache = new Map<string, CacheEntry>();

  async isPatientAssigned(principal: Principal, patientId: string): Promise<boolean> {
    return this.isPatientInScope(principal, patientId, 'ASSIGNED');
  }

  async getAssignedPatientIds(principal: Principal): Promise<string[]> {
    return this.getScopedPatientIds(principal, 'ASSIGNED');
  }

  async isPatientInScope(
    principal: Principal,
    patientId: string,
    mode: ScopeMode = 'ASSIGNED',
    options?: ScopeResolveOptions,
  ): Promise<boolean> {
    const ids = await this.getScopedPatientIds(principal, mode, options, patientId);
    return ids.includes(patientId);
  }

  async getScopedPatientIds(
    principal: Principal,
    mode: ScopeMode = 'ASSIGNED',
    options?: ScopeResolveOptions,
    requiredPatientId?: string,
  ): Promise<string[]> {
    const baseUrl = process.env.SCHEDULING_SERVICE_URL?.trim();
    if (!baseUrl) {
      // Standalone mode without upstream Scheduling service: read claims if present.
      // Claims carry no branch -> patient mapping, so a branchIds override cannot
      // subset branchPatientIds here; the override only takes effect via upstream.
      return mode === 'BRANCH'
        ? (principal.branchPatientIds ?? [])
        : (principal.assignedPatientIds ?? []);
    }

    const effectiveBranchIds = options?.branchIds ?? principal.branchIds;

    const params = new URLSearchParams({ scope: mode });
    if (mode === 'ASSIGNED') {
      if (!principal.doctorId) {
        return [];
      }
      params.set('doctorId', principal.doctorId);
    } else {
      if (!effectiveBranchIds?.length) {
        return [];
      }
      for (const branchId of effectiveBranchIds) {
        params.append('branchId', branchId);
      }
    }

    const cacheKey = `${mode}:${principal.principalKey}:${principal.doctorId ?? ''}:${(effectiveBranchIds ?? []).join(',')}`;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    // A new booking can grant scope during the list cache TTL. Ask Scheduling
    // to confirm a miss before rejecting the newly assigned patient.
    if (cached && cached.expiresAt > now &&
        (!requiredPatientId || cached.patientIds.includes(requiredPatientId))) {
      return cached.patientIds;
    }

    const timeoutMs = Number(process.env.ASSIGNMENT_HTTP_TIMEOUT_MS || 1500);
    const ttlMs = Number(process.env.ASSIGNMENT_CACHE_TTL_MS || 30_000);
    const url = `${baseUrl.replace(/\/$/, '')}/api/v1/internal/scope/patients?${params.toString()}`;

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          ...(options?.correlationId ? { 'x-correlation-id': options.correlationId } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        // Fail-closed on upstream HTTP error
        return [];
      }
      const body = (await response.json()) as { patientIds?: unknown };
      const patientIds = Array.isArray(body?.patientIds)
        ? body.patientIds.map(String)
        : [];
      this.cache.set(cacheKey, { patientIds, expiresAt: now + ttlMs });
      return patientIds;
    } catch {
      // Fail-closed on timeout or network failure
      return [];
    }
  }

  clearCache(): void {
    this.cache.clear();
  }
}
