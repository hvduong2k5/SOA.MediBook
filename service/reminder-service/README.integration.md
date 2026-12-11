# Reminder integration coverage

The Scheduling-to-Reminder queue test starts the real Scheduling Nest application with its outbox publisher enabled. It creates check-ins and reprioritizes a ticket through Scheduling HTTP routes, then checks the delivered Reminder SSE event and reconnect snapshot against Scheduling's REST snapshot.

The disposable Scheduling database is used only to prepare an appointment, queue policy, and doctor account link because this Reminder-only change cannot add or change Scheduling setup APIs. Those database-backed fixtures are not part of the public service flow under test. Outbox publication and event consumption run through the configured workers and RabbitMQ; the test does not call `OutboxPublisher.processBatch()` or query Scheduling's outbox table.
