import { randomUUID } from "node:crypto";
import { Catch, HttpException, Logger } from "@nestjs/common";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import type { Request, Response } from "express";

export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
  ) {
    super(message, status);
  }
}

export function correlationId(request: Request): string {
  const value = request.header("X-Correlation-Id");
  return value && /^[a-zA-Z0-9._-]{1,120}$/.test(value) ? value : randomUUID();
}

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<Request>();
    if (request.path.startsWith("/health") && error instanceof HttpException) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    const requestId =
      response.getHeader("X-Correlation-Id")?.toString() ??
      correlationId(request);
    const pgCode = (error as { code?: string }).code;
    let status = error instanceof HttpException ? error.getStatus() : 500;
    let code = error instanceof ApiError ? error.code : "INTERNAL_ERROR";
    if (pgCode && ["23505", "23P01", "23503"].includes(pgCode)) {
      status = 409;
      code = "RESOURCE_CONFLICT";
    } else if (pgCode === "23514") {
      status = 422;
      code = "BUSINESS_VALIDATION_FAILED";
    } else if (
      pgCode &&
      ["22P02", "22007", "22008", "22003"].includes(pgCode)
    ) {
      status = 422;
      code = "VALIDATION_FAILED";
    } else if (pgCode && /^(08|53|57|ECONN|ETIMEDOUT|ENOTFOUND)/.test(pgCode)) {
      status = 503;
      code = "DEPENDENCY_UNAVAILABLE";
    }
    if (status >= 500) new Logger("ProviderHttp").error({ code, requestId });
    const message =
      status >= 500
        ? "Service temporarily unavailable"
        : error instanceof HttpException
          ? error.message
          : "Request failed";
    response
      .status(status)
      .json({ error: { code, message, detail: message, requestId } });
  }
}
