import { and, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import { getDb, type DbOrTx } from '../db';
import { notifications, entitlements } from '../db/schema';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export async function scheduleExpirationNotification(
  userId: string,
  expiresAt: Date,
  db: DbOrTx = getDb(),
): Promise<boolean> {
  const now = new Date();
  const timeUntilExpiry = expiresAt.getTime() - now.getTime();

  if (timeUntilExpiry <= 0 || timeUntilExpiry > TWENTY_FOUR_HOURS_MS) {
    return false;
  }

  await db
    .insert(notifications)
    .values({
      userId,
      type: 'PREMIUM_EXPIRES_SOON',
      scheduledFor: now,
      forExpiresAt: expiresAt,
    })
    .onConflictDoNothing();

  return true;
}

export async function clearPendingNotifications(
  userId: string,
  db: DbOrTx = getDb(),
): Promise<number> {
  const result = await db
    .delete(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.sentAt)))
    .returning({ id: notifications.id });

  return result.length;
}

export async function checkApproachingExpirations(): Promise<number> {
  const db = getDb();
  const now = new Date();
  const windowEnd = new Date(now.getTime() + TWENTY_FOUR_HOURS_MS);

  const expiring = await db
    .select({ userId: entitlements.userId, expiresAt: entitlements.expiresAt })
    .from(entitlements)
    .where(
      and(
        eq(entitlements.active, true),
        isNotNull(entitlements.expiresAt),
        gt(entitlements.expiresAt, now),
        lte(entitlements.expiresAt, windowEnd),
      ),
    );

  let scheduledCount = 0;
  for (const row of expiring) {
    if (!row.expiresAt) continue;
    scheduledCount += (await scheduleExpirationNotification(
      row.userId,
      row.expiresAt,
      db,
    )) ? 1 : 0;
  }

  return scheduledCount;
}
