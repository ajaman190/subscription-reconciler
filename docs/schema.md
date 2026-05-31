# Database Schema

PostgreSQL 16. All timestamps stored as `TIMESTAMPTZ` (timezone aware).

---

## Table: `entitlements`

Canonical entitlement state. One row per user.

```sql
CREATE TABLE entitlements (
  user_id         VARCHAR(255) PRIMARY KEY,
  active          BOOLEAN      NOT NULL DEFAULT false,
  source          VARCHAR(50)  NOT NULL DEFAULT 'NONE',
  expires_at      TIMESTAMPTZ,
  last_changed_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  reason          VARCHAR(50),
  last_event_time_ms BIGINT    DEFAULT 0,
  carrier_last_polled_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `user_id` | Natural primary key. Users are identified by string IDs (e.g., `u_42`). |
| `active` | Whether the user currently has premium access. |
| `source` | Which channel owns this entitlement: `STORE`, `CARRIER`, `MARKETPLACE`, or `NONE`. Determines which channel is allowed to mutate this record. |
| `expires_at` | When premium access expires. Only meaningful for `STORE` users (deterministic 30-day periods). `NULL` for `CARRIER` and `MARKETPLACE` (continuous until revoked/inactive). |
| `last_changed_at` | Server-side timestamp of the most recent state mutation. Used in the read endpoint response. |
| `reason` | The event or action that caused the current state (e.g., `RENEWAL`, `CARRIER_INACTIVE`, `MARKETPLACE_REVOKED`). |
| `last_event_time_ms` | The `eventTimeMs` from the most recently applied store webhook. Used strictly for out-of-order resolution — incoming store events are only applied if their `eventTimeMs` exceeds this value. Defaults to 0 (accepts any first event). |
| `carrier_last_polled_at` | When this user was last polled by the carrier worker. The SKIP LOCKED polling query selects users where this is NULL or older than 5 minutes, ensuring each user is polled at most once per interval even with multiple workers. |
| `created_at` / `updated_at` | Standard audit timestamps. |

### Indexes

```sql
-- Carrier polling: find CARRIER users due for polling
CREATE INDEX idx_entitlements_carrier_poll
  ON entitlements (source, carrier_last_polled_at)
  WHERE source = 'CARRIER';

-- Notification scheduling: find active entitlements approaching expiration
CREATE INDEX idx_entitlements_expiring
  ON entitlements (expires_at)
  WHERE active = true AND expires_at IS NOT NULL;
```

**Why partial indexes:** The carrier poll index only needs CARRIER rows (typically a fraction of all users). The expiration index only needs active rows with a defined expiry. Partial indexes are smaller and faster to scan.

---

## Table: `store_events`

Records every store webhook received. Serves two purposes:
1. **Idempotency** — duplicate `event_id` is rejected via PRIMARY KEY conflict
2. **Audit trail** — all events are recorded regardless of whether they changed entitlement state

```sql
CREATE TABLE store_events (
  event_id     VARCHAR(255) PRIMARY KEY,
  user_id      VARCHAR(255) NOT NULL,
  type         VARCHAR(50)  NOT NULL,
  event_time_ms BIGINT      NOT NULL,
  product_id   VARCHAR(255),
  processed_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `event_id` | Natural dedup key from the webhook payload. INSERT fails with 23505 on duplicate, which the service catches to return 200 OK. |
| `user_id` | Which user this event belongs to. Indexed for timeline/audit queries. |
| `type` | The event type (INITIAL_PURCHASE, RENEWAL, etc.). |
| `event_time_ms` | Timestamp from the webhook payload (milliseconds since epoch). Used for out-of-order resolution. |
| `product_id` | Subscription product identifier (e.g., `premium_monthly`). |
| `processed_at` | Server-side ingestion time. Distinct from `event_time_ms` — the event may have occurred hours or days before arrival. |

### Indexes

```sql
CREATE INDEX idx_store_events_user_id ON store_events (user_id);
```

---

## Table: `notifications`

Tracks expiration notifications. Each row represents a "your premium expires soon" alert.

```sql
CREATE TABLE notifications (
  id             SERIAL       PRIMARY KEY,
  user_id        VARCHAR(255) NOT NULL,
  type           VARCHAR(50)  NOT NULL DEFAULT 'PREMIUM_EXPIRES_SOON',
  scheduled_for  TIMESTAMPTZ  NOT NULL,
  sent_at        TIMESTAMPTZ,
  for_expires_at TIMESTAMPTZ  NOT NULL,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `id` | Auto-incrementing surrogate key. |
| `user_id` | Which user receives this notification. |
| `type` | Notification type. Currently only `PREMIUM_EXPIRES_SOON`. Extensible for future notification types. |
| `scheduled_for` | When this notification should be sent. The sender worker picks up rows where `scheduled_for <= NOW()`. |
| `sent_at` | NULL means pending. Non-NULL means sent. The sender sets this to the current time when dispatching. |
| `for_expires_at` | Which expiration period this notification is for. Prevents duplicate notifications: if a user's subscription is renewed (new `expires_at`), a new notification with a different `for_expires_at` can be scheduled without violating the unique constraint. |
| `created_at` | When the notification was scheduled. |

### Constraints & Indexes

```sql
-- At-most-once guarantee: one notification per user per expiration period
ALTER TABLE notifications
  ADD CONSTRAINT uq_notifications_user_type_expires
  UNIQUE (user_id, type, for_expires_at);

-- Sender worker: find pending notifications that are due
CREATE INDEX idx_notifications_pending
  ON notifications (scheduled_for)
  WHERE sent_at IS NULL;
```

**Why `for_expires_at` in the unique constraint:** A simple `UNIQUE(user_id, type)` would prevent sending a new notification after renewal. Including `for_expires_at` allows one notification per expiration period while still preventing duplicates within the same period.

---

## Table: `audit_log`

*Created in core migrations, populated in stretch work.*

Records every entitlement state transition for reconstructing user history.

```sql
CREATE TABLE audit_log (
  id              SERIAL       PRIMARY KEY,
  user_id         VARCHAR(255) NOT NULL,
  event_id        VARCHAR(255),
  source          VARCHAR(50)  NOT NULL,
  previous_state  JSONB,
  next_state      JSONB        NOT NULL,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
```

### Column Rationale

| Column | Purpose |
|--------|---------|
| `id` | Auto-incrementing surrogate key. |
| `user_id` | Which user's entitlement changed. |
| `event_id` | The triggering event ID, if available. NULL for carrier polls and marketplace revokes (they have no event IDs). |
| `source` | Which channel triggered the transition (STORE, CARRIER, MARKETPLACE). |
| `previous_state` | JSONB snapshot of `{active, source, reason, expiresAt}` before the change. NULL for first-time entitlement creation. |
| `next_state` | JSONB snapshot of the state after the change. |
| `created_at` | When the transition occurred. |

### Indexes

```sql
-- Timeline queries: all transitions for a user, ordered chronologically
CREATE INDEX idx_audit_log_user_timeline
  ON audit_log (user_id, created_at);
```

**Why JSONB for state:** Captures the full entitlement snapshot without coupling the audit schema to the entitlement table's column structure. If new fields are added to entitlements, the audit log captures them automatically without migration.
