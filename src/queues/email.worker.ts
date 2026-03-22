import { Worker, Job } from 'bullmq';
import { getRedisOptions } from '@/config/redis.config';
import { EmailJobData, EmailJobStatus } from '@/types/email.types';
import { sendEmail } from '@/services/mailer.service';
import { emitStatus } from '@/socket/notification.gateway';
import logger from '@/utils/logger';

// ─── Job Processor ─────────────────────────────────────────────────────────
// This function is called by BullMQ for every job dequeued from 'email-queue'.
// BullMQ handles the retry loop — if this throws, BullMQ marks the job as
// failed and will call this again (up to `attempts` times with backoff).

async function processEmailJob(job: Job<EmailJobData>): Promise<void> {
  const { to, subject, message } = job.data;

  logger.info('Processing email job', {
    jobId: job.id,
    attempt: job.attemptsMade + 1,
    to,
  });

  // Emit "processing" so connected clients see the job is being handled
  emitStatus(to, EmailJobStatus.PROCESSING, job.id);

  // Send the email — throws on failure, triggering BullMQ's retry mechanism
  await sendEmail({ to, subject, message });

  // Emit "sent" on success
  emitStatus(to, EmailJobStatus.SENT, job.id);

  logger.info('Email job completed', { jobId: job.id, to });
}

// ─── Worker ────────────────────────────────────────────────────────────────
// IMPORTANT: Worker uses its OWN Redis connection — never share with the Queue.
// concurrency: 5 means up to 5 jobs can be processed in parallel.

export const emailWorker = new Worker<EmailJobData>(
  'email-queue',
  processEmailJob,
  {
    connection: getRedisOptions(), // fresh connection, not the queue's
    concurrency: 5,
  }
);

// ─── Worker Event Listeners ────────────────────────────────────────────────
// These fire AFTER the processor function resolves or rejects.

emailWorker.on('completed', (job) => {
  logger.info('Worker: job completed', { jobId: job.id });
});

emailWorker.on('failed', (job, error) => {
  if (!job) return;

  // FIX: job.opts.attempts reflects only what was set on the individual job,
  // NOT the queue default. Fall back to 3 (our queue default) explicitly.
  // BullMQ sets attemptsMade to the total number of attempts tried so far,
  // so after the final attempt: attemptsMade === maxAttempts.
  const maxAttempts = job.opts.attempts ?? 3;
  const isFinalAttempt = job.attemptsMade >= maxAttempts;

  logger.error('Worker: job failed', {
    jobId: job.id,
    attemptsMade: job.attemptsMade,
    maxAttempts,
    isFinalAttempt,
    error: error.message,
  });

  // Only emit "failed" status after ALL retries are exhausted
  if (isFinalAttempt) {
    emitStatus(job.data.to, EmailJobStatus.FAILED, job.id, error.message);
  }
});

emailWorker.on('error', (error) => {
  logger.error('Worker: unexpected error', { error: error.message });
});

logger.info('Email worker initialized and listening for jobs');
