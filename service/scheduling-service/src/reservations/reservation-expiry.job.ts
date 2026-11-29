import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';

/**
 * Expires HELD reservations past expires_at and gives their seats back to the slot.
 * Runs on an interval; SKIP LOCKED leaves rows that a request is converting or releasing.
 */
@Injectable()
export class ReservationExpiryJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReservationExpiryJob.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), this.config.reservation.expiryJobIntervalMs);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Returns how many reservations were expired in this batch. */
  async expireDue(): Promise<number> {
    const r = await this.db.query<{ expired: string }>(
      `WITH due AS (
         SELECT reservation_id FROM reservations
         WHERE reservation_status = 'HELD' AND expires_at <= now()
         ORDER BY expires_at LIMIT $1
         FOR UPDATE SKIP LOCKED
       ), expired AS (
         UPDATE reservations r SET reservation_status = 'EXPIRED', updated_at = now()
         FROM due WHERE r.reservation_id = due.reservation_id
         RETURNING r.slot_id
       ), per_slot AS (
         SELECT slot_id, count(*)::int AS n FROM expired GROUP BY slot_id
       ), freed AS (
         UPDATE slots s SET reserved_count = s.reserved_count - per_slot.n, updated_at = now()
         FROM per_slot WHERE s.slot_id = per_slot.slot_id
         RETURNING s.slot_id
       )
       SELECT (SELECT count(*) FROM expired) AS expired`,
      [this.config.reservation.expiryBatchSize],
    );
    return Number(r.rows[0].expired);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.expireDue();
      if (n > 0) this.logger.log(`expired ${n} reservation(s)`);
    } catch (err) {
      this.logger.error(`reservation expiry failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
