# System Design

## Overview

This document outlines the architecture for the Premium Entitlement Reconciler, the single source of truth for user subscriptions across three disparate sales channels.

Because each channel operates on completely different integration paradigms, I've designed the reconciler to efficiently defend data integrity against duplicate events, out-of-order webhooks and concurrent polling race conditions.

| Channel | Integration | Behaviour |
| --- | --- | --- |
| **In-app Store** | Pushes webhooks | At-least-once delivery, no ordering, events may arrive days late |
| **Mobile Carrier** | Polled API | Runs every 5 minutes. Must support multiple concurrent workers |
| **Marketplace** | Bulk webhook | Pushes a massive array of user IDs once a month to revoke access. |

```text
┌─────────────┐    POST /webhooks/store        ┌──────────────────────┐
│  App Store  │ ──────────────────────────────▶│                      │
└─────────────┘                                │                      │
                                               │   Entitlement        │
┌─────────────┐    GET /mock/carrier/plan      │   Reconciler         │──▶ PostgreSQL
│   Carrier   │ ◀──────────────────────────────│   (Fastify)          │
└─────────────┘    (polled every 5 min)        │                      │
                                               │                      │
┌─────────────┐    POST /webhooks/marketplace  │                      │
│ Marketplace │ ──────────────────────────────▶│                      │
└─────────────┘    /revoke                     └──────────────────────┘
                                                        │
                                                        ▼
                                                 GET /users/:id/entitlement
                                                 (canonical truth)

```

---

## Entitlement Ownership Model

To prevent cross-channel data corruption, the system enforces a strict **Ownership Model**. Each user has a maximum of one active entitlement record, owned by exactly one source (`STORE`, `CARRIER`, `MARKETPLACE`, or `NONE`).

**The Golden Rule:** A channel can only mutate a user's entitlement if it currently owns it.
**The Exception:** An explicit `INITIAL_PURCHASE` from the Store acts as an override, terminating the previous source's ownership and starting a new billing cycle.

| Current Source | Incoming Event | Outcome |
| --- | --- | --- |
| CARRIER | STORE: CANCELLATION | Ignored. Event logged for audit, but state remains unchanged to protect the active carrier plan. |
| CARRIER | STORE: INITIAL_PURCHASE | Applied. The user explicitly bought a new sub, overriding the carrier. |
| MARKETPLACE | STORE: RENEWAL | Ignored. Renewals do not trigger ownership changes. |

---

## Store Event State Machine

The App Store webhook is noisy and unreliable. The system applies specific state transitions based on the event type, while relying on database constraints to handle the noise.

| Event Type | active | reason | expiresAt |
| --- | --- | --- | --- |
| INITIAL_PURCHASE | true | INITIAL_PURCHASE | `eventTime + 30 days` |
| RENEWAL | true | RENEWAL | `eventTime + 30 days` |
| CANCELLATION | true | CANCELLATION | **unchanged** |
| BILLING_ISSUE | true | BILLING_ISSUE | **unchanged** |
| EXPIRATION | false | EXPIRATION | set to event time |
| UN_CANCELLATION | true | UN_CANCELLATION | `eventTime + 30 days` |

**Note on Cancellations:** `CANCELLATION` and `BILLING_ISSUE` events do not modify `expires_at`. The user retains their paid premium access until the existing expiration date is reached.

### Handling Webhook Chaos

* **Idempotency:** `event_id` is the primary key on the `store_events` audit table. Duplicate payloads hit a unique constraint violation, returning a `200 OK` with zero side effects.
* **Out-of-Order & Late Events:** The `entitlements` table tracks `last_event_time_ms`. Incoming events are only applied if their timestamp is strictly greater than the baseline. Late events are logged in the audit table but safely ignored by the state machine.
* **Time Skew Protection:** `eventTimeMs` is used exclusively for ordering. Expiration dates are calculated via deterministic server logic (e.g., +30 days) to prevent delayed webhooks from granting incorrect premium durations.

---

## Carrier Polling (Concurrent Worker Design)

Multiple worker instances run the polling cron job simultaneously. To prevent them from DDOSing the carrier API or double-processing users, the system leverages Postgres row-level locking.

### The `SKIP LOCKED` Queue

Instead of a global advisory lock, workers grab distinct batches of users:

```sql
SELECT user_id FROM entitlements
WHERE source = 'CARRIER'
  AND (carrier_last_polled_at IS NULL
       OR carrier_last_polled_at < NOW() - INTERVAL '5 minutes')
LIMIT 100
FOR UPDATE SKIP LOCKED;

```

### The Three-Phase Transaction

Holding a database lock open while making network requests to a third-party API (may slow or hangs) led to database connection pool exhaustion. To avoid this, Workers execute a strict three-phase pattern:

1. **Claim (Fast DB TX):** Grab a batch with `SKIP LOCKED`, update `carrier_last_polled_at`, and `COMMIT`.
2. **Fetch (Network I/O):** Execute HTTP calls to the carrier API concurrently (e.g., limit concurrency to 20 sockets). No DB locks are held here.
3. **Resolve (Fast DB TX):** Open a new transaction to update the active/inactive status. We include an `AND source = 'CARRIER'` guard in this update query to ensure the user didn't switch to a Store plan during Phase 2.

---

## Marketplace Bulk Revoke

The marketplace pushes massive arrays of user IDs to be revoked.

* **Isolation:** The SQL `UPDATE` query mandates `WHERE source = 'MARKETPLACE'`. This guarantees that Store and Carrier users accidentally included in the partner's payload are completely unaffected.
* **Chunking:** To prevent memory bloat and query timeouts, the Fastify route slices payloads of any size into chunks of 1,000, executing the updates sequentially.

---

## Expiration Notification System

Only `STORE` users have deterministic expiration dates (Carrier and Marketplace are continuous until polled/revoked). The notification system requires an at-most-once delivery guarantee.

* **Idempotent Scheduling:** A `UNIQUE(user_id, type, for_expires_at)` constraint on the `notifications` table ensures a user cannot have duplicate notifications scheduled for the same expiration event.
* **Renewal Cleanup:** If a user renews, pending notifications are deleted and a new one is scheduled if the new expiry falls within 24 hours.

### Defense in Depth: The Sanity Join

To eliminate race conditions between a last-second renewal and the notification sender worker, the sender performs a validation join at the exact moment of dispatch:

```sql
SELECT n.* FROM notifications n
JOIN entitlements e ON e.user_id = n.user_id
WHERE n.scheduled_for <= NOW()
  AND n.sent_at IS NULL
  AND e.expires_at <= NOW() + INTERVAL '24 hours'
FOR UPDATE OF n SKIP LOCKED;

```

If a renewal pushed the `expires_at` date out 30 days right before the worker picked up the row, the join's 24-hour condition fails, safely skipping the false alarm.
