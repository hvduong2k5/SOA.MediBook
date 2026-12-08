import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { CurrentPrincipal } from '../auth/principal.decorator';
import { RequirePermission } from '../auth/require-permission.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import type { Principal } from '../auth/auth.types';
import { ChannelListQueryDto, CreateChannelDto, CreateTemplateDto, InboxQueryDto, ReplacePreferencesDto, TemplateListQueryDto, UpdateChannelDto, UpdateTemplateDto } from './notification.dto';
import { NotificationsService } from './notifications.service';

function requestId(request: Request): string {
  return request.header('x-correlation-id') ?? request.header('x-request-id') ?? randomUUID();
}

@Controller('notifications')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('notification.read.self')
  list(@CurrentPrincipal() principal: Principal, @Query() query: InboxQueryDto, @Req() request: Request) {
    return this.notifications.listNotifications(principal, query, requestId(request));
  }

  @Post('read-all')
  @HttpCode(200)
  @RequirePermission('notification.read.self')
  markAllRead(@CurrentPrincipal() principal: Principal, @Req() request: Request) {
    return this.notifications.markAllRead(principal, requestId(request));
  }

  @Get(':notificationId')
  @RequirePermission('notification.read.self')
  get(@CurrentPrincipal() principal: Principal, @Param('notificationId', ParseUUIDPipe) id: string, @Req() request: Request) {
    return this.notifications.getNotification(principal, id, requestId(request));
  }

  @Post(':notificationId/read')
  @HttpCode(200)
  @RequirePermission('notification.read.self')
  markRead(@CurrentPrincipal() principal: Principal, @Param('notificationId', ParseUUIDPipe) id: string, @Req() request: Request) {
    return this.notifications.markRead(principal, id, requestId(request));
  }
}

@Controller('notification-preferences/me')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('notification.preference.manage.self')
export class NotificationPreferencesController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  get(@CurrentPrincipal() principal: Principal, @Req() request: Request) {
    return this.notifications.getPreferences(principal, requestId(request));
  }

  @Put()
  replace(@CurrentPrincipal() principal: Principal, @Body() body: ReplacePreferencesDto, @Req() request: Request) {
    return this.notifications.replacePreferences(principal, body, requestId(request));
  }
}

@Controller('admin/notification-channels')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('channel.manage')
export class NotificationChannelsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  list(@Query() query: ChannelListQueryDto, @Req() request: Request) { return this.notifications.listChannels(query, requestId(request)); }

  @Post()
  @RequirePermission('channel.manage')
  create(@CurrentPrincipal() principal: Principal, @Body() body: CreateChannelDto, @Headers('idempotency-key') key: string, @Req() request: Request) {
    return this.notifications.createChannel(principal, body, key, requestId(request));
  }

  @Get(':notificationChannelId')
  get(@Param('notificationChannelId', ParseUUIDPipe) id: string, @Req() request: Request) { return this.notifications.getChannel(id, requestId(request)); }

  @Patch(':notificationChannelId')
  update(@CurrentPrincipal() principal: Principal, @Param('notificationChannelId', ParseUUIDPipe) id: string, @Body() body: UpdateChannelDto, @Req() request: Request) {
    return this.notifications.updateChannel(principal, id, body, requestId(request));
  }
}

@Controller('admin/notification-templates')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('template.manage')
export class NotificationTemplatesController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  list(@Query() query: TemplateListQueryDto, @Req() request: Request) { return this.notifications.listTemplates(query, requestId(request)); }

  @Post()
  create(@CurrentPrincipal() principal: Principal, @Body() body: CreateTemplateDto, @Headers('idempotency-key') key: string, @Req() request: Request) {
    return this.notifications.createTemplate(principal, body, key, requestId(request));
  }

  @Get(':notificationTemplateId')
  get(@Param('notificationTemplateId', ParseUUIDPipe) id: string, @Req() request: Request) { return this.notifications.getTemplate(id, requestId(request)); }

  @Patch(':notificationTemplateId')
  update(@CurrentPrincipal() principal: Principal, @Param('notificationTemplateId', ParseUUIDPipe) id: string, @Body() body: UpdateTemplateDto, @Req() request: Request) {
    return this.notifications.updateTemplate(principal, id, body, requestId(request));
  }
}
