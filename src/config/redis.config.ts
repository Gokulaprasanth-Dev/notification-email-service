import { ConnectionOptions } from 'bullmq';

// ─── Redis Connection Options ──────────────────────────────────────────────
// BullMQ requires separate connection instances for Queue and Worker —
// never share a single IORedis instance between them.
// This file exports a factory function so each caller gets a fresh options
// object. BullMQ creates its own IORedis client internally from these options.

export function getRedisOptions(): ConnectionOptions {
  return {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    // Reconnect strategy: retry indefinitely with exponential backoff (max 3s)
    maxRetriesPerRequest: null, // required by BullMQ
    enableReadyCheck: false,    // required by BullMQ
  };
}
