import { getDb, type DbOrTx } from '../db';
import { auditLog, type Entitlement, type StateSnapshot } from '../db/schema';
import { EntitlementSource } from '../types';

function snapshotFromEntitlement(ent: Entitlement): StateSnapshot {
  return {
    active: ent.active,
    source: ent.source,
    reason: ent.reason,
    expiresAt: ent.expiresAt ? ent.expiresAt.toISOString() : null,
  };
}

export function buildNextState(updates: {
  active?: boolean;
  source?: EntitlementSource;
  reason?: string;
  expiresAt?: Date | null;
}): StateSnapshot {
  return {
    active: updates.active ?? false,
    source: updates.source ?? 'NONE',
    reason: updates.reason ?? null,
    expiresAt: updates.expiresAt ? updates.expiresAt.toISOString() : null,
  };
}

export async function logStateTransition(
  userId: string,
  eventId: string | null,
  source: EntitlementSource,
  previousState: Entitlement | null,
  nextState: StateSnapshot,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.insert(auditLog).values({
    userId,
    eventId,
    source,
    previousState: previousState ? snapshotFromEntitlement(previousState) : null,
    nextState,
  });
}
