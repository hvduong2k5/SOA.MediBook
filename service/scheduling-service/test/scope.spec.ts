import { Principal } from '../src/common/auth.guard';
import { accessTo, listScope, SCOPES } from '../src/common/scope';

const P = '11111111-1111-4111-8111-111111111111';
const D = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const target = { patientId: P, doctorId: D, branchId: B };

const principal = (p: Partial<Principal>): Principal => ({ userId: OTHER, roles: [], permissions: [], branchIds: [], ...p });

describe('accessTo', () => {
  it('SELF needs the self permission and a matching patientId claim', () => {
    const self = { permission: 'appointment.read.self', scope: 'SELF' as const };
    expect(accessTo(principal({ grants: [self], patientId: P }), SCOPES.read, target)).toBe('SELF');
    expect(accessTo(principal({ grants: [self], patientId: OTHER }), SCOPES.read, target)).toBeNull();
    expect(accessTo(principal({ grants: [self] }), SCOPES.read, target)).toBeNull();
    expect(accessTo(principal({ grants: [{ permission: 'appointment.update.self', scope: 'SELF' }], patientId: P }), SCOPES.read, target)).toBeNull();
  });

  it('ASSIGNED needs the assigned permission and a matching doctorId claim', () => {
    const assigned = { permission: 'appointment.read.assigned', scope: 'ASSIGNED' as const, doctorIds: [D] };
    expect(accessTo(principal({ grants: [assigned], doctorIds: [D] }), SCOPES.read, target)).toBe('ASSIGNED');
    expect(accessTo(principal({ grants: [{ ...assigned, doctorIds: [OTHER] }], doctorIds: [OTHER] }), SCOPES.read, target)).toBeNull();
    expect(accessTo(principal({ grants: [assigned], doctorIds: [D] }), SCOPES.read, { ...target, doctorId: null })).toBeNull();
    // Rules without an assigned permission ignore the doctor claim.
    expect(accessTo(principal({ grants: [assigned], doctorIds: [D] }), SCOPES.cancel, target)).toBeNull();
  });

  it('uses the scope attached to a broad permission instead of the ADMIN role', () => {
    expect(accessTo(principal({ roles: ['ADMIN'], grants: [{ permission: 'appointment.read.all', scope: 'GLOBAL' }] }), SCOPES.read, target)).toBe('GLOBAL');
    expect(accessTo(principal({ grants: [{ permission: 'appointment.read.all', scope: 'BRANCH', branchIds: [B] }] }), SCOPES.read, target)).toBe('BRANCH');
    expect(accessTo(principal({ grants: [{ permission: 'appointment.read.all', scope: 'BRANCH', branchIds: [OTHER] }] }), SCOPES.read, target)).toBeNull();
    expect(accessTo(principal({ roles: ['ADMIN'] }), SCOPES.read, target)).toBeNull();
  });

  it('prefers SELF so a patient booking for themselves is ONLINE', () => {
    const both = principal({
      grants: [
        { permission: 'appointment.create.self', scope: 'SELF' },
        { permission: 'appointment.create.on_behalf', scope: 'BRANCH', branchIds: [B] },
      ],
      patientId: P,
      branchIds: [B],
    });
    expect(accessTo(both, SCOPES.create, target)).toBe('SELF');
  });
});

describe('listScope', () => {
  const cols = { patient: 'patient_id', doctor: 'doctor_id', branch: 'branch_id' };

  it('is global for an admin with a broad permission', () => {
    expect(listScope(principal({ roles: ['ADMIN'], grants: [{ permission: 'appointment.read.all', scope: 'GLOBAL' }] }), SCOPES.read, cols)).toEqual({ global: true, parts: [] });
  });

  it('ORs every scope the principal has and pins patientId when SELF is the only one', () => {
    const self = listScope(principal({ grants: [{ permission: 'appointment.read.self', scope: 'SELF' }], patientId: P }), SCOPES.read, cols);
    expect(self).toEqual({
      global: false,
      parts: [{ sql: 'patient_id = ?', value: P }],
      patientId: P,
      doctorIds: undefined,
      branchIds: undefined,
    });
    const mixed = listScope(
      principal({
        grants: [
          { permission: 'appointment.read.assigned', scope: 'ASSIGNED', doctorIds: [D] },
          { permission: 'appointment.read.all', scope: 'BRANCH', branchIds: [B] },
        ],
      }),
      SCOPES.read,
      cols,
    );
    expect(mixed.parts).toEqual([
      { sql: 'doctor_id = ANY(?::uuid[])', value: [D] },
      { sql: 'branch_id = ANY(?::uuid[])', value: [B] },
    ]);
    expect(mixed.doctorIds).toEqual([D]);
    expect(mixed.branchIds).toEqual([B]);
  });

  it('has no scope when claims are missing', () => {
    expect(listScope(principal({ grants: [{ permission: 'appointment.read.all', scope: 'BRANCH' }] }), SCOPES.read, cols).parts).toEqual([]);
  });
});
