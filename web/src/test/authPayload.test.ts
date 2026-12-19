import { describe, expect, it } from 'vitest';
import {
  deriveUsername,
  toContractLoginRequest,
  toContractRegisterRequest,
} from '@/api/endpoints/auth';

describe('auth payload mapping (UI -> Identity contract DTO)', () => {
  it('login maps email to usernameOrContact and drops the email field', () => {
    expect(toContractLoginRequest({ email: 'a@b.local', password: 'secret-pass' })).toEqual({
      usernameOrContact: 'a@b.local',
      password: 'secret-pass',
    });
  });

  it('deriveUsername sanitizes the email local-part to the Identity username rule', () => {
    expect(deriveUsername('Nguyen.Van+test@Example.com')).toBe('nguyen.van.test');
    expect(deriveUsername('ab@x.local')).toBe('ab.user');
    expect(deriveUsername('@x.local')).toBe('user');
    expect(deriveUsername('a b c@x.local')).toBe('a.b.c');
    expect(deriveUsername(`${'a'.repeat(90)}@x.local`)).toHaveLength(80);
  });

  it('register maps fullName/email onto the contract DTO without UI-only fields', () => {
    const mapped = toContractRegisterRequest({
      fullName: 'Nguyen Van An',
      email: 'Nguyen.An+clinic@example.local',
      phone: '0901234567',
      password: 'SmokePass123!',
    });
    expect(mapped).toEqual({
      username: 'nguyen.an.clinic',
      password: 'SmokePass123!',
      email: 'Nguyen.An+clinic@example.local',
      phone: '0901234567',
      firstName: 'An',
      middleName: 'Van',
      lastName: 'Nguyen',
    });
    expect(mapped).not.toHaveProperty('fullName');
  });
});
