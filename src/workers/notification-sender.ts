import { getDb } from '../db';
import { config } from '../config';
import { checkApproachingExpirations } from '../services/notification';

export async function sendDueNotifications(): Promise<number> {
  const db = getDb();

  const sent = await db.transaction(async (trx) => {
    // SKIP LOCKED + entitlement sanity join:
    // Only pick up notifications where the entitlement is still expiring within 24h
    const due = await trx.raw(
      `SELECT n.id, n.user_id, n.type, n.scheduled_for, n.for_expires_at
       FROM notifications n
       JOIN entitlements e ON e.user_id = n.user_id
       WHERE n.scheduled_for <= NOW()
         AND n.sent_at IS NULL
         AND e.active = true
         AND e.expires_at <= NOW() + INTERVAL '24 hours'
       FOR UPDATE OF n SKIP LOCKED
       LIMIT 100`,
    );

    const rows = due.rows as Array<{ id: number }>;
    if (rows.length === 0) return 0;

    const ids = rows.map((r) => r.id);

    await trx('notifications')
      .whereIn('id', ids)
      .update({ sent_at: new Date() });

    return ids.length;
  });

  return sent;
}

let senderInterval: ReturnType<typeof setInterval> | null = null;
let checkerInterval: ReturnType<typeof setInterval> | null = null;

export function startNotificationWorkers(): void {
  const runSender = () => {
    sendDueNotifications().catch((err) => {
      console.error('Notification sender failed:', err);
    });
  };

  const runChecker = () => {
    checkApproachingExpirations().catch((err) => {
      console.error('Notification checker failed:', err);
    });
  };

  runSender();
  runChecker();

  senderInterval = setInterval(runSender, config.notificationCheckIntervalMs);
  checkerInterval = setInterval(
    runChecker,
    config.notificationCheckIntervalMs,
  );
}

export function stopNotificationWorkers(): void {
  if (senderInterval) {
    clearInterval(senderInterval);
    senderInterval = null;
  }
  if (checkerInterval) {
    clearInterval(checkerInterval);
    checkerInterval = null;
  }
}
