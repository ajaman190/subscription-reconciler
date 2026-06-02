import {
  setupTestEnvironment,
  teardownTestEnvironment,
  cleanDb,
  getTestApp,
  getTestDb,
  createEntitlement,
} from './helpers';
import {
  runCarrierPollingCycle,
  PollFn,
} from '../src/workers/carrier-poller';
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

// --- Poll Result Processing ---

describe('processCarrierPollResult', () => {
  it('sets active=true and reason=CARRIER_ACTIVE on active status', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: false,
      reason: 'CARRIER_INACTIVE',
    });

    await processCarrierPollResult('u_c1', 'active');

    const ent = await getTestDb()('entitlements').where('user_id', 'u_c1').first();
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('CARRIER_ACTIVE');
  });

  it('sets active=false and reason=CARRIER_INACTIVE on inactive status', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: true,
      reason: 'CARRIER_ACTIVE',
    });

    await processCarrierPollResult('u_c1', 'inactive');

    const ent = await getTestDb()('entitlements').where('user_id', 'u_c1').first();
    expect(ent.active).toBe(false);
    expect(ent.reason).toBe('CARRIER_INACTIVE');
  });

  it('makes no changes on api_error', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: true,
      reason: 'CARRIER_ACTIVE',
    });

    await processCarrierPollResult('u_c1', 'api_error');

    const ent = await getTestDb()('entitlements').where('user_id', 'u_c1').first();
    expect(ent.active).toBe(true);
    expect(ent.reason).toBe('CARRIER_ACTIVE');
  });

  it('source guard: does not update if source changed to STORE', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'STORE',
      active: true,
      reason: 'INITIAL_PURCHASE',
    });

    const updated = await processCarrierPollResult('u_c1', 'inactive');

    expect(updated).toBe(0);
    const ent = await getTestDb()('entitlements').where('user_id', 'u_c1').first();
    expect(ent.source).toBe('STORE');
    expect(ent.active).toBe(true);
  });
});

// --- Polling Cycle ---

describe('runCarrierPollingCycle', () => {
  it('polls only CARRIER-source users', async () => {
    await createEntitlement({ user_id: 'u_store', source: 'STORE', active: true });
    await createEntitlement({ user_id: 'u_carrier', source: 'CARRIER', active: true });
    await createEntitlement({ user_id: 'u_marketplace', source: 'MARKETPLACE', active: true });

    const polledUsers: string[] = [];
    const pollFn: PollFn = async (userId) => {
      polledUsers.push(userId);
      return 'active';
    };

    await runCarrierPollingCycle(pollFn);

    expect(polledUsers).toEqual(['u_carrier']);
  });

  it('skips users polled within the last 5 minutes', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: true,
      carrier_last_polled_at: new Date(), // just polled
    });

    const pollFn = jest.fn<Promise<'active'>, [string, string]>().mockResolvedValue('active');
    const result = await runCarrierPollingCycle(pollFn);

    expect(result.polled).toBe(0);
    expect(pollFn).not.toHaveBeenCalled();
  });

  it('picks up users with null carrier_last_polled_at', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: true,
      // carrier_last_polled_at is null by default
    });

    const pollFn: PollFn = async () => 'active';
    const result = await runCarrierPollingCycle(pollFn);

    expect(result.polled).toBe(1);
  });

  it('updates carrier_last_polled_at after claiming', async () => {
    await createEntitlement({ user_id: 'u_c1', source: 'CARRIER', active: true });

    const pollFn: PollFn = async () => 'active';
    await runCarrierPollingCycle(pollFn);

    const ent = await getTestDb()('entitlements').where('user_id', 'u_c1').first();
    expect(ent.carrier_last_polled_at).not.toBeNull();
  });

  it('counts api_error responses as skipped', async () => {
    await createEntitlement({ user_id: 'u_c1', source: 'CARRIER', active: true });
    await createEntitlement({ user_id: 'u_c2', source: 'CARRIER', active: true });

    const pollFn: PollFn = async (userId) => {
      return userId === 'u_c1' ? 'active' : 'api_error';
    };

    const result = await runCarrierPollingCycle(pollFn);
    expect(result.polled).toBe(1);
    expect(result.skipped).toBe(1);
  });

  it('source guard: carrier update is no-op if source changed during poll', async () => {
    await createEntitlement({
      user_id: 'u_c1',
      source: 'CARRIER',
      active: true,
    });

    const pollFn: PollFn = async (userId) => {
      // Simulate a store INITIAL_PURCHASE happening during Phase 2
      await getTestDb()('entitlements')
        .where('user_id', userId)
        .update({
          source: 'STORE',
          reason: 'INITIAL_PURCHASE',
          active: true,
        });
      return 'inactive';
    };

    await runCarrierPollingCycle(pollFn);

    const ent = await getTestDb()('entitlements').where('user_id', 'u_c1').first();
    expect(ent.source).toBe('STORE');
    expect(ent.reason).toBe('INITIAL_PURCHASE');
    expect(ent.active).toBe(true);
  });
});

// --- SKIP LOCKED Concurrency ---

describe('SKIP LOCKED concurrency', () => {
  it('skips rows locked by another transaction', async () => {
    await createEntitlement({ user_id: 'u_c1', source: 'CARRIER', active: true });
    await createEntitlement({ user_id: 'u_c2', source: 'CARRIER', active: true });

    const db = getTestDb();

    // Simulate Worker 1 holding locks on all carrier rows
    const trx = await db.transaction();
    await trx.raw(
      "SELECT user_id FROM entitlements WHERE source = 'CARRIER' FOR UPDATE",
    );

    // Worker 2 should get 0 users due to SKIP LOCKED
    const pollFn = jest.fn<Promise<'active'>, [string, string]>().mockResolvedValue('active');
    const result = await runCarrierPollingCycle(pollFn);

    expect(result.polled).toBe(0);
    expect(pollFn).not.toHaveBeenCalled();

    await trx.rollback();
  });
});

// --- Mock Endpoint ---

describe('mock carrier endpoint', () => {
  it('returns a valid status for a given userId', async () => {
    const app = getTestApp();
    const res = await app.inject({
      method: 'GET',
      url: '/mock/carrier/plan?userId=u_42',
    });

    expect(res.statusCode).toBeLessThanOrEqual(500);
    const body = res.json();
    expect(['active', 'inactive', 'api_error']).toContain(body.status);
  });

  it('returns 400 without userId', async () => {
    const app = getTestApp();
    const res = await app.inject({
      method: 'GET',
      url: '/mock/carrier/plan',
    });

    expect(res.statusCode).toBe(400);
  });

  it('produces all three status types over many calls', async () => {
    const app = getTestApp();
    const statuses = new Set<string>();

    for (let i = 0; i < 200; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/mock/carrier/plan?userId=u_42',
      });
      statuses.add(res.json().status);
      if (statuses.size === 3) break;
    }

    expect(statuses).toContain('active');
    expect(statuses).toContain('inactive');
    expect(statuses).toContain('api_error');
  });
});
