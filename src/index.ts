import { buildApp } from './app';
import { config } from './config';
import { startCarrierPoller } from './workers/carrier-poller';

async function main() {
  const app = buildApp();

  await app.listen({ port: config.port, host: '0.0.0.0' });

  startCarrierPoller();
}

main();
