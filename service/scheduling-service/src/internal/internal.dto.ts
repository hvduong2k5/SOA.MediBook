import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsIn, IsOptional, IsUUID } from 'class-validator';

export const SCOPE_MODES = ['ASSIGNED', 'BRANCH'] as const;
export type ScopeMode = (typeof SCOPE_MODES)[number];

/** Query of GET /api/v1/internal/scope/patients (Consumer ADR-001). */
export class PatientScopeQueryDto {
  @IsIn(SCOPE_MODES) scope!: ScopeMode;
  /** ASSIGNED: the doctor, from the caller's token (doctorId claim). */
  @IsOptional() @IsUUID('all') doctorId?: string;
  /** BRANCH: the branches, from the caller's token (branchIds claim); the parameter may repeat. */
  @IsOptional()
  @Transform(({ value }) => (Array.isArray(value) ? value : [value]))
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  branchId?: string[];
  /** Sent by Consumer today; accepted but not used, since Scheduling has no user → doctor/branch mapping. */
  @IsOptional() @IsUUID('all') actorUserId?: string;
}
