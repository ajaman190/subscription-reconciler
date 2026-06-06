import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '../db';
import { entitlements } from '../db/schema';
import { EntitlementSource } from '../types';
import { logStateTransition, buildNextState } from './audit';

const CHUNK_SIZE = 1000;

export async function revokeMarketplaceEntitlements(
  userIds: string[],
): Promise<{ revoked: string[]; skipped: string[] }> {
  const db = getDb();
  const allRevoked: string[] = [];

  await db.transaction(async (tx) => {
    for (let i = 0; i < userIds.length; i += CHUNK_SIZE) {
      const chunk = userIds.slice(i, i + CHUNK_SIZE);
      const now = new Date();

      const previousStates = await tx
        .select()
        .from(entitlements)
        .where(
          and(
            inArray(entitlements.userId, chunk),
            eq(entitlements.source, EntitlementSource.MARKETPLACE),
          ),
        );

      const previousMap = new Map(previousStates.map((row) => [row.userId, row]));

      const revoked = await tx
        .update(entitlements)
        .set({ active: false, reason: 'MARKETPLACE_REVOKED', lastChangedAt: now, updatedAt: now })
        .where(
          and(
            inArray(entitlements.userId, chunk),
            eq(entitlements.source, EntitlementSource.MARKETPLACE),
          ),
        )
        .returning({ userId: entitlements.userId });

      const revokedIds = revoked.map((r) => r.userId);
      allRevoked.push(...revokedIds);

      for (const userId of revokedIds) {
        await logStateTransition(
          userId,
          null,
          EntitlementSource.MARKETPLACE,
          previousMap.get(userId) ?? null,
          buildNextState({ active: false, source: EntitlementSource.MARKETPLACE, reason: 'MARKETPLACE_REVOKED' }),
          tx,
        );
      }
    }
  });

  const revokedSet = new Set(allRevoked);
  return { revoked: allRevoked, skipped: userIds.filter((id) => !revokedSet.has(id)) };
}
