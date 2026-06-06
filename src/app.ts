import Fastify, { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { webhookRoutes } from './routes/webhooks';
import { mockRoutes } from './routes/mock';
import { userRoutes } from './routes/users';
import { config } from './config';

interface AppOptions {
  logger?: boolean;
}

export function buildApp(opts: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ?? true,
  });

  app.get('/health', async () => {
    return { status: 'ok' };
  });

  app.register(webhookRoutes);
  app.register(mockRoutes);
  app.register(userRoutes);

  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!config.webhookApiKey) return; // auth disabled if key not set
    if (!request.url.startsWith('/webhooks/')) return; // only protect webhooks

    const authHeader = request.headers['authorization'];
    if (authHeader !== `Bearer ${config.webhookApiKey}`) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });

  return app;
}
