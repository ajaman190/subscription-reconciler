import { getDb } from '../db';
import { config } from '../config';
import {
  pollCarrierForUser,
  processCarrierPollResult,
} from '../services/carrier';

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
  const claimed: string[] = await db.transaction(async (trx) => {
    const rows = await trx.raw(
      `SELECT user_id FROM entitlements
       WHERE source = 'CARRIER'
         AND (carrier_last_polled_at IS NULL
              OR carrier_last_polled_at < NOW() - INTERVAL '5 minutes')
       LIMIT ?
       FOR UPDATE SKIP LOCKED`,
      [config.carrierPollBatchSize],
    );

    const userIds: string[] = rows.rows.map(
      (r: Record<string, unknown>) => r.user_id as string,
    );

    if (userIds.length > 0) {
      await trx('entitlements')
        .whereIn('user_id', userIds)
        .update({ carrier_last_polled_at: new Date() });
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

  // Phase 3: Record results (fast transactions, with source guard)
  let polled = 0;
  let skipped = 0;

  for (const [userId, status] of results) {
    if (status === 'api_error') {
      skipped++;
      continue;
    }
    await processCarrierPollResult(userId, status);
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
