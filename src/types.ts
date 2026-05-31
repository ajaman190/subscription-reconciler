export enum StoreEventType {
  INITIAL_PURCHASE = 'INITIAL_PURCHASE',
  RENEWAL = 'RENEWAL',
  CANCELLATION = 'CANCELLATION',
  BILLING_ISSUE = 'BILLING_ISSUE',
  EXPIRATION = 'EXPIRATION',
  UN_CANCELLATION = 'UN_CANCELLATION',
}

export enum EntitlementSource {
  STORE = 'STORE',
  CARRIER = 'CARRIER',
  MARKETPLACE = 'MARKETPLACE',
  NONE = 'NONE',
}

export interface StoreEvent {
  eventId: string;
  userId: string;
  type: StoreEventType;
  eventTimeMs: number;
  productId: string;
}

export interface Entitlement {
  userId: string;
  active: boolean;
  source: EntitlementSource;
  expiresAt: Date | null;
  lastChangedAt: Date;
  reason: string | null;
  lastEventTimeMs: number;
  carrierLastPolledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EntitlementResponse {
  active: boolean;
  source: EntitlementSource;
  expiresAt: string | null;
  lastChangedAt: string | null;
  reason: string | null;
}

export interface Notification {
  id: number;
  userId: string;
  type: string;
  scheduledFor: Date;
  sentAt: Date | null;
  forExpiresAt: Date;
  createdAt: Date;
}

export interface AuditLogEntry {
  id: number;
  userId: string;
  eventId: string | null;
  source: EntitlementSource;
  previousState: Record<string, unknown> | null;
  nextState: Record<string, unknown>;
  createdAt: Date;
}
