import { buildApp } from './app';
import { config } from './config';
import { destroyDb } from './db';
import { startCarrierPoller, stopCarrierPoller } from './workers/carrier-poller';
import { startNotificationWorkers, stopNotificationWorkers } from './workers/notification-sender';

async function main() {
  const app = buildApp();

  await app.listen({ port: config.port, host: '0.0.0.0' });

  startCarrierPoller();
  startNotificationWorkers();

  async function shutdown(signal: string) {
    app.log.info(`Received ${signal}, shutting down gracefully`);
    stopCarrierPoller();
    stopNotificationWorkers();
    await app.close();
    await destroyDb();
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
}

main();
