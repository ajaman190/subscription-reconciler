import type { Knex } from 'knex';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export async function seed(knex: Knex): Promise<void> {
  await knex('notifications').del();
  await knex('store_events').del();
  await knex('entitlements').del();

  const now = new Date();

  await knex('entitlements').insert([
    // STORE users
    {
      user_id: 'u_store_active',
      active: true,
      source: 'STORE',
      reason: 'RENEWAL',
      expires_at: new Date(now.getTime() + 15 * DAY),
      last_changed_at: new Date(now.getTime() - 2 * DAY),
      last_event_time_ms: now.getTime() - 2 * DAY,
      created_at: new Date(now.getTime() - 60 * DAY),
      updated_at: new Date(now.getTime() - 2 * DAY),
    },
    {
      user_id: 'u_store_expiring',
      active: true,
      source: 'STORE',
      reason: 'INITIAL_PURCHASE',
      expires_at: new Date(now.getTime() + 12 * HOUR),
      last_changed_at: new Date(now.getTime() - 29.5 * DAY),
      last_event_time_ms: now.getTime() - 29.5 * DAY,
      created_at: new Date(now.getTime() - 30 * DAY),
      updated_at: new Date(now.getTime() - 29.5 * DAY),
    },
    {
      user_id: 'u_store_cancelled',
      active: true,
      source: 'STORE',
      reason: 'CANCELLATION',
      expires_at: new Date(now.getTime() + 5 * DAY),
      last_changed_at: new Date(now.getTime() - 1 * DAY),
      last_event_time_ms: now.getTime() - 1 * DAY,
      created_at: new Date(now.getTime() - 25 * DAY),
      updated_at: new Date(now.getTime() - 1 * DAY),
    },
    {
      user_id: 'u_store_expired',
      active: false,
      source: 'STORE',
      reason: 'EXPIRATION',
      expires_at: new Date(now.getTime() - 3 * DAY),
      last_changed_at: new Date(now.getTime() - 3 * DAY),
      last_event_time_ms: now.getTime() - 3 * DAY,
      created_at: new Date(now.getTime() - 33 * DAY),
      updated_at: new Date(now.getTime() - 3 * DAY),
    },

    // CARRIER users
    ...Array.from({ length: 5 }, (_, i) => ({
      user_id: `u_carrier_${i + 1}`,
      active: true,
      source: 'CARRIER',
      reason: 'CARRIER_ACTIVE',
      last_changed_at: new Date(now.getTime() - i * HOUR),
      last_event_time_ms: 0,
      created_at: new Date(now.getTime() - 90 * DAY),
      updated_at: new Date(now.getTime() - i * HOUR),
    })),

    // MARKETPLACE users
    {
      user_id: 'u_marketplace_active',
      active: true,
      source: 'MARKETPLACE',
      reason: 'MARKETPLACE_GRANTED',
      last_changed_at: new Date(now.getTime() - 10 * DAY),
      last_event_time_ms: 0,
      created_at: new Date(now.getTime() - 60 * DAY),
      updated_at: new Date(now.getTime() - 10 * DAY),
    },
    {
      user_id: 'u_marketplace_revoked',
      active: false,
      source: 'MARKETPLACE',
      reason: 'MARKETPLACE_REVOKED',
      last_changed_at: new Date(now.getTime() - 2 * DAY),
      last_event_time_ms: 0,
      created_at: new Date(now.getTime() - 60 * DAY),
      updated_at: new Date(now.getTime() - 2 * DAY),
    },
  ]);

  // Sample store events for audit trail
  await knex('store_events').insert([
    {
      event_id: 'evt_seed_001',
      user_id: 'u_store_active',
      type: 'INITIAL_PURCHASE',
      event_time_ms: now.getTime() - 60 * DAY,
      product_id: 'premium_monthly',
    },
    {
      event_id: 'evt_seed_002',
      user_id: 'u_store_active',
      type: 'RENEWAL',
      event_time_ms: now.getTime() - 2 * DAY,
      product_id: 'premium_monthly',
    },
    {
      event_id: 'evt_seed_003',
      user_id: 'u_store_expiring',
      type: 'INITIAL_PURCHASE',
      event_time_ms: now.getTime() - 29.5 * DAY,
      product_id: 'premium_monthly',
    },
    {
      event_id: 'evt_seed_004',
      user_id: 'u_store_cancelled',
      type: 'CANCELLATION',
      event_time_ms: now.getTime() - 1 * DAY,
      product_id: 'premium_monthly',
    },
  ]);
}
