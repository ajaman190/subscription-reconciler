import { getDb } from '../db';
import { StoreEvent, StoreEventType, EntitlementSource } from '../types';
import { getEntitlementForUpdate, upsertEntitlement } from './entitlement';
import {
  scheduleExpirationNotification,
  clearPendingNotifications,
} from './notification';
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
      return {
        active: false,
        reason: 'EXPIRATION',
        expiresAt: new Date(event.eventTimeMs),
      };
  }
}

export async function processStoreEvent(
  event: StoreEvent,
): Promise<ProcessResult> {
  const db = getDb();

  return db.transaction(async (trx) => {
    // Step 1: Idempotency — attempt to record the event
    try {
      await trx('store_events').insert({
        event_id: event.eventId,
        user_id: event.userId,
        type: event.type,
        event_time_ms: event.eventTimeMs,
        product_id: event.productId,
      });
    } catch (err: unknown) {
      if ((err as Record<string, unknown>).code === '23505') {
        return { status: 'duplicate' as const };
      }
      throw err;
    }

    // Step 2: Lock current entitlement row (if exists)
    const current = await getEntitlementForUpdate(event.userId, trx);

    // Step 3: Out-of-order check
    if (current && event.eventTimeMs <= current.lastEventTimeMs) {
      return { status: 'ignored' as const, reason: 'out_of_order' };
    }

    // Step 4: Source precedence: only INITIAL_PURCHASE can override another channel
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
    await upsertEntitlement(event.userId, updates, trx);

    // Step 8: Audit log
    await logStateTransition(
      event.userId,
      event.eventId,
      EntitlementSource.STORE,
      current,
      buildNextState(updates),
      trx,
    );

    // Step 9: Notification handling (within same transaction)
    const extendsExpiry =
      event.type === StoreEventType.RENEWAL ||
      event.type === StoreEventType.UN_CANCELLATION ||
      event.type === StoreEventType.INITIAL_PURCHASE;

    if (extendsExpiry) {
      await clearPendingNotifications(event.userId, trx);
    }

    if (transition.active && transition.expiresAt) {
      await scheduleExpirationNotification(
        event.userId,
        transition.expiresAt,
        trx,
      );
    }

    return { status: 'processed' as const };
  });
}
