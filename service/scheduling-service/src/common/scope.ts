import { Principal } from './auth.guard';

/**
 * Data scope (agent.md §12): Patient = SELF, Doctor = ASSIGNED, Receptionist = BRANCH, Admin = GLOBAL.
 * SELF     — `self` permission and claim `patientId` equals the record's patient;
 * ASSIGNED — `assigned` permission and claim `doctorId` equals the record's doctor;
 * GLOBAL   — a `broad` permission and role ADMIN;
 * BRANCH   — a `broad` permission and the record's branch is in claim `branchIds`.
 */
export type Access = 'SELF' | 'ASSIGNED' | 'GLOBAL' | 'BRANCH';

export interface ScopeRule {
  self?: string;
  assigned?: string;
  broad: string[];
}

export interface ScopeTarget {
  patientId: string;
  doctorId: string | null;
  branchId: string;
}

export const ADMIN_ROLE = 'ADMIN';

export const SCOPES = {
  create: { self: 'appointment.create.self', broad: ['appointment.create.on_behalf'] },
  read: { self: 'appointment.read.self', assigned: 'appointment.read.assigned', broad: ['appointment.read.all'] },
  update: { self: 'appointment.update.self', broad: ['appointment.manage'] },
  cancel: { self: 'appointment.cancel.self', broad: ['appointment.manage'] },
  affectedRead: { broad: ['appointment.read.all'] },
  affectedResolve: { broad: ['appointment.manage'] },
  history: { self: 'appointment.read.self', assigned: 'appointment.read.assigned', broad: ['scheduling.audit.read'] },
  queueRead: { self: 'queue.read.self', assigned: 'queue.read.assigned', broad: ['queue.read.all'] },
  queueStaffRead: { assigned: 'queue.read.assigned', broad: ['queue.read.all'] },
  queueAudit: { assigned: 'queue.read.assigned', broad: ['queue.read.all', 'scheduling.audit.read'] },
  queueTransfers: { broad: ['queue.read.all', 'scheduling.audit.read'] },
  checkin: { broad: ['queue.checkin'] },
  walkin: { broad: ['queue.walkin.create'] },
  reprioritize: { broad: ['queue.reprioritize'] },
  dispatch: { broad: ['queue.dispatch'] },
  transfer: { broad: ['queue.transfer'] },
} satisfies Record<string, ScopeRule>;

const has = (p: Principal, perm: string | undefined): boolean => perm !== undefined && p.permissions.includes(perm);
const hasBroad = (p: Principal, rule: ScopeRule): boolean => rule.broad.some((perm) => p.permissions.includes(perm));

/** How the principal reaches this record under the rule, or null when it is outside its data scope. */
export function accessTo(p: Principal, rule: ScopeRule, t: ScopeTarget): Access | null {
  if (has(p, rule.self) && p.patientId !== undefined && p.patientId === t.patientId) return 'SELF';
  if (has(p, rule.assigned) && t.doctorId !== null && ((p.doctorIds ?? []).includes(t.doctorId) || p.doctorId === t.doctorId)) {
    return 'ASSIGNED';
  }
  if (hasBroad(p, rule)) {
    if (p.roles.includes(ADMIN_ROLE)) return 'GLOBAL';
    if (p.branchIds.includes(t.branchId)) return 'BRANCH';
  }
  return null;
}

/** Whether the principal may act on records of this branch with a broad permission (GLOBAL or BRANCH). */
export function coversBranch(p: Principal, rule: ScopeRule, branchId: string): boolean {
  return hasBroad(p, rule) && (p.roles.includes(ADMIN_ROLE) || p.branchIds.includes(branchId));
}

export interface ListScope {
  global: boolean;
  /** OR-ed conditions; each `?` takes the matching value. Empty and not global = no scope at all. */
  parts: { sql: string; value: unknown }[];
  patientId?: string; // Set when SELF is the only scope.
  doctorIds?: string[];
  branchIds?: string[]; // Set when BRANCH (not GLOBAL) applies.
}

/** Row filter for list endpoints; column names are those of the table being listed. */
export function listScope(
  p: Principal,
  rule: ScopeRule,
  cols: { patient: string; doctor: string; branch: string },
): ListScope {
  const parts: ListScope['parts'] = [];
  const broad = hasBroad(p, rule);
  if (broad && p.roles.includes(ADMIN_ROLE)) return { global: true, parts };
  const self = has(p, rule.self) && p.patientId !== undefined;
  const principalDoctorIds = p.doctorIds ?? [];
  const assignedDoctorIds = has(p, rule.assigned) ? (principalDoctorIds.length ? principalDoctorIds : p.doctorId ? [p.doctorId] : []) : [];
  const assigned = assignedDoctorIds.length > 0;
  const branch = broad && p.branchIds.length > 0;
  if (self) parts.push({ sql: `${cols.patient} = ?`, value: p.patientId });
  if (assigned) parts.push({ sql: `${cols.doctor} = ANY(?::uuid[])`, value: assignedDoctorIds });
  if (branch) parts.push({ sql: `${cols.branch} = ANY(?::uuid[])`, value: p.branchIds });
  return {
    global: false,
    parts,
    patientId: self && !assigned && !branch ? p.patientId : undefined,
    doctorIds: assigned ? assignedDoctorIds : undefined,
    branchIds: branch ? p.branchIds : undefined,
  };
}
