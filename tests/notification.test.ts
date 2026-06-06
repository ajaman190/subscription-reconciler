import {
  setupTestEnvironment,
  teardownTestEnvironment,
  cleanDb,
  getTestApp,
  getTestDb,
  createEntitlement,
  entitlements,
  notifications,
  eq,
} from './helpers';
import {
  scheduleExpirationNotification,
  clearPendingNotifications,
  checkApproachingExpirations,
} from '../src/services/notification';
import { sendDueNotifications } from '../src/workers/notification-sender';

beforeAll(async () => {
  await setupTestEnvironment();
});

afterAll(async () => {
  await teardownTestEnvironment();
});

beforeEach(async () => {
  await cleanDb();
});

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

async function getNotifications(userId?: string) {
  const db = getTestDb();
  if (userId) {
    return db.select().from(notifications).where(eq(notifications.userId, userId));
  }
  return db.select().from(notifications);
}

// --- Scheduling ---

describe('scheduleExpirationNotification', () => {
  it('schedules when expiresAt is within 24 hours', async () => {
    const expiresAt = hoursFromNow(12);
    const result = await scheduleExpirationNotification('u_42', expiresAt);

    expect(result).toBe(true);
    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(1);
    expect(notifs[0].type).toBe('PREMIUM_EXPIRES_SOON');
    expect(notifs[0].sentAt).toBeNull();
    expect(new Date(notifs[0].forExpiresAt!).getTime()).toBe(
      expiresAt.getTime(),
    );
  });

  it('does not schedule when expiresAt is more than 24 hours away', async () => {
    const result = await scheduleExpirationNotification(
      'u_42',
      hoursFromNow(48),
    );

    expect(result).toBe(false);
    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(0);
  });

  it('does not schedule when expiresAt is in the past', async () => {
    const result = await scheduleExpirationNotification(
      'u_42',
      hoursFromNow(-1),
    );

    expect(result).toBe(false);
    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(0);
  });

  it('prevents duplicate scheduling via unique constraint', async () => {
    const expiresAt = hoursFromNow(12);
    await scheduleExpirationNotification('u_42', expiresAt);
    await scheduleExpirationNotification('u_42', expiresAt);

    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(1);
  });

  it('allows a new notification for a different expiration period', async () => {
    await scheduleExpirationNotification('u_42', hoursFromNow(12));
    await scheduleExpirationNotification('u_42', hoursFromNow(23));

    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(2);
  });
});

// --- Clear on Renewal ---

describe('clearPendingNotifications', () => {
  it('deletes unsent notifications for the user', async () => {
    await scheduleExpirationNotification('u_42', hoursFromNow(12));
    const notifsBefore = await getNotifications('u_42');
    expect(notifsBefore).toHaveLength(1);

    const deleted = await clearPendingNotifications('u_42');

    expect(deleted).toBe(1);
    const notifsAfter = await getNotifications('u_42');
    expect(notifsAfter).toHaveLength(0);
  });

  it('does not delete already-sent notifications', async () => {
    const db = getTestDb();
    await db.insert(notifications).values({
      userId: 'u_42',
      type: 'PREMIUM_EXPIRES_SOON',
      scheduledFor: new Date(),
      forExpiresAt: hoursFromNow(12),
      sentAt: new Date(),
    });

    const deleted = await clearPendingNotifications('u_42');

    expect(deleted).toBe(0);
    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(1);
  });

  it('does not affect other users', async () => {
    await scheduleExpirationNotification('u_42', hoursFromNow(12));
    await scheduleExpirationNotification('u_99', hoursFromNow(12));

    await clearPendingNotifications('u_42');

    const notifs42 = await getNotifications('u_42');
    const notifs99 = await getNotifications('u_99');
    expect(notifs42).toHaveLength(0);
    expect(notifs99).toHaveLength(1);
  });
});

// --- Sender Worker ---

describe('sendDueNotifications', () => {
  it('marks sentAt on due notifications', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });
    await scheduleExpirationNotification('u_42', hoursFromNow(12));

    const sent = await sendDueNotifications();

    expect(sent).toBe(1);
    const notifs = await getNotifications('u_42');
    expect(notifs[0].sentAt).not.toBeNull();
  });

  it('skips notifications scheduled in the future', async () => {
    const db = getTestDb();
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });
    await db.insert(notifications).values({
      userId: 'u_42',
      type: 'PREMIUM_EXPIRES_SOON',
      scheduledFor: hoursFromNow(2),
      forExpiresAt: hoursFromNow(12),
    });

    const sent = await sendDueNotifications();

    expect(sent).toBe(0);
    const notifs = await getNotifications('u_42');
    expect(notifs[0].sentAt).toBeNull();
  });

  it('sanity check: skips if entitlement was renewed (expiresAt now far out)', async () => {
    // Schedule notification for an upcoming expiry
    const oldExpiry = hoursFromNow(12);
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: oldExpiry,
    });
    await scheduleExpirationNotification('u_42', oldExpiry);

    // Simulate renewal: push expiresAt 30 days out
    await getTestDb()
      .update(entitlements)
      .set({ expiresAt: hoursFromNow(30 * 24) })
      .where(eq(entitlements.userId, 'u_42'));

    const sent = await sendDueNotifications();

    expect(sent).toBe(0);
    const notifs = await getNotifications('u_42');
    expect(notifs[0].sentAt).toBeNull();
  });

  it('sanity check: skips if entitlement is no longer active', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });
    await scheduleExpirationNotification('u_42', hoursFromNow(12));

    // Simulate expiration
    await getTestDb()
      .update(entitlements)
      .set({ active: false })
      .where(eq(entitlements.userId, 'u_42'));

    const sent = await sendDueNotifications();

    expect(sent).toBe(0);
  });
});

// --- Concurrent Senders ---

describe('concurrent sender safety', () => {
  it('each notification is processed exactly once with SKIP LOCKED', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });
    await scheduleExpirationNotification('u_42', hoursFromNow(12));

    // Run two senders concurrently
    const [sent1, sent2] = await Promise.all([
      sendDueNotifications(),
      sendDueNotifications(),
    ]);

    expect(sent1 + sent2).toBe(1);

    const notifs = await getNotifications('u_42');
    expect(notifs[0].sentAt).not.toBeNull();
  });
});

// --- Periodic Check ---

describe('checkApproachingExpirations', () => {
  it('schedules notifications for expiring entitlements', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });
    await createEntitlement({
      user_id: 'u_99',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(6),
    });

    const scheduled = await checkApproachingExpirations();

    expect(scheduled).toBe(2);
    const notifs42 = await getNotifications('u_42');
    const notifs99 = await getNotifications('u_99');
    expect(notifs42).toHaveLength(1);
    expect(notifs99).toHaveLength(1);
  });

  it('ignores entitlements expiring beyond 24 hours', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(48),
    });

    const scheduled = await checkApproachingExpirations();

    expect(scheduled).toBe(0);
  });

  it('ignores inactive entitlements', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: false,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });

    const scheduled = await checkApproachingExpirations();

    expect(scheduled).toBe(0);
  });

  it('does not duplicate existing notifications', async () => {
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: hoursFromNow(12),
    });
    await checkApproachingExpirations();
    await checkApproachingExpirations();

    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(1);
  });
});

// --- Integration with Store Webhook ---

describe('store webhook notification integration', () => {
  it('auto-schedules notification when INITIAL_PURCHASE expiresAt is within 24h', async () => {
    // eventTimeMs such that expiresAt (eventTime + 30 days) is ~23h from now
    const targetExpiry = Date.now() + 23 * 60 * 60 * 1000;
    const eventTimeMs = targetExpiry - 30 * 24 * 60 * 60 * 1000;

    await getTestApp().inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_notif_test',
        userId: 'u_42',
        type: 'INITIAL_PURCHASE',
        eventTimeMs,
        productId: 'premium_monthly',
      },
    });

    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(1);
    expect(notifs[0].type).toBe('PREMIUM_EXPIRES_SOON');
  });

  it('does not schedule notification when expiresAt is far out', async () => {
    // Standard purchase: expiresAt 30 days from now — well beyond 24h window
    await getTestApp().inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_notif_test_2',
        userId: 'u_42',
        type: 'INITIAL_PURCHASE',
        eventTimeMs: Date.now(),
        productId: 'premium_monthly',
      },
    });

    const notifs = await getNotifications('u_42');
    expect(notifs).toHaveLength(0);
  });

  it('RENEWAL clears pending notification and schedules new one if applicable', async () => {
    // Create a notification for an old expiry
    const oldExpiry = hoursFromNow(10);
    await createEntitlement({
      user_id: 'u_42',
      active: true,
      source: 'STORE',
      expires_at: oldExpiry,
      last_event_time_ms: 1000,
    });
    await scheduleExpirationNotification('u_42', oldExpiry);

    const notifsBefore = await getNotifications('u_42');
    expect(notifsBefore).toHaveLength(1);

    // Process a RENEWAL — should clear the old notification
    await getTestApp().inject({
      method: 'POST',
      url: '/webhooks/store',
      payload: {
        eventId: 'evt_renewal',
        userId: 'u_42',
        type: 'RENEWAL',
        eventTimeMs: Date.now(),
        productId: 'premium_monthly',
      },
    });

    // Old notification cleared, new expiresAt is 30 days out so no new notification
    const notifsAfter = await getNotifications('u_42');
    expect(notifsAfter).toHaveLength(0);
  });
});
