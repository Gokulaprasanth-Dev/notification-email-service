import { Queue } from 'bullmq';
import { getRedisOptions } from '@/config/redis.config';
import { EmailJobData } from '@/types/email.types';
import logger from '@/utils/logger';

// ─── Email Queue ───────────────────────────────────────────────────────────
// The Queue is responsible ONLY for adding jobs.
// The Worker (separate file, separate Redis connection) consumes them.
//
// defaultJobOptions:
//   attempts: 3       — BullMQ will retry a failed job up to 3 times
//   backoff: exponential — waits 2s, 4s, 8s between retries (avoids hammering SMTP)
//   removeOnComplete: 100 — keep last 100 completed jobs for queue-status API
//   removeOnFail: 200     — keep last 200 failed jobs for debugging

export const emailQueue = new Queue<EmailJobData>('email-queue', {
  connection: getRedisOptions(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 200 },
  },
});

// ─── Add Email Job ─────────────────────────────────────────────────────────
// Convenience wrapper used by the route handler.
// Returns the job so the route can grab the job ID for the response.

export async function addEmailJob(data: EmailJobData) {
  const job = await emailQueue.add('send-email', data);
  logger.info('Email job added to queue', { jobId: job.id, to: data.to });
  return job;
}
