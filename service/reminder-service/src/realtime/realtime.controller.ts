import { Controller, Get, Inject, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Principal } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RealtimeAccessGuard } from './realtime-access';
import { RealtimeStreamRegistry } from './realtime-stream.registry';

@Controller('realtime')
@UseGuards(JwtAuthGuard, RealtimeAccessGuard)
export class RealtimeController {
  constructor(@Inject(RealtimeStreamRegistry) private readonly streams: RealtimeStreamRegistry) {}

  @Get('stream')
  stream(@Req() request: Request & { user: Principal }, @Res() response: Response): void {
    this.streams.open(request, response, request.user);
  }
}
