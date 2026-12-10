import { Module } from '@nestjs/common';
import { NotificationsController, NotificationChannelsController, NotificationPreferencesController, NotificationTemplatesController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { MonitoringService } from './monitoring.service';
import { NotificationAuditLogsController, NotificationDeliveryLogsController, ReminderJobsController } from './monitoring.controller';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';

@Module({
  controllers: [NotificationsController, NotificationPreferencesController, NotificationChannelsController, NotificationTemplatesController,
    ReminderJobsController, NotificationDeliveryLogsController, NotificationAuditLogsController],
  providers: [NotificationsService, MonitoringService, JwtAuthGuard, PermissionsGuard],
})
export class NotificationsModule {}
