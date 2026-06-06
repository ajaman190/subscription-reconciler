export const config = {
  port: Number.parseInt(process.env.PORT || '3000', 10),
  databaseUrl: process.env.DATABASE_URL || '',
  nodeEnv: process.env.NODE_ENV || 'development',
  carrierPollIntervalMs: Number.parseInt(process.env.CARRIER_POLL_INTERVAL_MS || '300000', 10),
  carrierPollBatchSize: Number.parseInt(process.env.CARRIER_POLL_BATCH_SIZE || '100', 10),
  carrierConcurrencyLimit: Number.parseInt(process.env.CARRIER_CONCURRENCY_LIMIT || '20', 10),
  notificationCheckIntervalMs: Number.parseInt(process.env.NOTIFICATION_CHECK_INTERVAL_MS || '60000', 10),
  carrierBaseUrl: process.env.CARRIER_BASE_URL || 'http://localhost:3000',
  webhookApiKey: process.env.WEBHOOK_API_KEY || '',
  testDatabaseUrl: process.env.TEST_DATABASE_URL || '',
};
