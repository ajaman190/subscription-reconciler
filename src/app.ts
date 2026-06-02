import Fastify, { FastifyInstance } from 'fastify';
import { webhookRoutes } from './routes/webhooks';
import { mockRoutes } from './routes/mock';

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

  return app;
}
