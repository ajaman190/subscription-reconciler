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

export interface EntitlementResponse {
  active: boolean;
  source: EntitlementSource;
  expiresAt: string | null;
  lastChangedAt: string | null;
  reason: string | null;
}
