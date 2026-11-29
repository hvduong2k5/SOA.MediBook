import { Module } from '@nestjs/common';
import { NotificationsController, NotificationChannelsController, NotificationPreferencesController, NotificationTemplatesController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';

@Module({
  controllers: [NotificationsController, NotificationPreferencesController, NotificationChannelsController, NotificationTemplatesController],
  providers: [NotificationsService, JwtAuthGuard, PermissionsGuard],
})
export class NotificationsModule {}
