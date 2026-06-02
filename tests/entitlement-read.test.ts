import {
  setupTestEnvironment,
  teardownTestEnvironment,
  cleanDb,
  getTestApp,
  createEntitlement,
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

async function getEntitlement(userId: string) {
  return getTestApp().inject({
    method: 'GET',
    url: `/users/${userId}/entitlement`,
  });
}

describe('entitlement read endpoint', () => {
  it('returns correct shape for an active STORE user', async () => {
    const expiresAt = new Date('2026-06-15T00:00:00.000Z');
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      reason: 'RENEWAL',
      expires_at: expiresAt,
    });

    const res = await getEntitlement('u_42');

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.active).toBe(true);
    expect(body.source).toBe('STORE');
    expect(body.reason).toBe('RENEWAL');
    expect(body.expiresAt).toBe('2026-06-15T00:00:00.000Z');
    expect(body.lastChangedAt).toBeDefined();
  });

  it('returns active=false with reason for an inactive user', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: false,
      source: 'STORE',
      reason: 'EXPIRATION',
    });

    const res = await getEntitlement('u_42');
    const body = res.json();

    expect(body.active).toBe(false);
    expect(body.source).toBe('STORE');
    expect(body.reason).toBe('EXPIRATION');
  });

  it('returns default NONE entitlement for unknown user', async () => {
    const res = await getEntitlement('u_nonexistent');

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({
      active: false,
      source: 'NONE',
      expiresAt: null,
      lastChangedAt: null,
      reason: null,
    });
  });

  it('reflects state after a store webhook', async () => {
    // Process an INITIAL_PURCHASE via the webhook
    await getTestApp().inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_read_test',
        userId: 'u_42',
        type: 'INITIAL_PURCHASE',
        eventTimeMs: 1716700000000,
        productId: 'premium_monthly',
      },
    });

    const res = await getEntitlement('u_42');
    const body = res.json();

    expect(body.active).toBe(true);
    expect(body.source).toBe('STORE');
    expect(body.reason).toBe('INITIAL_PURCHASE');
    expect(body.expiresAt).not.toBeNull();
  });

  it('returns ISO 8601 timestamp strings', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'CARRIER',
      reason: 'CARRIER_ACTIVE',
    });

    const res = await getEntitlement('u_42');
    const body = res.json();

    // lastChangedAt should be a valid ISO string
    expect(() => new Date(body.lastChangedAt)).not.toThrow();
    expect(body.lastChangedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('returns null expiresAt for CARRIER users', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'CARRIER',
      reason: 'CARRIER_ACTIVE',
    });

    const res = await getEntitlement('u_42');
    const body = res.json();

    expect(body.expiresAt).toBeNull();
  });
});
