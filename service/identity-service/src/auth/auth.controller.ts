import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Patch, Post, Req, Res, UseGuards, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { ChangePasswordRequest, LoginRequest, LogoutRequest, RefreshRequest, RegisterRequest } from './auth.dto';
import { CurrentPrincipal } from './principal.decorator';
import { RequirePermission } from './require-permission.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import type { Principal } from './auth.types';
import { JwtKeyService } from './jwt-key.service';
import { randomUUID, timingSafeEqual } from 'node:crypto';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() body: RegisterRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      return await this.auth.registerPatient(body, idempotencyKey, requestContext(request));
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'getStatus' in error && (error as { getStatus(): number }).getStatus() === 503) {
        const body = (error as unknown as { getResponse(): unknown }).getResponse();
        const retryAfter = typeof body === 'object' && body !== null && 'retryAfterSeconds' in body
          ? Number((body as { retryAfterSeconds: unknown }).retryAfterSeconds)
          : 5;
        response.setHeader('Retry-After', String(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5));
      }
      throw error;
    }
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() body: LoginRequest, @Req() request: Request) {
    return this.auth.login(body, requestContext(request));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() body: RefreshRequest, @Req() request: Request) {
    return this.auth.refresh(body.refreshToken, requestContext(request));
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('account.self.update')
  @HttpCode(HttpStatus.OK)
  logout(@Body() body: LogoutRequest, @CurrentPrincipal() principal: Principal, @Req() request: Request) {
    return this.auth.logout(principal, body.refreshToken, requestContext(request));
  }

  @Get('me')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('account.self.read')
  me(@CurrentPrincipal() principal: Principal, @Req() request: Request) {
    return this.auth.currentAccount(principal, requestContext(request));
  }

  @Patch('me/password')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('account.self.update')
  @HttpCode(HttpStatus.OK)
  changePassword(@Body() body: ChangePasswordRequest, @CurrentPrincipal() principal: Principal, @Req() request: Request) {
    return this.auth.changePassword(principal, body, requestContext(request));
  }
}

@Controller('.well-known')
export class JwksController {
  constructor(private readonly keys: JwtKeyService) {}

  @Get('jwks.json')
  jwks(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'public, max-age=300');
    return this.keys.jwks();
  }
}

@Controller('internal/auth')
export class InternalAuthController {
  @Post('introspect')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  introspect(@Headers('x-identity-service-token') serviceToken: string | undefined, @CurrentPrincipal() principal: Principal) {
    const expected = process.env.IDENTITY_INTROSPECTION_TOKEN ?? '';
    if (!expected || !serviceToken || !constantTimeEqual(serviceToken, expected)) {
      throw new UnauthorizedException({ code: 'SERVICE_AUTH_REQUIRED', message: 'A valid service credential is required.' });
    }
    return { data: { active: true, userId: principal.userId, sessionId: principal.sessionId } };
  }
}

function requestContext(request: Request) {
  return {
    ipAddress: request.ip || undefined,
    userAgent: request.header('user-agent') || undefined,
    correlationId: request.header('x-correlation-id') || request.header('x-request-id') || randomUUID(),
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
