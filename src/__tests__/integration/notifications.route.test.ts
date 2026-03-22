import express from 'express';
// FIX: removed unused 'createServer' import (was imported but never used,
// causing a TypeScript warning under strict mode)
import supertest from 'supertest';

// ─── Mock all Redis / Socket.IO dependencies ──────────────────────────────
jest.mock('@/queues/email.queue', () => ({
  addEmailJob: jest.fn(),
  emailQueue: {
    getJobCounts: jest.fn(),
    close: jest.fn(),
  },
}));

jest.mock('@/socket/notification.gateway', () => ({
  initSocketServer: jest.fn(),
  emitStatus: jest.fn(),
}));

import notificationsRouter from '@/routes/notifications.route';
import queueRouter from '@/routes/queue.route';
import { addEmailJob } from '@/queues/email.queue';
import { emitStatus } from '@/socket/notification.gateway';
import { emailQueue } from '@/queues/email.queue';
import { EmailJobStatus } from '@/types/email.types';

const mockAddEmailJob = addEmailJob as jest.Mock;
const mockEmitStatus = emitStatus as jest.Mock;
const mockGetJobCounts = (emailQueue as any).getJobCounts as jest.Mock;

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/notifications', notificationsRouter);
  app.use('/notifications', queueRouter);
  return app;
}

// ─── POST /notifications/email ─────────────────────────────────────────────

describe('POST /notifications/email', () => {
  let request: ReturnType<typeof supertest>;

  beforeAll(() => {
    request = supertest(buildApp());
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const validBody = {
    to: 'user@example.com',
    subject: 'Welcome',
    message: 'Welcome to the platform',
  };

  // ── Happy path ──────────────────────────────────────────────────────────

  it('returns 202 with jobId for a valid request', async () => {
    mockAddEmailJob.mockResolvedValueOnce({ id: 'job-1' });

    const res = await request.post('/notifications/email').send(validBody);

    expect(res.status).toBe(202);
    expect(res.body.jobId).toBe('job-1');
    expect(res.body.message).toMatch(/queued/i);
  });

  it('calls addEmailJob with the correct payload', async () => {
    mockAddEmailJob.mockResolvedValueOnce({ id: 'job-2' });

    await request.post('/notifications/email').send(validBody);

    expect(mockAddEmailJob).toHaveBeenCalledWith({
      to: 'user@example.com',
      subject: 'Welcome',
      message: 'Welcome to the platform',
    });
  });

  it('calls emitStatus with QUEUED status after adding job', async () => {
    mockAddEmailJob.mockResolvedValueOnce({ id: 'job-3' });

    await request.post('/notifications/email').send(validBody);

    expect(mockEmitStatus).toHaveBeenCalledWith(
      'user@example.com',
      EmailJobStatus.QUEUED,
      'job-3'
    );
  });

  // ── Validation failures — 400 ───────────────────────────────────────────

  it('returns 400 when "to" is missing', async () => {
    const res = await request.post('/notifications/email').send({ subject: 'Hi', message: 'Hi' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/validation/i);
    expect(res.body.details.to).toBeDefined();
  });

  it('returns 400 when "to" is not a valid email', async () => {
    const res = await request.post('/notifications/email').send({ to: 'not-email', subject: 'Hi', message: 'Hi' });
    expect(res.status).toBe(400);
    expect(res.body.details.to).toBeDefined();
  });

  it('returns 400 when "subject" is an empty string', async () => {
    const res = await request.post('/notifications/email').send({ ...validBody, subject: '' });
    expect(res.status).toBe(400);
    expect(res.body.details.subject).toBeDefined();
  });

  it('returns 400 when "message" is missing', async () => {
    const res = await request.post('/notifications/email').send({ to: 'user@example.com', subject: 'Hi' });
    expect(res.status).toBe(400);
    expect(res.body.details.message).toBeDefined();
  });

  it('returns 400 when body is completely empty', async () => {
    const res = await request.post('/notifications/email').send({});
    expect(res.status).toBe(400);
  });

  it('returns 400 when subject exceeds 200 characters', async () => {
    const res = await request.post('/notifications/email').send({ ...validBody, subject: 'A'.repeat(201) });
    expect(res.status).toBe(400);
    expect(res.body.details.subject).toBeDefined();
  });

  it('returns 400 when message exceeds 5000 characters', async () => {
    const res = await request.post('/notifications/email').send({ ...validBody, message: 'B'.repeat(5001) });
    expect(res.status).toBe(400);
    expect(res.body.details.message).toBeDefined();
  });

  it('does NOT call addEmailJob when validation fails', async () => {
    await request.post('/notifications/email').send({ to: 'bad' });
    expect(mockAddEmailJob).not.toHaveBeenCalled();
  });

  // ── 500 error handling ──────────────────────────────────────────────────

  it('returns 500 when addEmailJob throws', async () => {
    mockAddEmailJob.mockRejectedValueOnce(new Error('Redis connection lost'));
    const res = await request.post('/notifications/email').send(validBody);
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/failed to queue/i);
  });

  it('does NOT call emitStatus when addEmailJob throws', async () => {
    mockAddEmailJob.mockRejectedValueOnce(new Error('Redis down'));
    await request.post('/notifications/email').send(validBody);
    expect(mockEmitStatus).not.toHaveBeenCalled();
  });

  // ── Content-Type ────────────────────────────────────────────────────────

  it('returns 400 when Content-Type is not application/json', async () => {
    const res = await request
      .post('/notifications/email')
      .set('Content-Type', 'text/plain')
      .send('to=user@example.com');
    // express.json() won't parse non-JSON body → req.body is undefined → Zod fails
    expect(res.status).toBe(400);
  });
});

// ─── GET /notifications/queue-status ───────────────────────────────────────

describe('GET /notifications/queue-status', () => {
  let request: ReturnType<typeof supertest>;

  beforeAll(() => {
    request = supertest(buildApp());
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns 200 with all four queue counters', async () => {
    mockGetJobCounts.mockResolvedValueOnce({ waiting: 5, active: 2, completed: 10, failed: 1 });
    const res = await request.get('/notifications/queue-status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ waiting: 5, active: 2, completed: 10, failed: 1 });
  });

  it('returns 0 for missing counters instead of undefined', async () => {
    mockGetJobCounts.mockResolvedValueOnce({});
    const res = await request.get('/notifications/queue-status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ waiting: 0, active: 0, completed: 0, failed: 0 });
  });

  it('returns 500 when queue.getJobCounts throws', async () => {
    mockGetJobCounts.mockRejectedValueOnce(new Error('Redis unavailable'));
    const res = await request.get('/notifications/queue-status');
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/queue status/i);
  });
});
