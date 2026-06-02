import { FastifyInstance } from 'fastify';
import { processStoreEvent } from '../services/store';
import { revokeMarketplaceEntitlements } from '../services/marketplace';
import { StoreEventType, StoreEvent } from '../types';

const storeWebhookSchema = {
  body: {
    type: 'object' as const,
    required: ['eventId', 'userId', 'type', 'eventTimeMs', 'productId'],
    properties: {
      eventId: { type: 'string' as const },
      userId: { type: 'string' as const },
      type: { type: 'string' as const, enum: Object.values(StoreEventType) },
      eventTimeMs: { type: 'number' as const },
      productId: { type: 'string' as const },
    },
  },
};

export async function webhookRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: StoreEvent }>(
    '/webhooks/store',
    { schema: storeWebhookSchema },
    async (request, reply) => {
      const { eventId, userId, type, eventTimeMs, productId } = request.body;

      const result = await processStoreEvent({
        eventId,
        userId,
        type,
        eventTimeMs,
        productId,
      });

      return reply.status(200).send({
        ...result,
        userId,
        eventId,
      });
    },
  );

  const marketplaceRevokeSchema = {
    body: {
      type: 'object' as const,
      required: ['userIds'],
      properties: {
        userIds: {
          type: 'array' as const,
          items: { type: 'string' as const },
          minItems: 1,
        },
      },
    },
  };

  app.post<{ Body: { userIds: string[] } }>(
    '/webhooks/marketplace/revoke',
    { schema: marketplaceRevokeSchema },
    async (request, reply) => {
      const { userIds } = request.body;
      const result = await revokeMarketplaceEntitlements(userIds);
      return reply.status(200).send(result);
    },
  );
}
