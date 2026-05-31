# API Specification

Base URL: `http://localhost:3000`

---

## Health Check

### `GET /health`

Returns service health status.

**Response:**
```json
{ "status": "ok" }
```

---

## Store Webhook

### `POST /webhooks/store`

Ingests a subscription event from the in-app store.

**Request Body:**
```json
{
  "eventId": "evt_abc123",
  "userId": "u_42",
  "type": "INITIAL_PURCHASE",
  "eventTimeMs": 1716700000000,
  "productId": "premium_monthly"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| eventId | string | yes | Unique event identifier for idempotency |
| userId | string | yes | User identifier |
| type | string | yes | One of: INITIAL_PURCHASE, RENEWAL, CANCELLATION, BILLING_ISSUE, EXPIRATION, UN_CANCELLATION |
| eventTimeMs | number | yes | Event timestamp in milliseconds since epoch |
| productId | string | yes | Subscription product identifier |

**Response (200 — processed or duplicate):**
```json
{
  "status": "processed",
  "userId": "u_42",
  "eventId": "evt_abc123"
}
```

**Response (200 — duplicate):**
```json
{
  "status": "duplicate",
  "userId": "u_42",
  "eventId": "evt_abc123"
}
```

**Response (200 — out of order / ignored):**
```json
{
  "status": "ignored",
  "reason": "out_of_order",
  "userId": "u_42",
  "eventId": "evt_abc123"
}
```

**Response (400 — validation error):**
```json
{
  "error": "Bad Request",
  "message": "body must have required property 'eventId'"
}
```

**Example:**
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

---

## Marketplace Bulk Revoke

### `POST /webhooks/marketplace/revoke`

Revokes premium access for a list of marketplace-granted users. Only affects users whose current source is `MARKETPLACE`.

**Request Body:**
```json
{
  "userIds": ["u_42", "u_91", "u_133"]
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| userIds | string[] | yes | Array of user IDs to revoke (non-empty) |

**Response (200):**
```json
{
  "revoked": ["u_42", "u_91"],
  "skipped": ["u_133"]
}
```

`revoked` — users whose marketplace entitlement was deactivated.
`skipped` — users who were not found or whose source was not MARKETPLACE.

**Response (400):**
```json
{
  "error": "Bad Request",
  "message": "body must have required property 'userIds'"
}
```

**Example:**
```bash
curl -X POST http://localhost:3000/webhooks/marketplace/revoke \
  -H "Content-Type: application/json" \
  -d '{ "userIds": ["u_42", "u_91", "u_133"] }'
```

---

## Entitlement Read

### `GET /users/:id/entitlement`

Returns the canonical current entitlement state for a user.

**Response (200):**
```json
{
  "active": true,
  "source": "STORE",
  "expiresAt": "2026-06-10T00:00:00.000Z",
  "lastChangedAt": "2026-05-20T11:23:00.000Z",
  "reason": "RENEWAL"
}
```

| Field | Type | Description |
|-------|------|-------------|
| active | boolean | Whether the user currently has premium access |
| source | string | STORE, CARRIER, MARKETPLACE, or NONE |
| expiresAt | string \| null | ISO 8601 expiration timestamp. Null for CARRIER/MARKETPLACE users. |
| lastChangedAt | string \| null | ISO 8601 timestamp of last state change |
| reason | string \| null | Reason for the current state |

For unknown users, returns a default NONE entitlement:
```json
{
  "active": false,
  "source": "NONE",
  "expiresAt": null,
  "lastChangedAt": null,
  "reason": null
}
```

**Example:**
```bash
curl http://localhost:3000/users/u_42/entitlement
```

---

## Mock Carrier Endpoint

### `GET /mock/carrier/plan?userId=:userId`

Simulates the carrier's plan status API. Responses are randomized.

**Query Parameters:**

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| userId | string | yes | User identifier |

**Response (200 — 85% probability):**
```json
{ "status": "active" }
```

**Response (200 — 10% probability):**
```json
{ "status": "inactive" }
```

**Response (500 — 5% probability):**
```json
{ "status": "api_error" }
```

**Example:**
```bash
curl http://localhost:3000/mock/carrier/plan?userId=u_42
```

---

## Timeline (Stretch)

### `GET /users/:id/timeline`

Returns the reconstructed history of entitlement state changes from the audit log.

**Response (200):**
```json
{
  "userId": "u_42",
  "timeline": [
    {
      "timestamp": "2026-05-01T10:00:00.000Z",
      "eventId": "evt_001",
      "source": "STORE",
      "previousState": null,
      "nextState": {
        "active": true,
        "source": "STORE",
        "reason": "INITIAL_PURCHASE",
        "expiresAt": "2026-05-31T10:00:00.000Z"
      }
    },
    {
      "timestamp": "2026-05-20T11:23:00.000Z",
      "eventId": "evt_002",
      "source": "STORE",
      "previousState": {
        "active": true,
        "source": "STORE",
        "reason": "INITIAL_PURCHASE",
        "expiresAt": "2026-05-31T10:00:00.000Z"
      },
      "nextState": {
        "active": true,
        "source": "STORE",
        "reason": "RENEWAL",
        "expiresAt": "2026-06-19T11:23:00.000Z"
      }
    }
  ]
}
```

**Example:**
```bash
curl http://localhost:3000/users/u_42/timeline
```
