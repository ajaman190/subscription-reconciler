# Database Schema

PostgreSQL 16. All timestamps stored as `TIMESTAMPTZ` (timezone aware).

---

## Table: `entitlements`

One row per user. This is the canonical state. every read and every mutation goes through this table.

```sql
CREATE TABLE entitlements (
  user_id                TEXT        PRIMARY KEY,
  active                 BOOLEAN     NOT NULL DEFAULT false,
  source                 TEXT        NOT NULL DEFAULT 'NONE',
  expires_at             TIMESTAMPTZ,
  last_changed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason                 TEXT,
  last_event_time_ms     BIGINT      NOT NULL DEFAULT 0,
  carrier_last_polled_at TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `user_id` | Natural primary key. Users are identified by string IDs (e.g., `u_42`). |
| `active` | Whether the user currently has premium access. |
| `source` | Which channel owns this entitlement: `STORE`, `CARRIER`, `MARKETPLACE`, or `NONE`. Also controls which channel is allowed to mutate it (see source precedence in design.md). |
| `expires_at` | When premium access expires. Only meaningful for `STORE` users (they have deterministic 30-day periods). `NULL` for `CARRIER` and `MARKETPLACE` since those are continuous until polled/revoked. |
| `last_changed_at` | Server-side timestamp of the most recent state mutation. Returned in the entitlement read response. |
| `reason` | What caused the current state. e.g., `RENEWAL`, `CARRIER_INACTIVE`, `MARKETPLACE_REVOKED`. Useful for debugging and for the read endpoint. |
| `last_event_time_ms` | The `eventTimeMs` from the most recently applied store webhook. Used strictly for out-of-order resolution. incoming store events are only applied if their `eventTimeMs` exceeds this value. Defaults to 0 so the first event is always accepted. |
| `carrier_last_polled_at` | When this user was last polled by the carrier worker. The polling query uses `SKIP LOCKED` and selects users where this is NULL or older than 5 minutes, which naturally prevents double-polling across concurrent workers. |
| `created_at` / `updated_at` | Standard audit timestamps. |

### Indexes

```sql
CREATE INDEX idx_entitlements_carrier_poll
  ON entitlements (source, carrier_last_polled_at)
  WHERE source = 'CARRIER';

CREATE INDEX idx_entitlements_expiring
  ON entitlements (expires_at)
  WHERE active = true AND expires_at IS NOT NULL;
```

Both are partial indexes. The carrier poll index only includes `CARRIER` rows (typically a small fraction of all users). The expiration index only includes active rows with a set expiry. Keeping them partial means they stay small and fast to scan.

---

## Table: `store_events`

Every store webhook that hits the service gets recorded here, regardless of whether it actually changed the entitlement. This gives us two things:

1. **Idempotency**. duplicate `event_id` is rejected via the PRIMARY KEY constraint
2. **Audit trail**. even out-of-order or ignored events are preserved

```sql
CREATE TABLE store_events (
  event_id      TEXT        PRIMARY KEY,
  user_id       TEXT        NOT NULL,
  type          TEXT        NOT NULL,
  event_time_ms BIGINT      NOT NULL,
  product_id    TEXT,
  processed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `event_id` | Natural dedup key from the webhook payload. On duplicate, INSERT fails with error code 23505. the service catches this and returns 200 OK. |
| `user_id` | Which user this event is for. Indexed for timeline queries. |
| `type` | Event type (INITIAL_PURCHASE, RENEWAL, etc.). |
| `event_time_ms` | Timestamp from the webhook payload, in milliseconds since epoch. Used for out-of-order resolution against `entitlements.last_event_time_ms`. |
| `product_id` | Subscription product identifier (e.g., `premium_monthly`). |
| `processed_at` | When our server received the event. Distinct from `event_time_ms`. a late event might have `event_time_ms` from 3 days ago but `processed_at` of right now. |

### Indexes

```sql
CREATE INDEX idx_store_events_user_id ON store_events (user_id);
```

---

## Table: `notifications`

Each row represents a scheduled "your premium expires soon" notification.

```sql
CREATE TABLE notifications (
  id             SERIAL      PRIMARY KEY,
  user_id        TEXT        NOT NULL,
  type           TEXT        NOT NULL DEFAULT 'PREMIUM_EXPIRES_SOON',
  scheduled_for  TIMESTAMPTZ NOT NULL,
  sent_at        TIMESTAMPTZ,
  for_expires_at TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `id` | Auto-incrementing surrogate key. |
| `user_id` | Who gets the notification. |
| `type` | Currently just `PREMIUM_EXPIRES_SOON`. Keeping it as a column makes it easy to add other notification types later without schema changes. |
| `scheduled_for` | When to send it. The sender worker picks up rows where `scheduled_for <= NOW()`. |
| `sent_at` | NULL = pending, non-NULL = sent. The sender stamps this when it dispatches. |
| `for_expires_at` | Which expiration this notification is tied to. This is what makes the unique constraint work correctly across renewals (see below). |
| `created_at` | When the notification was scheduled. |

### Constraints & Indexes

```sql
ALTER TABLE notifications
  ADD CONSTRAINT uq_notifications_user_type_expires
  UNIQUE (user_id, type, for_expires_at);

CREATE INDEX idx_notifications_pending
  ON notifications (scheduled_for)
  WHERE sent_at IS NULL;
```

Why `for_expires_at` in the unique constraint: a simpler `UNIQUE(user_id, type)` would block re-notification after renewal. Say a user's subscription expires June 10, they get notified, then they renew. now they expire July 10. With just `UNIQUE(user_id, type)`, the July notification would be rejected as a duplicate. Including `for_expires_at` scopes the uniqueness to each expiration period.

---

## Table: `audit_log`

Captures every entitlement state transition so we can reconstruct a user's subscription history.

```sql
CREATE TABLE audit_log (
  id             SERIAL      PRIMARY KEY,
  user_id        TEXT        NOT NULL,
  event_id       TEXT,
  source         TEXT        NOT NULL,
  previous_state JSONB,
  next_state     JSONB       NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `id` | Auto-incrementing surrogate key. |
| `user_id` | Whose entitlement changed. |
| `event_id` | The triggering event ID when available. NULL for carrier polls and marketplace revokes since those don't have webhook event IDs. |
| `source` | Which channel triggered the change (STORE, CARRIER, MARKETPLACE). |
| `previous_state` | JSONB snapshot of `{active, source, reason, expiresAt}` before the change. NULL when the entitlement is being created for the first time. |
| `next_state` | JSONB snapshot of the state after the change. |
| `created_at` | When the transition happened. |

### Indexes

```sql
CREATE INDEX idx_audit_log_user_timeline
  ON audit_log (user_id, created_at);
```

I went with JSONB for the state snapshots instead of individual columns. It captures the full entitlement shape without coupling the audit table to the entitlement schema. if we add new fields to entitlements later, the audit log picks them up automatically without a migration.
