import { and, eq } from 'drizzle-orm';
import { getDb, type DbOrTx } from '../db';
import { entitlements } from '../db/schema';
import { EntitlementSource } from '../types';
import { getEntitlement } from './entitlement';
import { logStateTransition, buildNextState } from './audit';

export async function pollCarrierForUser(
  userId: string,
  carrierBaseUrl: string,
): Promise<'active' | 'inactive' | 'api_error'> {
  try {
    const url = `${carrierBaseUrl}/mock/carrier/plan?userId=${encodeURIComponent(userId)}`;
    const response = await fetch(url);
    if (!response.ok) return 'api_error';
    const data = (await response.json()) as { status: string };
    if (data.status === 'active' || data.status === 'inactive') {
      return data.status;
    }
    return 'api_error';
  } catch {
    return 'api_error';
  }
}

export async function processCarrierPollResult(
  userId: string,
  status: 'active' | 'inactive' | 'api_error',
  db: DbOrTx = getDb(),
): Promise<number> {
  if (status === 'api_error') return 0;

  const now = new Date();
  const previous = await getEntitlement(userId, db);
  const newActive = status === 'active';
  const newReason = status === 'active' ? 'CARRIER_ACTIVE' : 'CARRIER_INACTIVE';

  const result = await db
    .update(entitlements)
    .set({ active: newActive, reason: newReason, lastChangedAt: now, updatedAt: now })
    .where(
      and(eq(entitlements.userId, userId), eq(entitlements.source, EntitlementSource.CARRIER)),
    )
    .returning({ userId: entitlements.userId });

  if (result.length > 0 && previous) {
    await logStateTransition(
      userId,
      null,
      EntitlementSource.CARRIER,
      previous,
      buildNextState({ active: newActive, source: EntitlementSource.CARRIER, reason: newReason }),
      db,
    );
  }

  return result.length;
}
