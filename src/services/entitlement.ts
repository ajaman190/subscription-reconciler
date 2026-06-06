import { eq } from 'drizzle-orm';
import { getDb, type DbOrTx } from '../db';
import { entitlements, type Entitlement } from '../db/schema';
import { EntitlementSource } from '../types';

export async function getEntitlement(
  userId: string,
  db: DbOrTx = getDb(),
): Promise<Entitlement | null> {
  const rows = await db
    .select()
    .from(entitlements)
    .where(eq(entitlements.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getEntitlementForUpdate(
  userId: string,
  db: DbOrTx = getDb(),
): Promise<Entitlement | null> {
  const rows = await db
    .select()
    .from(entitlements)
    .where(eq(entitlements.userId, userId))
    .for('update')
    .limit(1);
  return rows[0] ?? null;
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
  db: DbOrTx = getDb(),
): Promise<void> {
  const now = new Date();

  const isStateChange =
    updates.active !== undefined ||
    updates.source !== undefined ||
    updates.reason !== undefined;

  const conflictSet = {
    updatedAt: now,
    ...(isStateChange && { lastChangedAt: now }),
    ...(updates.active !== undefined && { active: updates.active }),
    ...(updates.source !== undefined && { source: updates.source }),
    ...('expiresAt' in updates && { expiresAt: updates.expiresAt }),
    ...(updates.reason !== undefined && { reason: updates.reason }),
    ...(updates.lastEventTimeMs !== undefined && { lastEventTimeMs: updates.lastEventTimeMs }),
    ...(updates.carrierLastPolledAt !== undefined && {
      carrierLastPolledAt: updates.carrierLastPolledAt,
    }),
  };

  await db
    .insert(entitlements)
    .values({
      userId,
      active: updates.active ?? false,
      source: updates.source ?? EntitlementSource.NONE,
      expiresAt: updates.expiresAt ?? null,
      reason: updates.reason ?? null,
      lastEventTimeMs: updates.lastEventTimeMs ?? 0,
      lastChangedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: entitlements.userId,
      set: conflictSet,
    });
}
