export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  databaseUrl: process.env.DATABASE_URL || 'postgres://reconciler:reconciler@localhost:5432/reconciler',
  nodeEnv: process.env.NODE_ENV || 'development',
  carrierPollIntervalMs: parseInt(process.env.CARRIER_POLL_INTERVAL_MS || '300000', 10),
  carrierPollBatchSize: parseInt(process.env.CARRIER_POLL_BATCH_SIZE || '100', 10),
  carrierConcurrencyLimit: parseInt(process.env.CARRIER_CONCURRENCY_LIMIT || '20', 10),
  notificationCheckIntervalMs: parseInt(process.env.NOTIFICATION_CHECK_INTERVAL_MS || '60000', 10),
  carrierBaseUrl: process.env.CARRIER_BASE_URL || 'http://localhost:3000',
};
