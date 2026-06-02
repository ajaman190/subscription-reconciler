import { getDb } from '../db';

const CHUNK_SIZE = 1000;

export async function revokeMarketplaceEntitlements(
  userIds: string[],
): Promise<{ revoked: string[]; skipped: string[] }> {
  const db = getDb();
  const allRevoked: string[] = [];

  for (let i = 0; i < userIds.length; i += CHUNK_SIZE) {
    const chunk = userIds.slice(i, i + CHUNK_SIZE);
    const now = new Date();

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

    allRevoked.push(
      ...rows.map((r: Record<string, unknown>) => r.user_id as string),
    );
  }

  const revokedSet = new Set(allRevoked);
  const skipped = userIds.filter((id) => !revokedSet.has(id));

  return { revoked: allRevoked, skipped };
}
