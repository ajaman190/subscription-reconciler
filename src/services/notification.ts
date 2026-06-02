import { Knex } from 'knex';
import { getDb } from '../db';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export async function scheduleExpirationNotification(
  userId: string,
  expiresAt: Date,
  trx?: Knex.Transaction,
): Promise<boolean> {
  const db = trx || getDb();
  const now = new Date();
  const timeUntilExpiry = expiresAt.getTime() - now.getTime();

  if (timeUntilExpiry <= 0 || timeUntilExpiry > TWENTY_FOUR_HOURS_MS) {
    return false;
  }

  try {
    await db('notifications')
      .insert({
        user_id: userId,
        type: 'PREMIUM_EXPIRES_SOON',
        scheduled_for: now,
        for_expires_at: expiresAt,
      })
      .onConflict(['user_id', 'type', 'for_expires_at'])
      .ignore();

    return true;
  } catch {
    return false;
  }
}

export async function clearPendingNotifications(
  userId: string,
  trx?: Knex.Transaction,
): Promise<number> {
  const db = trx || getDb();

  return db('notifications')
    .where('user_id', userId)
    .whereNull('sent_at')
    .delete();
}

export async function checkApproachingExpirations(): Promise<number> {
  const db = getDb();
  const now = new Date();
  const windowEnd = new Date(now.getTime() + TWENTY_FOUR_HOURS_MS);

  const expiring = await db('entitlements')
    .where('active', true)
    .whereNotNull('expires_at')
    .where('expires_at', '>', now)
    .where('expires_at', '<=', windowEnd)
    .select('user_id', 'expires_at');

  let scheduled = 0;
  for (const row of expiring) {
    const result = await scheduleExpirationNotification(
      row.user_id,
      row.expires_at,
    );
    if (result) scheduled++;
  }

  return scheduled;
}
