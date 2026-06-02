# Premium Entitlement Reconciler

A single backend service that maintains canonical truth for user premium subscriptions across three independent sales channels: **In-app Store**, **Mobile Carrier**, and **Third-party Marketplace**.

## Quick Start

```bash
docker compose up
```

This boots the Fastify service, PostgreSQL, runs migrations, seeds sample data, and starts background workers (carrier poller + notification sender).

- **API:** http://localhost:3000
- **Health:** http://localhost:3000/health
- **Postman:** Import `postman_collection.json` to explore and test all endpoints interactively

### Running Tests

```bash
# Start Postgres (if not already running)
docker compose up -d postgres

# Run the test suite (69 tests)
npm test
```

### Local Development

```bash
cp .env.example .env
docker compose up -d postgres
npm install
npm run migrate
npm run seed
npm run dev
```

## API Reference

### Store Webhook

```bash
curl -X POST http://localhost:3000/webhooks/store \
  -H "Content-Type: application/json" \
  -d '{
    "eventId": "evt_001",
    "userId": "u_42",
    "type": "INITIAL_PURCHASE",
    "eventTimeMs": 1716700000000,
    "productId": "premium_monthly"
  }'
```

Event types: `INITIAL_PURCHASE`, `RENEWAL`, `CANCELLATION`, `BILLING_ISSUE`, `EXPIRATION`, `UN_CANCELLATION`

### Marketplace Bulk Revoke

```bash
curl -X POST http://localhost:3000/webhooks/marketplace/revoke \
  -H "Content-Type: application/json" \
  -d '{"userIds": ["u_marketplace_active"]}'
```

Only revokes users whose current source is `MARKETPLACE`. Store and Carrier users are unaffected.

### Entitlement Read

```bash
curl http://localhost:3000/users/u_store_active/entitlement
```

```json
{
  "active": true,
  "source": "STORE",
  "expiresAt": "2026-06-17T...",
  "lastChangedAt": "2026-05-30T...",
  "reason": "RENEWAL"
}
```

### Mock Carrier Endpoint

```bash
curl http://localhost:3000/mock/carrier/plan?userId=u_carrier_1
```

Returns randomized responses: `active` (85%), `inactive` (10%), `api_error` (5%).

Full API documentation with request/response schemas: [`docs/api.md`](docs/api.md)

## Design Decisions

Detailed design documentation lives in [`docs/`](docs/):
- [`docs/design.md`](docs/design.md): Architecture, source precedence, concurrency, transaction boundaries
- [`docs/api.md`](docs/api.md): All endpoints with JSON schemas and examples
- [`docs/schema.md`](docs/schema.md): Database tables with column rationale and index justification

### Key Decisions Summary

**Source Precedence:** Each channel can only mutate entitlements it owns. The one exception is `INITIAL_PURCHASE`, which overrides any existing source, it represents an explicit new purchase. This prevents delayed/stale events from one channel corrupting another channel's active subscription.

**Store Webhook Reliability:** Events are at-least-once with no ordering guarantee. I handle this with `event_id` as a primary key (idempotency), `last_event_time_ms` comparison (out-of-order rejection) and recording all events regardless of whether they change state (audit trail). The entire flow runs in a single transaction with `SELECT ... FOR UPDATE` on the entitlement row.

**Carrier Polling Concurrency:** Multiple workers use `SELECT ... FOR UPDATE SKIP LOCKED` to grab distinct batches of users. A three-phase transaction pattern separates DB locks from HTTP calls: claim work (fast TX) → make HTTP calls (no locks) → record results (fast TX with `source = 'CARRIER'` guard).

**Notification Defense-in-Depth:** Scheduling uses `UNIQUE(user_id, type, for_expires_at)` with `ON CONFLICT IGNORE` for at-most-once. The sender worker performs a sanity join against the entitlements table, if a renewal pushed `expires_at` out, the notification is silently skipped. Renewals also proactively clear pending notifications.

**Marketplace Chunking:** Large revoke payloads are chunked into batches of 1,000 to prevent query bloat. The `WHERE source = 'MARKETPLACE'` clause ensures complete isolation.

## Tradeoffs

| Decision | Alternative | Why This Way |
|----------|------------|--------------|
| `SKIP LOCKED` for carrier polling | Advisory lock (one worker at a time) | True parallelism, it allow N workers process N batches simultaneously instead of N-1 sitting idle |
| Three-phase TX for carrier | Hold lock over HTTP calls | Prevents connection pool exhaustion if carrier API is slow |
| `for_expires_at` in notification unique constraint | `UNIQUE(user_id, type)` | Allows re-notification after renewal (different expiration period) while preventing duplicates within the same period |
| Keep `source=MARKETPLACE` on revoke | Set `source=NONE` | Preserves entitlement origin, the read endpoint shows where the subscription came from |
| Fastify over Express | Express is more widely known | Built-in JSON Schema validation, structured logging via Pino, better TypeScript support |
| Knex over raw SQL | Raw `pg` client | Migration management + query builder while still showing SQL knowledge via raw queries for SKIP LOCKED |

## What I'd Change With Another Week

1. **Request validation middleware**: Use Zod for runtime type narrowing beyond JSON Schema
2. **Structured logging**: Add request IDs, correlation across webhook → entitlement → notification flows
3. **Metrics**: Prometheus counters for webhook processing time, carrier poll duration, notification queue depth
4. **Rate limiting**: Protect webhook endpoints from abuse
5. **Pagination**: Carrier polling should page through users rather than loading all at once for very large user bases
6. **Graceful shutdown**: Handle SIGTERM, drain in-flight requests, release advisory locks, stop workers cleanly
7. **CI pipeline**: GitHub Actions for lint, test, build on every push
8. **API versioning**: Version the webhook contracts for backward compatibility
9. **Dead letter queue**: Notifications that repeatedly fail the sanity check should be moved to a DLQ for investigation
10. **Event sourcing**: Derive entitlement state entirely from the event log rather than maintaining mutable state

## Project Structure

```
src/
├── index.ts                    # Entry point: starts server + background workers
├── app.ts                      # Fastify app, plugin registration, route mounting
├── config.ts                   # Environment configuration
├── db.ts                       # Knex connection with BIGINT type parser
├── types.ts                    # TypeScript enums and interfaces
├── routes/
│   ├── webhooks.ts             # POST /webhooks/store, POST /webhooks/marketplace/revoke
│   ├── users.ts                # GET /users/:id/entitlement
│   └── mock.ts                 # GET /mock/carrier/plan (randomized stub)
├── services/
│   ├── entitlement.ts          # Core CRUD with FOR UPDATE row locking
│   ├── store.ts                # Idempotency, ordering, source precedence, state machine
│   ├── carrier.ts              # HTTP polling + result processing with source guard
│   ├── marketplace.ts          # Chunked bulk revoke with source isolation
│   └── notification.ts         # Scheduling, clearing, periodic expiration check
└── workers/
    ├── carrier-poller.ts       # SKIP LOCKED batches, 3-phase transaction pattern
    └── notification-sender.ts  # SKIP LOCKED sender with entitlement sanity join
```

## Testing

69 tests across 5 test suites, running against a real PostgreSQL database (no mocking):

| Suite | Tests | Covers |
|-------|-------|--------|
| Store webhook | 20 | Idempotency, out-of-order, source precedence, state machine, full lifecycle, validation |
| Carrier polling | 14 | Active/inactive/error, SKIP LOCKED concurrency, source guard race condition, mock endpoint |
| Marketplace revoke | 9 | Source isolation, mixed batches, non-existent users, validation |
| Entitlement read | 6 | Response shape, unknown users, ISO timestamps, post-webhook state |
| Notifications | 20 | Scheduling window, dedup, renewal clearing, sender sanity check, concurrent SKIP LOCKED, periodic checker, webhook integration |
