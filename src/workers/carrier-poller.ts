import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { entitlements } from '../db/schema';
import { EntitlementSource } from '../types';
import { config } from '../config';
import { pollCarrierForUser, processCarrierPollResult } from '../services/carrier';

export type PollFn = (
  userId: string,
  carrierBaseUrl: string,
) => Promise<'active' | 'inactive' | 'api_error'>;

async function processInBatches<T>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.all(items.slice(i, i + batchSize).map(fn));
  }
}

export async function runCarrierPollingCycle(
  pollFn: PollFn = pollCarrierForUser,
): Promise<{ polled: number; skipped: number }> {
  const db = getDb();

  // Phase 1: Claim a batch of due CARRIER users (fast transaction)
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ userId: entitlements.userId })
      .from(entitlements)
      .where(
        and(
          eq(entitlements.source, EntitlementSource.CARRIER),
          or(
            isNull(entitlements.carrierLastPolledAt),
            lt(entitlements.carrierLastPolledAt, sql`now() - interval '5 minutes'`),
          ),
        ),
      )
      .limit(config.carrierPollBatchSize)
      .for('update', { skipLocked: true });

    const userIds = rows.map((r) => r.userId);

    if (userIds.length > 0) {
      await tx
        .update(entitlements)
        .set({ carrierLastPolledAt: new Date() })
        .where(inArray(entitlements.userId, userIds));
    }

    return userIds;
  });

  if (claimed.length === 0) {
    return { polled: 0, skipped: 0 };
  }

  // Phase 2: External HTTP calls (no DB locks held)
  const results = new Map<string, 'active' | 'inactive' | 'api_error'>();

  await processInBatches(
    claimed,
    config.carrierConcurrencyLimit,
    async (userId) => {
      const status = await pollFn(userId, config.carrierBaseUrl);
      results.set(userId, status);
    },
  );

  // Phase 3: Record results (per-user transactions with source guard)
  let polled = 0;
  let skipped = 0;

  for (const [userId, status] of results) {
    if (status === 'api_error') {
      skipped++;
      continue;
    }
    await db.transaction(async (tx) => {
      await processCarrierPollResult(userId, status, tx);
    });
    polled++;
  }

  return { polled, skipped };
}

let pollerInterval: ReturnType<typeof setInterval> | null = null;

export function startCarrierPoller(): void {
  const run = () => {
    runCarrierPollingCycle().catch((err) => {
      console.error('Carrier polling cycle failed:', err);
    });
  };

  run();
  pollerInterval = setInterval(run, config.carrierPollIntervalMs);
}

export function stopCarrierPoller(): void {
  if (pollerInterval) {
    clearInterval(pollerInterval);
    pollerInterval = null;
  }
}
