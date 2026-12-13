import { Module } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { OutboxModule } from '../outbox/outbox.module';
import {
  ASSIGNMENT_RESOLVER,
  HttpAssignmentResolver,
} from './assignment.resolver';
import { PatientsController } from './patients.controller';
import { PatientsStatisticsController } from './patients-statistics.controller';
import { PatientsService } from './patients.service';
import { SubresourcesController } from './subresources.controller';
import { SubresourcesService } from './subresources.service';

@Module({
  imports: [OutboxModule],
  controllers: [PatientsController, PatientsStatisticsController, SubresourcesController],
  providers: [
    DatabaseService,
    PatientsService,
    SubresourcesService,
    {
      provide: ASSIGNMENT_RESOLVER,
      useClass: HttpAssignmentResolver,
    },
  ],
  exports: [PatientsService, SubresourcesService, ASSIGNMENT_RESOLVER],
})
export class PatientsModule {}
