import { FastifyInstance } from 'fastify';
import { getEntitlement } from '../services/entitlement';
import { getDb } from '../db';

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>(
    '/users/:id/entitlement',
    async (request, reply) => {
      const entitlement = await getEntitlement(request.params.id);

      if (!entitlement) {
        return reply.send({
          active: false,
          source: 'NONE',
          expiresAt: null,
          lastChangedAt: null,
          reason: null,
        });
      }

      return reply.send({
        active: entitlement.active,
        source: entitlement.source,
        expiresAt: entitlement.expiresAt
          ? entitlement.expiresAt.toISOString()
          : null,
        lastChangedAt: entitlement.lastChangedAt.toISOString(),
        reason: entitlement.reason,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/users/:id/timeline',
    async (request, reply) => {
      const entries = await getDb()('audit_log')
        .where('user_id', request.params.id)
        .orderBy('created_at', 'asc')
        .select('*');

      const timeline = entries.map(
        (entry: Record<string, unknown>) => ({
          timestamp: (entry.created_at as Date).toISOString(),
          eventId: entry.event_id,
          source: entry.source,
          previousState: entry.previous_state,
          nextState: entry.next_state,
        }),
      );

      return reply.send({ userId: request.params.id, timeline });
    },
  );
}
