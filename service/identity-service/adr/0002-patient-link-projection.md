# ADR 0002: Project patient links from Consumer events

- Status: Accepted
- Date: 2026-12-10

## Context

Identity needs a Consumer-owned `patient_id` when issuing a patient token. Looking up Consumer synchronously during login, refresh, and `/auth/me` makes authentication depend on Consumer availability. Consumer already publishes `consumer.patient.profile.created.v1` after creating a linked patient profile.

## Decision

Identity maintains a local read projection in `user_patient_profiles(user_id, patient_id)`. It consumes `consumer.patient.profile.created.v1` from its own durable queue, validates the complete event envelope, and records event IDs in `processed_events` so redelivery is idempotent. Mapping changes and their audit entries commit in one transaction. Consumer remains the source of truth and continues to be called synchronously during registration; the synchronous response does not update the projection. The event is the only source that writes the patient link. Login, refresh, and `/auth/me` read only Identity's local projection; a missing link produces a token without `patientId` or patient SELF permission until the event is processed.

## Alternatives considered

- Keep looking up Consumer synchronously: rejected because login and token refresh fail when Consumer is unavailable.
- Derive `patient_id` from a hash of `user_id`: rejected because Identity must not invent IDs owned by Consumer and collisions or divergence would break ownership.
- Let each service look up Consumer independently: rejected because it duplicates coupling and keeps authentication on the Consumer request path.

## Consequences

- The projection can lag behind Consumer by the time required for event delivery and retry.
- Patient endpoints must reject patient tokens without a `patientId` claim with a controlled `403` until projection catches up.
- A missing Identity user is treated as transient and retried. A patient ID already linked to another user is sent to the dead-letter queue and audited without overwriting the existing link.
- A Consumer profile deletion or merge does not automatically remove or rewrite this mapping because the event contract has no deletion or merge event.

## Revisit when

Revisit this decision when the event contract adds patient profile deletion or merge events, or when projection lag requires a different consistency policy.
