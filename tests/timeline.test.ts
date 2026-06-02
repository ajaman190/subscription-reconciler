import {
  setupTestEnvironment,
  teardownTestEnvironment,
  cleanDb,
  getTestApp,
  getTestDb,
  createEntitlement,
} from './helpers';
import { processCarrierPollResult } from '../src/services/carrier';

beforeAll(async () => {
  await setupTestEnvironment();
});

afterAll(async () => {
  await teardownTestEnvironment();
});

beforeEach(async () => {
  await cleanDb();
});

async function getTimeline(userId: string) {
  return getTestApp().inject({
    method: 'GET',
    url: `/users/${userId}/timeline`,
  });
}

describe('timeline endpoint', () => {
  it('returns empty timeline for unknown user', async () => {
    const res = await getTimeline('u_nonexistent');

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.userId).toBe('u_nonexistent');
    expect(body.timeline).toEqual([]);
  });

  it('records store event transitions in chronological order', async () => {
    const app = getTestApp();

    await app.inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_t1',
        userId: 'u_42',
        type: 'INITIAL_PURCHASE',
        eventTimeMs: 1000000000000,
        productId: 'premium_monthly',
      },
    });

    await app.inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_t2',
        userId: 'u_42',
        type: 'RENEWAL',
        eventTimeMs: 2000000000000,
        productId: 'premium_monthly',
      },
    });

    const res = await getTimeline('u_42');
    const body = res.json();

    expect(body.timeline).toHaveLength(2);

    // First entry: INITIAL_PURCHASE (no previous state)
    expect(body.timeline[0].eventId).toBe('evt_t1');
    expect(body.timeline[0].source).toBe('STORE');
    expect(body.timeline[0].previousState).toBeNull();
    expect(body.timeline[0].nextState.active).toBe(true);
    expect(body.timeline[0].nextState.reason).toBe('INITIAL_PURCHASE');

    // Second entry: RENEWAL (previous state exists)
    expect(body.timeline[1].eventId).toBe('evt_t2');
    expect(body.timeline[1].previousState).not.toBeNull();
    expect(body.timeline[1].previousState.reason).toBe('INITIAL_PURCHASE');
    expect(body.timeline[1].nextState.reason).toBe('RENEWAL');
  });

  it('records carrier poll transitions', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: true,
      reason: 'CARRIER_ACTIVE',
    });

    await processCarrierPollResult('u_c1', 'inactive');

    const res = await getTimeline('u_c1');
    const body = res.json();

    expect(body.timeline).toHaveLength(1);
    expect(body.timeline[0].eventId).toBeNull();
    expect(body.timeline[0].source).toBe('CARRIER');
    expect(body.timeline[0].previousState.active).toBe(true);
    expect(body.timeline[0].nextState.active).toBe(false);
    expect(body.timeline[0].nextState.reason).toBe('CARRIER_INACTIVE');
  });

  it('records marketplace revoke transitions', async () => {
    await createEntitlement({
      user_id: 'u_m1',
      source: 'MARKETPLACE',
      active: true,
      reason: 'MARKETPLACE_GRANTED',
    });

    await getTestApp().inject({
      method: 'POST',
      url: '/webhooks/marketplace/revoke',
      payload: { userIds: ['u_m1'] },
    });

    const res = await getTimeline('u_m1');
    const body = res.json();

    expect(body.timeline).toHaveLength(1);
    expect(body.timeline[0].eventId).toBeNull();
    expect(body.timeline[0].source).toBe('MARKETPLACE');
    expect(body.timeline[0].previousState.active).toBe(true);
    expect(body.timeline[0].nextState.active).toBe(false);
    expect(body.timeline[0].nextState.reason).toBe('MARKETPLACE_REVOKED');
  });

  it('returns entries in chronological order', async () => {
    const app = getTestApp();

    await app.inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_c1',
        userId: 'u_42',
        type: 'INITIAL_PURCHASE',
        eventTimeMs: 1000000000000,
        productId: 'premium_monthly',
      },
    });

    await app.inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_c2',
        userId: 'u_42',
        type: 'CANCELLATION',
        eventTimeMs: 2000000000000,
        productId: 'premium_monthly',
      },
    });

    await app.inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_c3',
        userId: 'u_42',
        type: 'EXPIRATION',
        eventTimeMs: 3000000000000,
        productId: 'premium_monthly',
      },
    });

    const res = await getTimeline('u_42');
    const body = res.json();

    expect(body.timeline).toHaveLength(3);

    const timestamps = body.timeline.map(
      (e: { timestamp: string }) => new Date(e.timestamp).getTime(),
    );
    expect(timestamps[0]).toBeLessThanOrEqual(timestamps[1]);
    expect(timestamps[1]).toBeLessThanOrEqual(timestamps[2]);
  });
});
