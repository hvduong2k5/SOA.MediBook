export class SseConnectionLimiter {
  private active = 0;

  constructor(private readonly maxConnections: number) {
    if (!Number.isSafeInteger(maxConnections) || maxConnections < 0) {
      throw new Error('SSE max connections must be a non-negative integer.');
    }
  }

  get activeConnections(): number {
    return this.active;
  }

  tryAcquire(): boolean {
    if (this.active >= this.maxConnections) return false;
    this.active += 1;
    return true;
  }

  release(): void {
    if (this.active > 0) this.active -= 1;
  }
}
