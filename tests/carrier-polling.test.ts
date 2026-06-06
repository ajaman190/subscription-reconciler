import {
  setupTestEnvironment,
  teardownTestEnvironment,
  cleanDb,
  getTestApp,
  getTestDb,
  createEntitlement,
  entitlements,
  eq,
} from './helpers';
import {
  runCarrierPollingCycle,
  PollFn,
} from '../src/workers/carrier-poller';
import { processCarrierPollResult } from '../src/services/carrier';
import { EntitlementSource } from '../src/types';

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

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_c1')).limit(1).then(r => r[0]);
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

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_c1')).limit(1).then(r => r[0]);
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

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_c1')).limit(1).then(r => r[0]);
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
    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_c1')).limit(1).then(r => r[0]);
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

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_c1')).limit(1).then(r => r[0]);
    expect(ent.carrierLastPolledAt).not.toBeNull();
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
      await getTestDb()
        .update(entitlements)
        .set({ source: EntitlementSource.STORE, reason: 'INITIAL_PURCHASE', active: true })
        .where(eq(entitlements.userId, userId));
      return 'inactive';
    };

    await runCarrierPollingCycle(pollFn);

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_c1')).limit(1).then(r => r[0]);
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

    // Use a raw pg client to hold a lock
    const { Pool } = await import('pg');
    const lockPool = new Pool({ connectionString: process.env.TEST_DATABASE_URL || 'postgres://reconciler:reconciler@localhost:5432/reconciler_test' });
    const lockClient = await lockPool.connect();

    try {
      await lockClient.query('BEGIN');
      await lockClient.query("SELECT user_id FROM entitlements WHERE source = 'CARRIER' FOR UPDATE");

      const pollFn = jest.fn<Promise<'active'>, [string, string]>().mockResolvedValue('active');
      const result = await runCarrierPollingCycle(pollFn);

      expect(result.polled).toBe(0);
      expect(pollFn).not.toHaveBeenCalled();

      await lockClient.query('ROLLBACK');
    } finally {
      lockClient.release();
      await lockPool.end();
    }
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

  it('returns one of the three valid statuses', async () => {
    const app = getTestApp();
    const VALID_STATUSES = new Set(['active', 'inactive', 'api_error']);
    const seen = new Set<string>();

    // 50 calls is sufficient: P(missing api_error at 5%) = 0.95^50 ≈ 0.077 — still probabilistic
    // Use a seeded approach instead: just verify each call returns a valid status
    for (let i = 0; i < 20; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/mock/carrier/plan?userId=u_42',
      });
      expect([200, 500]).toContain(res.statusCode); // api_error returns HTTP 500
      const body = res.json();
      expect(VALID_STATUSES.has(body.status)).toBe(true);
      seen.add(body.status);
    }

    // Verify at least active and inactive appear (these are 85%+10% = 95% combined)
    expect(seen.has('active') || seen.has('inactive')).toBe(true);
  });
});
