# Premium Entitlement Reconciler

> Submitted By:
> : Aman Kumar
> aman.kumar.iitkgpian@gmail.com
> [linkedin](https://www.linkedin.com/in/aman-kumar-iitkgp/)

A backend service that acts as the single source of truth for user premium subscriptions across three sales channels: 
- In-app Store
- Mobile Carrier 
- Third-party Marketplace

## Quick Start

```bash
docker compose up
```

This starts the Fastify service, PostgreSQL, runs migrations, and kicks off background workers (carrier poller + notification sender).

- **API:** http://localhost:3000
- **Health:** http://localhost:3000/health
- **Postman:** Import `postman_collection.json` to explore and test all endpoints interactively

### Running Tests

```bash
# Copy env file (only needed once: jest reads it via dotenv/config)
cp .env.example .env

# Start Postgres (if not already running)
docker compose up -d postgres

# Run the test suite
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

## Design Decisions

Detailed documentation in [`docs/`](docs/):
- [`docs/design.md`](docs/design.md): Architecture, source precedence, concurrency strategy
- [`docs/api.md`](docs/api.md): All endpoints with schemas and examples
- [`docs/schema.md`](docs/schema.md): Database tables with column rationale and index justification

Here's the brief of the key decisions:

**Source Precedence.** Each channel can only mutate entitlements it owns. The one exception is `INITIAL_PURCHASE`: it overrides any existing source because it represents an explicit new purchase. This prevents a delayed store event from accidentally cutting off someone's active carrier plan.

**Store Webhook Reliability.** The store delivers events at-least-once with no ordering guarantee. I handle this with `event_id` as a primary key (idempotency), a `last_event_time_ms` comparison (out-of-order rejection), and by recording all events regardless of whether they change state. The entire flow runs in a single transaction with `SELECT ... FOR UPDATE` on the entitlement row.

**Carrier Polling Concurrency.** Multiple workers use `SELECT ... FOR UPDATE SKIP LOCKED` to grab distinct batches of users. A three-phase transaction pattern keeps DB locks short: claim work (fast TX) → make HTTP calls (no locks held) → record results (fast TX with a `source = 'CARRIER'` guard to catch mid-poll ownership changes).

**Notification Defense-in-Depth.** Scheduling uses a `UNIQUE(user_id, type, for_expires_at)` constraint with `ON CONFLICT IGNORE` for the at-most-once guarantee. But I also added a sanity join in the sender worker: if a renewal pushed `expires_at` out right before the notification was picked up, the join's 24-hour check fails and the notification is silently skipped.

**Marketplace Chunking.** Large revoke payloads are chunked into batches of 1,000 to avoid query bloat. The `WHERE source = 'MARKETPLACE'` clause handles isolation.

## Tradeoffs

| Decision | Alternative | Why Went This Way |
|----------|------------|---------------------|
| `SKIP LOCKED` for carrier polling | Advisory lock (one worker at a time) | True parallelism: N workers process N batches simultaneously instead of N-1 sitting idle |
| Three-phase TX for carrier | Hold lock over HTTP calls | Prevents connection pool exhaustion if the carrier API is slow or hangs |
| `for_expires_at` in notification unique constraint | `UNIQUE(user_id, type)` | Allows re-notification after renewal (different expiration period) while preventing duplicates within the same period |
| Keep `source=MARKETPLACE` on revoke | Set `source=NONE` | Preserves entitlement origin: the read endpoint still shows where the subscription came from |
| Fastify over Express | Express is more widely known | Built-in JSON Schema validation, structured logging via Pino, better TypeScript support |
| Drizzle ORM over raw SQL | Raw `pg` client | Type-safe query builder + migration management via `drizzle-kit`, with `sql\`\`` escape hatch for `SKIP LOCKED` patterns that the query builder doesn't express |

## What I'd Change With Another Week

1. **Structured logging**: request IDs and correlation across the webhook > entitlement > notification flow, so you can trace a single event end to end
2. **Prometheus metrics**: webhook processing time, carrier poll duration, notification queue depth
3. **Dead letter queue** for notifications that repeatedly fail the sanity check instead of silently skipping them
4. **Event sourcing**: derive entitlement state entirely from the event log rather than maintaining mutable state
5. **Marketplace grant endpoint**: there is currently no inbound mechanism to grant marketplace entitlements, they can only be seeded or inserted manually; a `POST /webhooks/marketplace/grant` would close that gap

## Project Structure

```
src/
├── index.ts                    # Entry point: starts server + background workers
├── app.ts                      # Fastify app, plugin registration, route mounting
├── config.ts                   # Environment configuration
├── migrate.ts                  # Runs Drizzle migrations at startup
├── types.ts                    # TypeScript enums and interfaces
├── db/
│   ├── index.ts                # Drizzle client singleton (getDb / setDb / destroyDb)
│   └── schema.ts               # Table definitions (single source of truth for types)
├── routes/
│   ├── webhooks.ts             # POST /webhooks/store, POST /webhooks/marketplace/revoke
│   ├── users.ts                # GET /users/:id/entitlement, GET /users/:id/timeline
│   └── mock.ts                 # GET /mock/carrier/plan (randomized stub)
├── services/
│   ├── entitlement.ts          # Core CRUD with FOR UPDATE row locking
│   ├── store.ts                # Idempotency, ordering, source precedence, state machine
│   ├── carrier.ts              # HTTP polling + result processing with source guard
│   ├── marketplace.ts          # Chunked bulk revoke with source isolation
│   ├── notification.ts         # Scheduling, clearing, periodic expiration check
│   └── audit.ts                # State transition logging for audit trail
└── workers/
    ├── carrier-poller.ts       # SKIP LOCKED batches, 3-phase transaction pattern
    └── notification-sender.ts  # SKIP LOCKED sender with entitlement sanity join
```

## Testing

76 tests across 6 test suites, all running against a real PostgreSQL database (no mocking):

| Suite | Tests | Covers |
|-------|-------|--------|
| Store webhook | 22 | Idempotency, out-of-order, source precedence, state machine, full lifecycle, validation |
| Carrier polling | 14 | Active/inactive/error, SKIP LOCKED concurrency, source guard race condition, mock endpoint |
| Marketplace revoke | 9 | Source isolation, mixed batches, non-existent users, validation |
| Entitlement read | 6 | Response shape, unknown users, ISO timestamps, post-webhook state |
| Notifications | 20 | Scheduling window, dedup, renewal clearing, sender sanity check, concurrent SKIP LOCKED, periodic checker, webhook integration |
| Timeline (stretch) | 5 | Empty timeline, store event history, carrier poll transitions, marketplace revoke transitions, chronological ordering |
