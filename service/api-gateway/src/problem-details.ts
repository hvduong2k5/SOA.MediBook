import type { Response } from 'express';

export function problemBody(status: number, code: string, detail: string, traceId: string) {
  const title = ({ 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 503: 'Service Unavailable' } as Record<number, string>)[status] ?? 'Internal Server Error';
  return { type: `https://medibook.invalid/problems/${code.toLowerCase()}`, title, status, detail, code, traceId };
}

export function sendProblem(response: Response, status: number, code: string, detail: string, traceId: string): void {
  response.status(status);
  response.setHeader('content-type', 'application/problem+json');
  response.send(JSON.stringify(problemBody(status, code, detail, traceId)));
}
