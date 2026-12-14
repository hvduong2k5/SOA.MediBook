import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope } from '@/types/common';
import type {
  ChangePasswordRequest,
  CurrentUser,
  LoginRequest,
  RegisterRequest,
  TokenPair,
} from '@/api/types';

/**
 * Contract request shapes (api-contract.yaml / Identity DTOs).
 * The UI collects `email`/`fullName`; Identity rejects unknown properties with
 * 400, so the endpoints layer maps UI payloads onto the contract fields.
 */
export interface ContractLoginRequest {
  usernameOrContact: string;
  password: string;
}

export interface ContractRegisterRequest {
  username: string;
  password: string;
  email?: string;
  phone?: string;
  firstName: string;
  lastName: string;
}

export function toContractLoginRequest(payload: LoginRequest): ContractLoginRequest {
  return { usernameOrContact: payload.email, password: payload.password };
}

/** Identity username rule: /^[a-zA-Z0-9._-]+$/, 3..80 chars. Derived from the email local-part. */
export function deriveUsername(email: string): string {
  const local = (email.split('@')[0] ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
  const base = local || 'user';
  return (base.length >= 3 ? base : `${base}.user`).slice(0, 80);
}

/** "Nguyen Van An" -> { firstName: "Nguyen Van", lastName: "An" }; single token fills both fields. */
export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) {
    const only = parts[0] ?? '';
    return { firstName: only, lastName: only };
  }
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] ?? '' };
}

export function toContractRegisterRequest(payload: RegisterRequest): ContractRegisterRequest {
  const { firstName, lastName } = splitFullName(payload.fullName);
  return {
    username: deriveUsername(payload.email),
    password: payload.password,
    email: payload.email,
    phone: payload.phone,
    firstName,
    lastName,
  };
}

interface RawCurrentUser {
  id?: string;
  userId?: string;
  username?: string;
  email: string;
  fullName?: string;
  roles?: CurrentUser['roles'];
  permissions?: string[];
  grants?: { permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }[];
  branchId?: string | null;
  doctorId?: string | null;
  patientId?: string | null;
}

export const authApi = {
  login(payload: LoginRequest): Promise<DataEnvelope<TokenPair>> {
    return apiClient.post<DataEnvelope<TokenPair>>('/api/v1/auth/login', toContractLoginRequest(payload), {
      skipAuth: true,
    });
  },

  registerPatient(
    payload: RegisterRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<TokenPair>> {
    return apiClient.post<DataEnvelope<TokenPair>>('/api/v1/auth/register', toContractRegisterRequest(payload), {
      skipAuth: true,
      idempotencyKey,
    });
  },

  refresh(refreshToken: string): Promise<DataEnvelope<TokenPair>> {
    return apiClient.post<DataEnvelope<TokenPair>>(
      '/api/v1/auth/refresh',
      { refreshToken },
      { skipAuth: true },
    );
  },

  logout(refreshToken: string | null): Promise<void> {
    return apiClient.post<void>('/api/v1/auth/logout', refreshToken ? { refreshToken } : undefined);
  },

  async getMe(): Promise<DataEnvelope<CurrentUser>> {
    // Identity /auth/me returns { userId, username, email, roles, grants }
    // with no fullName and no flat permissions array, while the UI's
    // CurrentUser expects both (StaffShell reads fullName, staff pages call
    // permissions.includes). Normalize here so every consumer is safe.
    const res = await apiClient.get<DataEnvelope<RawCurrentUser>>('/api/v1/auth/me');
    const raw = res.data;
    const grants = raw.grants ?? [];
    const doctorId =
      raw.doctorId ?? grants.find((g) => g.doctorIds?.length)?.doctorIds?.[0] ?? null;
    let branchId =
      raw.branchId ?? grants.find((g) => g.branchIds?.length)?.branchIds?.[0] ?? null;
    if (!branchId && doctorId) {
      // Doctor grants are ASSIGNED-scoped (doctorIds only, no branchIds),
      // but staff pages need the doctor's branch. Derive it from the
      // doctor's published schedule; failure just leaves branchId null.
      try {
        const schedules = await apiClient.get<DataEnvelope<{ branchId?: string }[]>>(
          `/api/v1/provider/doctor-schedules?doctorId=${encodeURIComponent(doctorId)}&page=0&size=1`,
          { skipAuth: true },
        );
        branchId = schedules.data?.[0]?.branchId ?? null;
      } catch {
        branchId = null;
      }
    }
    return {
      ...res,
      data: {
        id: raw.id ?? raw.userId ?? '',
        email: raw.email,
        fullName: raw.fullName ?? raw.username ?? raw.email.split('@')[0] ?? '',
        roles: raw.roles ?? [],
        permissions: raw.permissions ?? [...new Set(grants.map((g) => g.permission))],
        branchId,
        doctorId,
        patientId: raw.patientId ?? null,
      },
    };
  },

  changeOwnPassword(payload: ChangePasswordRequest): Promise<void> {
    return apiClient.patch<void>('/api/v1/auth/me/password', payload);
  },
};
