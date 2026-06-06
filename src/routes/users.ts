import { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db';
import { auditLog } from '../db/schema';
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
        expiresAt: entitlement.expiresAt?.toISOString() ?? null,
        lastChangedAt: entitlement.lastChangedAt.toISOString(),
        reason: entitlement.reason,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/users/:id/timeline',
    async (request, reply) => {
      const entries = await getDb()
        .select()
        .from(auditLog)
        .where(eq(auditLog.userId, request.params.id))
        .orderBy(asc(auditLog.createdAt));

      const timeline = entries.map((entry) => ({
        timestamp: entry.createdAt.toISOString(),
        eventId: entry.eventId,
        source: entry.source,
        previousState: entry.previousState,
        nextState: entry.nextState,
      }));

      return reply.send({ userId: request.params.id, timeline });
    },
  );
}
