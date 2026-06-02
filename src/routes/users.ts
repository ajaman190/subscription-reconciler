import { FastifyInstance } from 'fastify';
import { getEntitlement } from '../services/entitlement';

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
}
