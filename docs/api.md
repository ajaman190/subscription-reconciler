# API Reference

Base URL: `http://localhost:3000`

---

## `GET /health`

```json
{ "status": "ok" }
```

---

## `POST /webhooks/store`

Ingests a subscription event from the in-app store.

**Request:**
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
| eventId | string | yes | Unique event ID, used for idempotency |
| userId | string | yes | User identifier |
| type | string | yes | One of: INITIAL_PURCHASE, RENEWAL, CANCELLATION, BILLING_ISSUE, EXPIRATION, UN_CANCELLATION |
| eventTimeMs | number | yes | Event timestamp in ms since epoch |
| productId | string | yes | Subscription product (e.g., `premium_monthly`) |

**Responses:**

All return `200`. The `status` field tells you what happened.

```json
{ "status": "processed", "userId": "u_42", "eventId": "evt_abc123" }
```
```json
{ "status": "duplicate", "userId": "u_42", "eventId": "evt_abc123" }
```
```json
{ "status": "ignored", "reason": "out_of_order", "userId": "u_42", "eventId": "evt_abc123" }
```

Validation errors return `400`:
```json
{ "error": "Bad Request", "message": "body must have required property 'eventId'" }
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

## `POST /webhooks/marketplace/revoke`

Revokes premium for marketplace-granted users. Only touches users whose source is currently `MARKETPLACE`.

**Request:**
```json
{
  "userIds": ["u_42", "u_91", "u_133"]
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| userIds | string[] | yes | Non-empty array of user IDs to revoke |

**Response (200):**
```json
{
  "revoked": ["u_42", "u_91"],
  "skipped": ["u_133"]
}
```

- `revoked`: marketplace entitlements that were deactivated
- `skipped`: users not found, or whose source wasn't MARKETPLACE

**Example:**
```bash
curl -X POST http://localhost:3000/webhooks/marketplace/revoke \
  -H "Content-Type: application/json" \
  -d '{ "userIds": ["u_42", "u_91", "u_133"] }'
```

---

## `GET /users/:id/entitlement`

Returns the current entitlement state for a user.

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
| active | boolean | Whether the user has premium right now |
| source | string | STORE, CARRIER, MARKETPLACE, or NONE |
| expiresAt | string \| null | ISO 8601 timestamp. Null for CARRIER/MARKETPLACE (no set expiry). |
| lastChangedAt | string \| null | When the state last changed |
| reason | string \| null | What caused the current state |

Unknown users return a default response instead of 404:
```json
{ "active": false, "source": "NONE", "expiresAt": null, "lastChangedAt": null, "reason": null }
```

**Example:**
```bash
curl http://localhost:3000/users/u_42/entitlement
```

---

## `GET /mock/carrier/plan?userId=:userId`

Simulates the carrier's plan status API. Responses are randomized.

| Param | Type | Required |
|-------|------|----------|
| userId | string | yes |

| Response | Probability | HTTP Status |
|----------|-------------|-------------|
| `{ "status": "active" }` | 85% | 200 |
| `{ "status": "inactive" }` | 10% | 200 |
| `{ "status": "api_error" }` | 5% | 500 |

**Example:**
```bash
curl http://localhost:3000/mock/carrier/plan?userId=u_42
```

---

## `GET /users/:id/timeline` (stretch)

Reconstructs the user's entitlement history from the audit log, ordered chronologically.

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
    }
  ]
}
```

`previousState` is null for the first entry (no prior state). `eventId` is null for carrier polls and marketplace revokes.

**Example:**
```bash
curl http://localhost:3000/users/u_42/timeline
```
