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

  getMe(): Promise<DataEnvelope<CurrentUser>> {
    return apiClient.get<DataEnvelope<CurrentUser>>('/api/v1/auth/me');
  },

  changeOwnPassword(payload: ChangePasswordRequest): Promise<void> {
    return apiClient.patch<void>('/api/v1/auth/me/password', payload);
  },
};
