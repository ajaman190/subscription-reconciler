import { Knex } from 'knex';
import { getDb } from '../db';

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
  trx?: Knex.Transaction,
): Promise<number> {
  if (status === 'api_error') return 0;

  const db = trx || getDb();
  const now = new Date();

  const updated = await db('entitlements')
    .where('user_id', userId)
    .andWhere('source', 'CARRIER')
    .update({
      active: status === 'active',
      reason: status === 'active' ? 'CARRIER_ACTIVE' : 'CARRIER_INACTIVE',
      last_changed_at: now,
      updated_at: now,
    });

  return updated;
}
