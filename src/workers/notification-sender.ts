import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { notifications, entitlements } from '../db/schema';
import { config } from '../config';
import { checkApproachingExpirations } from '../services/notification';

export async function sendDueNotifications(): Promise<number> {
  const db = getDb();

  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .innerJoin(entitlements, eq(entitlements.userId, notifications.userId))
      .where(
        and(
          lte(notifications.scheduledFor, sql`now()`),
          isNull(notifications.sentAt),
          eq(entitlements.active, true),
          lte(entitlements.expiresAt, sql`now() + interval '24 hours'`),
        ),
      )
      .for('update', { of: notifications, skipLocked: true })
      .limit(100);

    if (due.length === 0) return 0;

    const ids = due.map((r) => r.id);

    await tx
      .update(notifications)
      .set({ sentAt: new Date() })
      .where(inArray(notifications.id, ids));

    return ids.length;
  });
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
  checkerInterval = setInterval(runChecker, config.notificationCheckIntervalMs);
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
