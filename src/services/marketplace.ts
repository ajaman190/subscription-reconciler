import { getDb } from '../db';
import { EntitlementSource } from '../types';
import { logStateTransition, buildNextState } from './audit';

const CHUNK_SIZE = 1000;

export async function revokeMarketplaceEntitlements(
  userIds: string[],
): Promise<{ revoked: string[]; skipped: string[] }> {
  const db = getDb();
  const allRevoked: string[] = [];

  for (let i = 0; i < userIds.length; i += CHUNK_SIZE) {
    const chunk = userIds.slice(i, i + CHUNK_SIZE);
    const now = new Date();

    // Capture previous state for audit log before updating
    const previousStates = await db('entitlements')
      .whereIn('user_id', chunk)
      .andWhere('source', 'MARKETPLACE')
      .select('*');

    const previousMap = new Map(
      previousStates.map((row: Record<string, unknown>) => [
        row.user_id as string,
        row,
      ]),
    );

    const rows = await db('entitlements')
      .whereIn('user_id', chunk)
      .andWhere('source', 'MARKETPLACE')
      .update({
        active: false,
        reason: 'MARKETPLACE_REVOKED',
        last_changed_at: now,
        updated_at: now,
      })
      .returning('user_id');

    const revokedIds = rows.map(
      (r: Record<string, unknown>) => r.user_id as string,
    );
    allRevoked.push(...revokedIds);

    // Audit log for each revoked user
    for (const userId of revokedIds) {
      const prev = previousMap.get(userId);
      await logStateTransition(
        userId,
        null,
        EntitlementSource.MARKETPLACE,
        prev
          ? {
              userId: prev.user_id as string,
              active: prev.active as boolean,
              source: prev.source as EntitlementSource,
              expiresAt: prev.expires_at as Date | null,
              lastChangedAt: prev.last_changed_at as Date,
              reason: prev.reason as string | null,
              lastEventTimeMs: prev.last_event_time_ms as number,
              carrierLastPolledAt: prev.carrier_last_polled_at as Date | null,
              createdAt: prev.created_at as Date,
              updatedAt: prev.updated_at as Date,
            }
          : null,
        buildNextState({
          active: false,
          source: EntitlementSource.MARKETPLACE,
          reason: 'MARKETPLACE_REVOKED',
        }),
      );
    }
  }

  const revokedSet = new Set(allRevoked);
  const skipped = userIds.filter((id) => !revokedSet.has(id));

  return { revoked: allRevoked, skipped };
}
