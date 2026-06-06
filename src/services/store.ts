import { getDb } from '../db';
import { storeEvents } from '../db/schema';
import { StoreEvent, StoreEventType, EntitlementSource } from '../types';
import { getEntitlementForUpdate, upsertEntitlement } from './entitlement';
import { scheduleExpirationNotification, clearPendingNotifications } from './notification';
import { logStateTransition, buildNextState } from './audit';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export interface ProcessResult {
  status: 'processed' | 'duplicate' | 'ignored';
  reason?: string;
}

function computeStateTransition(event: StoreEvent): {
  active: boolean;
  reason: string;
  expiresAt?: Date | null;
} {
  const expiresAt = new Date(event.eventTimeMs + THIRTY_DAYS_MS);

  switch (event.type) {
    case StoreEventType.INITIAL_PURCHASE:
      return { active: true, reason: 'INITIAL_PURCHASE', expiresAt };
    case StoreEventType.RENEWAL:
      return { active: true, reason: 'RENEWAL', expiresAt };
    case StoreEventType.UN_CANCELLATION:
      return { active: true, reason: 'UN_CANCELLATION', expiresAt };
    case StoreEventType.CANCELLATION:
      return { active: true, reason: 'CANCELLATION' };
    case StoreEventType.BILLING_ISSUE:
      return { active: true, reason: 'BILLING_ISSUE' };
    case StoreEventType.EXPIRATION:
      return { active: false, reason: 'EXPIRATION', expiresAt: new Date(event.eventTimeMs) };
  }
}

export async function processStoreEvent(event: StoreEvent): Promise<ProcessResult> {
  const db = getDb();

  return db.transaction(async (tx) => {
    // Step 1: Idempotency, empty result means event_id already recorded
    const inserted = await tx
      .insert(storeEvents)
      .values({
        eventId: event.eventId,
        userId: event.userId,
        type: event.type,
        eventTimeMs: event.eventTimeMs,
        productId: event.productId,
      })
      .onConflictDoNothing()
      .returning({ eventId: storeEvents.eventId });

    if (inserted.length === 0) {
      return { status: 'duplicate' as const };
    }

    // Step 2: Lock current entitlement row
    const current = await getEntitlementForUpdate(event.userId, tx);

    // Step 3: Out-of-order check
    if (current && event.eventTimeMs <= current.lastEventTimeMs) {
      return { status: 'ignored' as const, reason: 'out_of_order' };
    }

    // Step 4: Source precedence
    if (
      current &&
      current.source !== EntitlementSource.STORE &&
      current.source !== EntitlementSource.NONE &&
      event.type !== StoreEventType.INITIAL_PURCHASE
    ) {
      return { status: 'ignored' as const, reason: 'source_mismatch' };
    }

    // Step 5: Compute new state
    const transition = computeStateTransition(event);

    // Step 5.5: CANCELLATION/BILLING_ISSUE require an existing period
    if (!('expiresAt' in transition) && transition.active && !current?.expiresAt) {
      return { status: 'ignored' as const, reason: 'no_active_period' };
    }

    // Step 6: Build update payload
    const updates: {
      active: boolean;
      source: EntitlementSource;
      reason: string;
      lastEventTimeMs: number;
      expiresAt?: Date | null;
    } = {
      active: transition.active,
      source: EntitlementSource.STORE,
      reason: transition.reason,
      lastEventTimeMs: event.eventTimeMs,
    };

    if ('expiresAt' in transition) {
      updates.expiresAt = transition.expiresAt;
    }

    // Step 7: Persist
    await upsertEntitlement(event.userId, updates, tx);

    // Step 8: Audit log for CANCELLATION/BILLING_ISSUE expiresAt is unchanged; carry it forward
    const auditExpiresAt =
      'expiresAt' in updates ? updates.expiresAt : (current?.expiresAt ?? null);
    await logStateTransition(
      event.userId,
      event.eventId,
      EntitlementSource.STORE,
      current,
      buildNextState({ ...updates, expiresAt: auditExpiresAt }),
      tx,
    );

    // Step 9: Notification handling
    const extendsExpiry =
      event.type === StoreEventType.RENEWAL ||
      event.type === StoreEventType.UN_CANCELLATION ||
      event.type === StoreEventType.INITIAL_PURCHASE;

    if (extendsExpiry) {
      await clearPendingNotifications(event.userId, tx);
    }

    if (transition.active && transition.expiresAt) {
      await scheduleExpirationNotification(event.userId, transition.expiresAt, tx);
    }

    return { status: 'processed' as const };
  });
}
