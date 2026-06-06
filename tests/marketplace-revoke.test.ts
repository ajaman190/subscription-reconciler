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

beforeAll(async () => {
  await setupTestEnvironment();
});

afterAll(async () => {
  await teardownTestEnvironment();
});

beforeEach(async () => {
  await cleanDb();
});

async function postMarketplaceRevoke(payload: Record<string, unknown>) {
  return getTestApp().inject({
    method: 'POST',
    url: '/webhooks/marketplace/revoke',
    payload,
  });
}

// --- Core Revocation ---

describe('marketplace revocation', () => {
  it('revokes active MARKETPLACE users', async () => {
    await createEntitlement({
      user_id: 'u_m1',
      source: 'MARKETPLACE',
      active: true,
    });
    await createEntitlement({
      user_id: 'u_m2',
      source: 'MARKETPLACE',
      active: true,
    });

    const res = await postMarketplaceRevoke({ userIds: ['u_m1', 'u_m2'] });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.revoked.sort()).toEqual(['u_m1', 'u_m2']);
    expect(body.skipped).toEqual([]);

    const ent1 = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_m1')).limit(1).then(r => r[0]);
    expect(ent1.active).toBe(false);
    expect(ent1.source).toBe('MARKETPLACE');
    expect(ent1.reason).toBe('MARKETPLACE_REVOKED');

    const ent2 = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_m2')).limit(1).then(r => r[0]);
    expect(ent2.active).toBe(false);
  });

  it('is idempotent — revoking already-inactive marketplace user succeeds', async () => {
    await createEntitlement({
      user_id: 'u_m1',
      source: 'MARKETPLACE',
      active: false,
      reason: 'MARKETPLACE_REVOKED',
    });

    const res = await postMarketplaceRevoke({ userIds: ['u_m1'] });
    const body = res.json();

    expect(res.statusCode).toBe(200);
    // Already-inactive MARKETPLACE user is still processed (UPDATE matches source=MARKETPLACE)
    expect(body.revoked).toContain('u_m1');
    expect(body.skipped).not.toContain('u_m1');

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_m1')).limit(1).then(r => r[0]);
    expect(ent.active).toBe(false);
    expect(ent.reason).toBe('MARKETPLACE_REVOKED');
  });
});

// --- Source Isolation ---

describe('source isolation', () => {
  it('does not revoke STORE users', async () => {
    await createEntitlement({
      user_id: 'u_store',
      source: 'STORE',
      active: true,
      reason: 'INITIAL_PURCHASE',
    });

    const res = await postMarketplaceRevoke({ userIds: ['u_store'] });
    const body = res.json();

    expect(body.revoked).toEqual([]);
    expect(body.skipped).toEqual(['u_store']);

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_store')).limit(1).then(r => r[0]);
    expect(ent.active).toBe(true);
    expect(ent.source).toBe('STORE');
  });

  it('does not revoke CARRIER users', async () => {
    await createEntitlement({
      user_id: 'u_carrier',
      source: 'CARRIER',
      active: true,
      reason: 'CARRIER_ACTIVE',
    });

    const res = await postMarketplaceRevoke({ userIds: ['u_carrier'] });
    const body = res.json();

    expect(body.revoked).toEqual([]);
    expect(body.skipped).toEqual(['u_carrier']);

    const ent = await getTestDb().select().from(entitlements).where(eq(entitlements.userId, 'u_carrier')).limit(1).then(r => r[0]);
    expect(ent.active).toBe(true);
    expect(ent.source).toBe('CARRIER');
  });
});

// --- Mixed Batches ---

describe('mixed batches', () => {
  it('correctly categorizes revoked vs skipped in a mixed batch', async () => {
    await createEntitlement({ user_id: 'u_m1', source: 'MARKETPLACE', active: true });
    await createEntitlement({ user_id: 'u_s1', source: 'STORE', active: true });
    await createEntitlement({ user_id: 'u_m2', source: 'MARKETPLACE', active: true });
    await createEntitlement({ user_id: 'u_c1', source: 'CARRIER', active: true });

    const res = await postMarketplaceRevoke({
      userIds: ['u_m1', 'u_s1', 'u_m2', 'u_c1', 'u_nonexistent'],
    });

    const body = res.json();
    expect(body.revoked.sort()).toEqual(['u_m1', 'u_m2']);
    expect(body.skipped.sort()).toEqual(['u_c1', 'u_nonexistent', 'u_s1']);
  });

  it('handles non-existent user IDs gracefully', async () => {
    const res = await postMarketplaceRevoke({
      userIds: ['u_does_not_exist_1', 'u_does_not_exist_2'],
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.revoked).toEqual([]);
    expect(body.skipped.sort()).toEqual([
      'u_does_not_exist_1',
      'u_does_not_exist_2',
    ]);
  });
});

// --- Validation ---

describe('request validation', () => {
  it('returns 400 for empty userIds array', async () => {
    const res = await postMarketplaceRevoke({ userIds: [] });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for missing userIds field', async () => {
    const res = await postMarketplaceRevoke({});
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when body is not an object', async () => {
    const res = await getTestApp().inject({
      method: 'POST',
      url: '/webhooks/marketplace/revoke',
      payload: 'not json',
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(400);
  });
});
