# System Design

## Overview

The reconciler is the single source of truth for whether a user has premium access. Three sales channels can independently grant or revoke it, so the core challenge is making sure they don't step on each other.

| Channel | Integration | Behaviour |
| --- | --- | --- |
| **In-app Store** | Pushes webhooks | At-least-once delivery, no ordering, events may arrive days late |
| **Mobile Carrier** | Polled API | Every 5 minutes, multiple worker instances may run concurrently |
| **Marketplace** | Bulk webhook | Sends an array of user IDs once a month to revoke access |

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

Each user has at most one entitlement record, owned by exactly one source (`STORE`, `CARRIER`, `MARKETPLACE`, or `NONE`).

The core rule is simple: **a channel can only mutate a user's entitlement if it currently owns it.** A delayed store CANCELLATION shouldn't be able to kill someone's active carrier plan.

The one exception is `INITIAL_PURCHASE` from the store. If a user explicitly buys a new subscription, that overrides whatever source they had before. It's an intentional action, not a stale event.

| Current Source | Incoming Event | Outcome |
| --- | --- | --- |
| CARRIER | STORE: CANCELLATION | Ignored. Event logged for audit, state stays unchanged. |
| CARRIER | STORE: INITIAL_PURCHASE | Applied. User explicitly bought a new sub, so ownership transfers to STORE. |
| MARKETPLACE | STORE: RENEWAL | Ignored. Renewals don't trigger ownership changes. |

---

## Store Event State Machine

The store webhook is noisy: at-least-once delivery, no ordering, events can arrive days late. The system needs to handle all of that without corrupting state.

| Event Type | active | reason | expiresAt |
| --- | --- | --- | --- |
| INITIAL_PURCHASE | true | INITIAL_PURCHASE | `eventTime + 30 days` |
| RENEWAL | true | RENEWAL | `eventTime + 30 days` |
| CANCELLATION | true | CANCELLATION | **unchanged** |
| BILLING_ISSUE | true | BILLING_ISSUE | **unchanged** |
| EXPIRATION | false | EXPIRATION | set to event time |
| UN_CANCELLATION | true | UN_CANCELLATION | `eventTime + 30 days` |

Note: `CANCELLATION` and `BILLING_ISSUE` do not touch `expires_at`. The user already paid for the current period, so they keep access until it runs out.

### Handling the chaos

**Idempotency:** `event_id` is the primary key on `store_events`. If the same event arrives twice, the INSERT uses `ON CONFLICT DO NOTHING` and returns zero rows. The zero-row result is detected and the handler returns `200 OK` immediately with zero side effects — no error to catch, no state change.

**Out-of-order and late events:** The `entitlements` table tracks `last_event_time_ms`. An incoming event is only applied if its timestamp is strictly greater. If a 3-day-old event shows up after a newer one was already processed, it gets recorded in `store_events` (for audit) but doesn't touch the entitlement.

**Time skew:** `eventTimeMs` is only used for ordering, never for computing business logic dates. Expiration is always `eventTimeMs + 30 days`, which is deterministic regardless of when the event actually arrives.

---

## Carrier Polling

Multiple worker instances run concurrently. The two problems to solve: don't poll the same user twice in a 5-minute window, and don't hold DB locks while waiting on a third-party HTTP response.

### SKIP LOCKED instead of advisory locks

A global advisory lock would mean only one worker runs at a time while the rest sit idle. Instead, each worker grabs a distinct batch using row-level locks:

```sql
SELECT user_id FROM entitlements
WHERE source = 'CARRIER'
  AND (carrier_last_polled_at IS NULL
       OR carrier_last_polled_at < NOW() - INTERVAL '5 minutes')
LIMIT 100
FOR UPDATE SKIP LOCKED;
```

Three workers can process three different batches of 100 users simultaneously.

### Three-phase transaction

Holding a DB lock open during an HTTP call to the carrier API is asking for trouble. If the carrier is slow or down, we're holding row locks for seconds or minutes, which can exhaust the connection pool. So I split the work into three phases:

1. **Claim (fast TX).** Grab a batch with `SKIP LOCKED`, stamp `carrier_last_polled_at`, commit. Lock held for ~1ms.
2. **Fetch (no locks).** Make the HTTP calls concurrently, capped at 20 at a time. No database connections or locks are held.
3. **Resolve (fast TX).** Update each user's active/inactive status. The UPDATE includes `AND source = 'CARRIER'` so if a store `INITIAL_PURCHASE` changed the user's source during Phase 2, this quietly matches zero rows instead of overwriting it.

---

## Marketplace Bulk Revoke

Straightforward, but two things matter:

**Isolation:** The UPDATE query includes `WHERE source = 'MARKETPLACE'`. If the marketplace partner accidentally includes a store or carrier user in their payload, nothing happens to them.

**Chunking:** The monthly payload could be large. Rather than sending one UPDATE with thousands of IDs (which would bloat PG memory and hold locks too long), the service slices the array into batches of 1000 and runs them sequentially.

---

## Expiration Notification System

Only store users have a known expiration date (carrier and marketplace subscriptions are continuous until polled or revoked). So expiring-soon notifications are scoped to store users only.

### At-most-once guarantee

The `notifications` table has a `UNIQUE(user_id, type, for_expires_at)` constraint. If something tries to schedule a duplicate notification for the same expiration period, `ON CONFLICT IGNORE` silently drops it. The `for_expires_at` column is what makes this work: after a renewal the expiry date changes, so a new notification for the new period is allowed while the old one can't be duplicated.

### Renewal cleanup

When a RENEWAL or UN_CANCELLATION comes in, the service deletes any pending (unsent) notifications for that user before scheduling a new one for the updated expiry. This prevents stale "expires soon" messages from going out after a successful renewal.

### The sanity join

There's a race condition I wanted to close: what if a user renews at the exact moment the sender worker picks up their notification? The renewal transaction deletes the pending notification, but the sender might have already grabbed it with `SKIP LOCKED`.

To handle this, the sender query JOINs against the `entitlements` table and checks that `expires_at` is still within 24 hours:

```sql
SELECT n.* FROM notifications n
JOIN entitlements e ON e.user_id = n.user_id
WHERE n.scheduled_for <= NOW()
  AND n.sent_at IS NULL
  AND e.active = true
  AND e.expires_at <= NOW() + INTERVAL '24 hours'
FOR UPDATE OF n SKIP LOCKED;
```

If the renewal pushed `expires_at` out to 30 days from now, the 24-hour condition fails and the notification is quietly skipped.
