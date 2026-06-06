import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../src/db/schema';
import { EntitlementSource, StoreEventType } from '../src/types';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function seed(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL must be set');

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });

  try {
    await db.delete(schema.storeEvents);
    await db.delete(schema.notifications);
    await db.delete(schema.auditLog);
    await db.delete(schema.entitlements);

    const now = new Date();

    await db.insert(schema.entitlements).values([
      // STORE users
      {
        userId: 'u_store_active',
        active: true,
        source: EntitlementSource.STORE,
        reason: 'RENEWAL',
        expiresAt: new Date(now.getTime() + 15 * DAY),
        lastChangedAt: new Date(now.getTime() - 2 * DAY),
        lastEventTimeMs: now.getTime() - 2 * DAY,
        createdAt: new Date(now.getTime() - 60 * DAY),
        updatedAt: new Date(now.getTime() - 2 * DAY),
      },
      {
        userId: 'u_store_expiring',
        active: true,
        source: EntitlementSource.STORE,
        reason: 'INITIAL_PURCHASE',
        expiresAt: new Date(now.getTime() + 12 * HOUR),
        lastChangedAt: new Date(now.getTime() - 29.5 * DAY),
        lastEventTimeMs: now.getTime() - 29.5 * DAY,
        createdAt: new Date(now.getTime() - 30 * DAY),
        updatedAt: new Date(now.getTime() - 29.5 * DAY),
      },
      {
        userId: 'u_store_cancelled',
        active: true,
        source: EntitlementSource.STORE,
        reason: 'CANCELLATION',
        expiresAt: new Date(now.getTime() + 5 * DAY),
        lastChangedAt: new Date(now.getTime() - 1 * DAY),
        lastEventTimeMs: now.getTime() - 1 * DAY,
        createdAt: new Date(now.getTime() - 25 * DAY),
        updatedAt: new Date(now.getTime() - 1 * DAY),
      },
      {
        userId: 'u_store_expired',
        active: false,
        source: EntitlementSource.STORE,
        reason: 'EXPIRATION',
        expiresAt: new Date(now.getTime() - 3 * DAY),
        lastChangedAt: new Date(now.getTime() - 3 * DAY),
        lastEventTimeMs: now.getTime() - 3 * DAY,
        createdAt: new Date(now.getTime() - 33 * DAY),
        updatedAt: new Date(now.getTime() - 3 * DAY),
      },

      // CARRIER users
      ...Array.from({ length: 5 }, (_, i) => ({
        userId: `u_carrier_${i + 1}`,
        active: true,
        source: EntitlementSource.CARRIER,
        reason: 'CARRIER_ACTIVE',
        lastChangedAt: new Date(now.getTime() - i * HOUR),
        lastEventTimeMs: 0,
        createdAt: new Date(now.getTime() - 90 * DAY),
        updatedAt: new Date(now.getTime() - i * HOUR),
      })),

      // MARKETPLACE users
      {
        userId: 'u_marketplace_active',
        active: true,
        source: EntitlementSource.MARKETPLACE,
        reason: 'MARKETPLACE_GRANTED',
        lastChangedAt: new Date(now.getTime() - 10 * DAY),
        lastEventTimeMs: 0,
        createdAt: new Date(now.getTime() - 60 * DAY),
        updatedAt: new Date(now.getTime() - 10 * DAY),
      },
      {
        userId: 'u_marketplace_revoked',
        active: false,
        source: EntitlementSource.MARKETPLACE,
        reason: 'MARKETPLACE_REVOKED',
        lastChangedAt: new Date(now.getTime() - 2 * DAY),
        lastEventTimeMs: 0,
        createdAt: new Date(now.getTime() - 60 * DAY),
        updatedAt: new Date(now.getTime() - 2 * DAY),
      },
    ]);

    await db.insert(schema.storeEvents).values([
      {
        eventId: 'evt_seed_001',
        userId: 'u_store_active',
        type: StoreEventType.INITIAL_PURCHASE,
        eventTimeMs: now.getTime() - 60 * DAY,
        productId: 'premium_monthly',
      },
      {
        eventId: 'evt_seed_002',
        userId: 'u_store_active',
        type: StoreEventType.RENEWAL,
        eventTimeMs: now.getTime() - 2 * DAY,
        productId: 'premium_monthly',
      },
      {
        eventId: 'evt_seed_003',
        userId: 'u_store_expiring',
        type: StoreEventType.INITIAL_PURCHASE,
        eventTimeMs: now.getTime() - 29.5 * DAY,
        productId: 'premium_monthly',
      },
      {
        eventId: 'evt_seed_004',
        userId: 'u_store_cancelled',
        type: StoreEventType.CANCELLATION,
        eventTimeMs: now.getTime() - 1 * DAY,
        productId: 'premium_monthly',
      },
    ]);

    console.log('Seed complete.');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
