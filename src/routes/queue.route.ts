import { Router, Request, Response } from 'express';
import { emailQueue } from '@/queues/email.queue';
import logger from '@/utils/logger';

const router = Router();

// ─── GET /notifications/queue-status ──────────────────────────────────────
// Returns live counts from BullMQ for each job state.
// BullMQ reads these counts directly from Redis — no polling delay.
//
// waiting:   jobs sitting in queue, not yet picked up by a worker
// active:    jobs currently being processed by a worker
// completed: jobs that finished successfully
// failed:    jobs that exhausted all retry attempts

router.get('/queue-status', async (_req: Request, res: Response): Promise<void> => {
  try {
    const counts = await emailQueue.getJobCounts(
      'waiting',
      'active',
      'completed',
      'failed'
    );

    res.status(200).json({
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      completed: counts.completed ?? 0,
      failed: counts.failed ?? 0,
    });
  } catch (error) {
    logger.error('Failed to fetch queue status', { error });
    res.status(500).json({ error: 'Failed to fetch queue status' });
  }
});

export default router;
