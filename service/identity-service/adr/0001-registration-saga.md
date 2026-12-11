# ADR 0001: Patient registration uses a synchronous saga with retryable pending state

- Status: Accepted for the demo.
- Date: 2026-11-30.

## Context

Identity owns accounts and sessions. Consumer owns patient profiles in a separate database, so registration cannot use one cross-service database transaction. The demo requires Identity to issue no token until the Consumer profile exists, and a Consumer outage must leave a recoverable registration.

## Decision

Identity creates a `PENDING` user, PATIENT role/scope, and idempotency reservation in one local transaction. It calls Consumer with the same idempotency key and correlation ID, a two-second timeout, and at most two attempts. Consumer enforces one profile per Identity user through its unique `patients.user_id` key. On success, Identity activates the account and creates a session/token pair in a second local transaction. On failure, Identity leaves the account and idempotency reservation pending so the same request can retry. Three consecutive Consumer request failures open a process-local 15-second circuit; while open, registration fails fast with `503` and `Retry-After`. Once the cooldown expires, only one half-open probe is admitted. A successful probe closes the circuit; a failed probe opens it again.

## Consequences

- No cross-database transaction or distributed lock is required for the demo.
- A retry is safe because Consumer profile creation is idempotent by `user_id` and rejects changed profile data.
- The pending Identity row is the recovery record; no active account or token exists before Consumer confirms success.
- The circuit is process-local and resets on restart. Production deployment should move recovery to a durable outbox/worker and use a shared circuit-breaker store if replicas need coordinated behavior.

## Alternatives considered

- An outbox plus asynchronous worker provides durable delivery and better recovery at scale, but requires a worker, event delivery, and an explicit registration completion/status API. That is outside the demo issue scope.
