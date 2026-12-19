export class RegistrationCircuitBreaker {
  private consecutiveFailures = 0;
  private openUntil = 0;
  private halfOpenProbeInFlight = false;

  constructor(
    private readonly failureThreshold = 3,
    private readonly openDurationMs = 15_000,
    private readonly now: () => number = Date.now,
  ) {}

  retryAfterSeconds(): number {
    return Math.max(0, Math.ceil((this.openUntil - this.now()) / 1000));
  }

  tryAcquire(): { allowed: boolean; halfOpenProbe: boolean; retryAfterSeconds: number } {
    const retryAfterSeconds = this.retryAfterSeconds();
    if (retryAfterSeconds > 0) return { allowed: false, halfOpenProbe: false, retryAfterSeconds };
    if (this.consecutiveFailures >= this.failureThreshold) {
      if (this.halfOpenProbeInFlight) return { allowed: false, halfOpenProbe: false, retryAfterSeconds: 1 };
      this.halfOpenProbeInFlight = true;
      return { allowed: true, halfOpenProbe: true, retryAfterSeconds: 0 };
    }
    return { allowed: true, halfOpenProbe: false, retryAfterSeconds: 0 };
  }

  recordFailure(): void {
    if (this.retryAfterSeconds() > 0) return;
    if (this.halfOpenProbeInFlight) {
      this.halfOpenProbeInFlight = false;
      this.openUntil = this.now() + this.openDurationMs;
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.openUntil = this.now() + this.openDurationMs;
    }
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntil = 0;
    this.halfOpenProbeInFlight = false;
  }
}
