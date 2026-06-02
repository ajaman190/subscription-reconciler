import { FastifyInstance } from 'fastify';

export async function mockRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { userId?: string } }>(
    '/mock/carrier/plan',
    {
      schema: {
        querystring: {
          type: 'object' as const,
          required: ['userId'],
          properties: {
            userId: { type: 'string' as const },
          },
        },
      },
    },
    async (_request, reply) => {
      const rand = Math.random();

      if (rand < 0.05) {
        return reply.status(500).send({ status: 'api_error' });
      }
      if (rand < 0.15) {
        return reply.send({ status: 'inactive' });
      }
      return reply.send({ status: 'active' });
    },
  );
}
