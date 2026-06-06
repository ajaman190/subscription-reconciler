import {
  setupTestEnvironment,
  teardownTestEnvironment,
  cleanDb,
  getTestApp,
  getTestDb,
  createEntitlement,
  entitlements,
  storeEvents,
  eq,
  rawSql,
} from './helpers';

beforeAll(async () => {
  await setupTestEnvironment();
});

afterAll(async () => {
  await teardownTestEnvironment();
});

beforeEach(async () => {
  await cleanDb();
});

function storePayload(overrides: Record<string, unknown> = {}) {
  return {
    eventId: 'evt_001',
    userId: 'u_42',
    type: 'INITIAL_PURCHASE',
    eventTimeMs: 1716700000000,
    productId: 'premium_monthly',
    ...overrides,
  };
}

async function postStoreWebhook(payload: Record<string, unknown>) {
  return getTestApp().inject({
    method: 'POST',
    url: '/webhooks/store',
    payload,
  });
}

async function getEntitlementRow(userId: string) {
  return getTestDb().select().from(entitlements).where(eq(entitlements.userId, userId)).limit(1).then(r => r[0]);
}

async function getStoreEventCount() {
  const result = await getTestDb().select({ count: rawSql`count(*)` }).from(storeEvents);
  return Number(result[0].count);
}

// --- Happy Path ---

describe('happy path', () => {
  it('creates an active entitlement on INITIAL_PURCHASE', async () => {
    const res = await postStoreWebhook(storePayload());

    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('processed');

    const ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(true);
    expect(ent.source).toBe('STORE');
    expect(ent.reason).toBe('INITIAL_PURCHASE');
    expect(ent.lastEventTimeMs).toBe(1716700000000);
    expect(ent.expiresAt).not.toBeNull();
  });

  it('sets expiresAt to approximately 30 days from eventTimeMs', async () => {
    const eventTimeMs = 1716700000000;
    await postStoreWebhook(storePayload({ eventTimeMs }));

    const ent = await getEntitlementRow('u_42');
    const expectedExpiry = eventTimeMs + 30 * 24 * 60 * 60 * 1000;
    expect(new Date(ent.expiresAt!).getTime()).toBe(expectedExpiry);
  });
});

// --- Idempotency ---

describe('idempotency', () => {
  it('returns duplicate for the same eventId', async () => {
    await postStoreWebhook(storePayload());
    const res = await postStoreWebhook(storePayload());

    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('duplicate');
  });

  it('does not change entitlement state on duplicate', async () => {
    await postStoreWebhook(storePayload());
    const entBefore = await getEntitlementRow('u_42');

    await postStoreWebhook(storePayload());
    const entAfter = await getEntitlementRow('u_42');

    expect(entAfter.reason).toBe(entBefore.reason);
    expect(entAfter.lastEventTimeMs).toBe(entBefore.lastEventTimeMs);
  });

  it('records only one store_events row for duplicate', async () => {
    await postStoreWebhook(storePayload());
    await postStoreWebhook(storePayload());

    expect(await getStoreEventCount()).toBe(1);
  });
});

// --- Out-of-Order Events ---

describe('out-of-order events', () => {
  it('ignores an older event that arrives after a newer one', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_new', eventTimeMs: 2000000000000, type: 'RENEWAL' }),
    );
    const res = await postStoreWebhook(
      storePayload({ eventId: 'evt_old', eventTimeMs: 1000000000000, type: 'INITIAL_PURCHASE' }),
    );

    expect(res.json().status).toBe('ignored');
    expect(res.json().reason).toBe('out_of_order');

    const ent = await getEntitlementRow('u_42');
    expect(ent.reason).toBe('RENEWAL');
    expect(ent.lastEventTimeMs).toBe(2000000000000);
  });

  it('records the out-of-order event in store_events for audit', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_new', eventTimeMs: 2000000000000 }),
    );
    await postStoreWebhook(
      storePayload({ eventId: 'evt_old', eventTimeMs: 1000000000000 }),
    );

    expect(await getStoreEventCount()).toBe(2);
  });

  it('ignores an event with equal eventTimeMs', async () => {
    const ts = 1716700000000;
    await postStoreWebhook(storePayload({ eventId: 'evt_1', eventTimeMs: ts }));
    const res = await postStoreWebhook(
      storePayload({ eventId: 'evt_2', eventTimeMs: ts, type: 'RENEWAL' }),
    );

    expect(res.json().status).toBe('ignored');
    expect(res.json().reason).toBe('out_of_order');
  });
});

// --- Source Precedence ---

describe('source precedence', () => {
  it('ignores non-INITIAL_PURCHASE events for CARRIER-owned users', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'CARRIER',
      reason: 'CARRIER_ACTIVE',
      last_event_time_ms: 0,
    });

    const res = await postStoreWebhook(
      storePayload({ type: 'CANCELLATION', eventTimeMs: 9999999999999 }),
    );

    expect(res.json().status).toBe('ignored');
    expect(res.json().reason).toBe('source_mismatch');

    const ent = await getEntitlementRow('u_42');
    expect(ent.source).toBe('CARRIER');
    expect(ent.reason).toBe('CARRIER_ACTIVE');
  });

  it('allows INITIAL_PURCHASE to override CARRIER ownership', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'CARRIER',
      reason: 'CARRIER_ACTIVE',
      last_event_time_ms: 0,
    });

    const res = await postStoreWebhook(storePayload({ eventTimeMs: 9999999999999 }));

    expect(res.json().status).toBe('processed');

    const ent = await getEntitlementRow('u_42');
    expect(ent.source).toBe('STORE');
    expect(ent.reason).toBe('INITIAL_PURCHASE');
    expect(ent.active).toBe(true);
  });

  it('ignores RENEWAL for MARKETPLACE-owned users', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'MARKETPLACE',
      last_event_time_ms: 0,
    });

    const res = await postStoreWebhook(
      storePayload({ type: 'RENEWAL', eventTimeMs: 9999999999999 }),
    );

    expect(res.json().status).toBe('ignored');
    expect(res.json().reason).toBe('source_mismatch');
  });
});

// --- State Machine Transitions ---

describe('state machine', () => {
  it('RENEWAL updates reason and extends expiresAt', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_1', eventTimeMs: 1000000000000 }),
    );

    const renewalTime = 2000000000000;
    await postStoreWebhook(
      storePayload({
        eventId: 'evt_2',
        eventTimeMs: renewalTime,
        type: 'RENEWAL',
      }),
    );

    const ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('RENEWAL');
    const expectedExpiry = renewalTime + 30 * 24 * 60 * 60 * 1000;
    expect(new Date(ent.expiresAt!).getTime()).toBe(expectedExpiry);
  });

  it('CANCELLATION preserves expiresAt and keeps user active', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_1', eventTimeMs: 1000000000000 }),
    );
    const entBefore = await getEntitlementRow('u_42');

    await postStoreWebhook(
      storePayload({
        eventId: 'evt_2',
        eventTimeMs: 2000000000000,
        type: 'CANCELLATION',
      }),
    );

    const entAfter = await getEntitlementRow('u_42');
    expect(entAfter.active).toBe(true);
    expect(entAfter.reason).toBe('CANCELLATION');
    expect(new Date(entAfter.expiresAt!).getTime()).toBe(
      new Date(entBefore.expiresAt!).getTime(),
    );
  });

  it('BILLING_ISSUE preserves expiresAt and keeps user active', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_1', eventTimeMs: 1000000000000 }),
    );
    const entBefore = await getEntitlementRow('u_42');

    await postStoreWebhook(
      storePayload({
        eventId: 'evt_2',
        eventTimeMs: 2000000000000,
        type: 'BILLING_ISSUE',
      }),
    );

    const entAfter = await getEntitlementRow('u_42');
    expect(entAfter.active).toBe(true);
    expect(entAfter.reason).toBe('BILLING_ISSUE');
    expect(new Date(entAfter.expiresAt!).getTime()).toBe(
      new Date(entBefore.expiresAt!).getTime(),
    );
  });

  it('EXPIRATION deactivates the user', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_1', eventTimeMs: 1000000000000 }),
    );

    await postStoreWebhook(
      storePayload({
        eventId: 'evt_2',
        eventTimeMs: 2000000000000,
        type: 'EXPIRATION',
      }),
    );

    const ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(false);
    expect(ent.reason).toBe('EXPIRATION');
  });

  it('UN_CANCELLATION reactivates with a new expiresAt', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_1', eventTimeMs: 1000000000000 }),
    );
    await postStoreWebhook(
      storePayload({
        eventId: 'evt_2',
        eventTimeMs: 2000000000000,
        type: 'CANCELLATION',
      }),
    );

    const uncancelTime = 3000000000000;
    await postStoreWebhook(
      storePayload({
        eventId: 'evt_3',
        eventTimeMs: uncancelTime,
        type: 'UN_CANCELLATION',
      }),
    );

    const ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('UN_CANCELLATION');
    const expectedExpiry = uncancelTime + 30 * 24 * 60 * 60 * 1000;
    expect(new Date(ent.expiresAt!).getTime()).toBe(expectedExpiry);
  });

  it('CANCELLATION as first event is ignored when user has no active period', async () => {
    const res = await postStoreWebhook(
      storePayload({ type: 'CANCELLATION', eventTimeMs: 1716700000000 }),
    );

    expect(res.json().status).toBe('ignored');
    expect(res.json().reason).toBe('no_active_period');

    // No entitlement row should be created
    const ent = await getEntitlementRow('u_42');
    expect(ent).toBeUndefined();
  });

  it('BILLING_ISSUE as first event is ignored when user has no active period', async () => {
    const res = await postStoreWebhook(
      storePayload({ type: 'BILLING_ISSUE', eventTimeMs: 1716700000000 }),
    );

    expect(res.json().status).toBe('ignored');
    expect(res.json().reason).toBe('no_active_period');
  });
});

// --- Full Lifecycle ---

describe('full lifecycle', () => {
  it('INITIAL_PURCHASE → RENEWAL → CANCELLATION → EXPIRATION', async () => {
    await postStoreWebhook(
      storePayload({ eventId: 'evt_1', eventTimeMs: 1000000000000 }),
    );
    let ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('INITIAL_PURCHASE');

    await postStoreWebhook(
      storePayload({ eventId: 'evt_2', eventTimeMs: 2000000000000, type: 'RENEWAL' }),
    );
    ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('RENEWAL');

    await postStoreWebhook(
      storePayload({ eventId: 'evt_3', eventTimeMs: 3000000000000, type: 'CANCELLATION' }),
    );
    ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('CANCELLATION');

    await postStoreWebhook(
      storePayload({ eventId: 'evt_4', eventTimeMs: 4000000000000, type: 'EXPIRATION' }),
    );
    ent = await getEntitlementRow('u_42');
    expect(ent.active).toBe(false);
    expect(ent.reason).toBe('EXPIRATION');
    expect(ent.source).toBe('STORE');
  });
});

// --- Validation ---

describe('request validation', () => {
  it('returns 400 for missing eventId', async () => {
    const { eventId, ...payload } = storePayload();
    const res = await postStoreWebhook(payload);
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for invalid event type', async () => {
    const res = await postStoreWebhook(
      storePayload({ type: 'INVALID_TYPE' }),
    );
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for missing userId', async () => {
    const { userId, ...payload } = storePayload();
    const res = await postStoreWebhook(payload);
    expect(res.statusCode).toBe(400);
  });
});
