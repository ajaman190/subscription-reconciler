import { Knex } from 'knex';
import { getDb } from '../db';
import { Entitlement, EntitlementSource } from '../types';

function mapRow(row: Record<string, unknown>): Entitlement {
  return {
    userId: row.user_id as string,
    active: row.active as boolean,
    source: row.source as EntitlementSource,
    expiresAt: row.expires_at as Date | null,
    lastChangedAt: row.last_changed_at as Date,
    reason: row.reason as string | null,
    lastEventTimeMs: row.last_event_time_ms as number,
    carrierLastPolledAt: row.carrier_last_polled_at as Date | null,
    createdAt: row.created_at as Date,
    updatedAt: row.updated_at as Date,
  };
}

export async function getEntitlement(
  userId: string,
  trx?: Knex.Transaction,
): Promise<Entitlement | null> {
  const db = trx || getDb();
  const row = await db('entitlements').where('user_id', userId).first();
  return row ? mapRow(row) : null;
}

export async function getEntitlementForUpdate(
  userId: string,
  trx: Knex.Transaction,
): Promise<Entitlement | null> {
  const row = await trx('entitlements')
    .where('user_id', userId)
    .forUpdate()
    .first();
  return row ? mapRow(row) : null;
}

export async function upsertEntitlement(
  userId: string,
  updates: {
    active?: boolean;
    source?: EntitlementSource;
    expiresAt?: Date | null;
    reason?: string;
    lastEventTimeMs?: number;
    carrierLastPolledAt?: Date;
  },
  trx?: Knex.Transaction,
): Promise<void> {
  const db = trx || getDb();
  const now = new Date();

  const mergeFields: Record<string, unknown> = { updated_at: now };

  if (updates.active !== undefined) mergeFields.active = updates.active;
  if (updates.source !== undefined) mergeFields.source = updates.source;
  if ('expiresAt' in updates) mergeFields.expires_at = updates.expiresAt;
  if (updates.reason !== undefined) mergeFields.reason = updates.reason;
  if (updates.lastEventTimeMs !== undefined)
    mergeFields.last_event_time_ms = updates.lastEventTimeMs;
  if (updates.carrierLastPolledAt !== undefined)
    mergeFields.carrier_last_polled_at = updates.carrierLastPolledAt;

  if (
    updates.active !== undefined ||
    updates.source !== undefined ||
    updates.reason !== undefined
  ) {
    mergeFields.last_changed_at = now;
  }

  await db('entitlements')
    .insert({
      user_id: userId,
      active: updates.active ?? false,
      source: updates.source ?? EntitlementSource.NONE,
      expires_at: updates.expiresAt ?? null,
      reason: updates.reason ?? null,
      last_event_time_ms: updates.lastEventTimeMs ?? 0,
      last_changed_at: now,
      created_at: now,
      updated_at: now,
    })
    .onConflict('user_id')
    .merge(mergeFields);
}
