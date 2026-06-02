import { Knex } from 'knex';
import { getDb } from '../db';
import { Entitlement, EntitlementSource } from '../types';

interface StateSnapshot {
  active: boolean;
  source: string;
  reason: string | null;
  expiresAt: string | null;
}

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
  trx?: Knex.Transaction,
): Promise<void> {
  const db = trx || getDb();

  await db('audit_log').insert({
    user_id: userId,
    event_id: eventId,
    source,
    previous_state: previousState
      ? JSON.stringify(snapshotFromEntitlement(previousState))
      : null,
    next_state: JSON.stringify(nextState),
  });
}
