import { Router, Request, Response } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { addEmailJob } from '@/queues/email.queue';
import { emitStatus } from '@/socket/notification.gateway';
import { EmailJobStatus } from '@/types/email.types';
import logger from '@/utils/logger';

const router = Router();

// ─── Rate Limiter ──────────────────────────────────────────────────────────
// FIX: Without this, a single client can flood the Redis queue with millions
// of jobs. Limit to 100 requests per 15 minutes per IP address.
const emailRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  standardHeaders: true,  // Return rate limit info in RateLimit-* headers
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// ─── Request Validation Schema ─────────────────────────────────────────────
// Zod validates and type-narrows the request body in one step.

const emailSchema = z.object({
  to: z.string().email({ message: 'Invalid email address' }),
  subject: z.string().min(1, { message: 'Subject is required' }).max(200),
  message: z.string().min(1, { message: 'Message is required' }).max(5000),
});

// ─── POST /notifications/email ─────────────────────────────────────────────
// 1. Rate limit check
// 2. Validate request body
// 3. Push job to Redis queue (non-blocking)
// 4. Emit "queued" WebSocket event
// 5. Return 202 Accepted immediately — email is processed in background

router.post('/email', emailRateLimiter, async (req: Request, res: Response): Promise<void> => {
  // Validate input
  const result = emailSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: result.error.flatten().fieldErrors,
    });
    return;
  }

  const { to, subject, message } = result.data;

  try {
    // Add job to BullMQ queue — this returns immediately
    const job = await addEmailJob({ to, subject, message });

    // Notify connected clients that the job is queued
    emitStatus(to, EmailJobStatus.QUEUED, job.id);

    // 202 Accepted: request is valid and job is queued, but not yet processed
    res.status(202).json({
      message: 'Email queued successfully',
      jobId: job.id,
    });
  } catch (error) {
    logger.error('Failed to queue email job', { error });
    res.status(500).json({ error: 'Failed to queue email job' });
  }
});

export default router;
