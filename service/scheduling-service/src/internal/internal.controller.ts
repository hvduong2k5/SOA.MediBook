import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { PatientScopeQueryDto } from './internal.dto';
import { InternalService } from './internal.service';

/**
 * Service-to-service reads (not in api-contract.yaml; the API Gateway must not route /api/v1/internal/*).
 * Bodies are not wrapped in `data`, as the callers read them.
 */
@Controller('api/v1/internal')
export class InternalController {
  constructor(private readonly internal: InternalService) {}

  /** Clinical: is the ticket IN_PROGRESS/COMPLETED and whose is it, before an encounter is created. */
  @Get('queue-tickets/:queueTicketId')
  queueTicket(@Param('queueTicketId', ParseUUIDPipe) id: string) {
    return this.internal.queueTicket(id);
  }

  /** Consumer (ADR-001): patient ids in a doctor's (ASSIGNED) or branches' (BRANCH) data scope. */
  @Get('scope/patients')
  patientScope(@Query() query: PatientScopeQueryDto) {
    return this.internal.patientScope(query);
  }
}
