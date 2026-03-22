import express from 'express';
import supertest from 'supertest';

// ─── Mocks ─────────────────────────────────────────────────────────────────
jest.mock('@/queues/email.queue', () => ({
  addEmailJob: jest.fn(),
  emailQueue: { getJobCounts: jest.fn(), close: jest.fn() },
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

describe('Edge Cases', () => {
  let request: ReturnType<typeof supertest>;
  // FIX: use a per-call counter so concurrent tests get unique job IDs
  // instead of all returning the same 'job-edge' string
  let jobCounter = 0;

  beforeAll(() => {
    request = supertest(buildApp());
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jobCounter = 0;
    // FIX: use mockImplementation (not mockResolvedValue) to generate unique IDs
    mockAddEmailJob.mockImplementation(() =>
      Promise.resolve({ id: `job-edge-${++jobCounter}` })
    );
  });

  // ── Email address formats ─────────────────────────────────────────────────

  describe('Email address formats', () => {
    const validEmails = [
      'user@example.com',
      'user+tag@example.com',
      'user.name@sub.domain.com',
      'user@example.co.uk',
      '123@numbers.com',
      'a@b.io',
    ];

    validEmails.forEach((email) => {
      it(`accepts valid email: ${email}`, async () => {
        const res = await request.post('/notifications/email').send({
          to: email, subject: 'Test', message: 'Hello',
        });
        expect(res.status).toBe(202);
      });
    });

    const invalidEmails = [
      'not-an-email',
      '@missinglocal.com',
      'missingat.com',
      'double@@at.com',
      'spaces in@email.com',
      '',
      'user@',
      '@',
    ];

    invalidEmails.forEach((email) => {
      it(`rejects invalid email: "${email}"`, async () => {
        const res = await request.post('/notifications/email').send({
          to: email, subject: 'Test', message: 'Hello',
        });
        expect(res.status).toBe(400);
      });
    });
  });

  // ── Field length boundaries ───────────────────────────────────────────────

  describe('Field length boundaries', () => {
    it('accepts subject of exactly 200 chars (at boundary)', async () => {
      const res = await request.post('/notifications/email').send({
        to: 'user@example.com', subject: 'A'.repeat(200), message: 'Hello',
      });
      expect(res.status).toBe(202);
    });

    it('rejects subject of 201 chars (over boundary)', async () => {
      const res = await request.post('/notifications/email').send({
        to: 'user@example.com', subject: 'A'.repeat(201), message: 'Hello',
      });
      expect(res.status).toBe(400);
    });

    it('accepts message of exactly 5000 chars (at boundary)', async () => {
      const res = await request.post('/notifications/email').send({
        to: 'user@example.com', subject: 'Test', message: 'B'.repeat(5000),
      });
      expect(res.status).toBe(202);
    });

    it('rejects message of 5001 chars (over boundary)', async () => {
      const res = await request.post('/notifications/email').send({
        to: 'user@example.com', subject: 'Test', message: 'B'.repeat(5001),
      });
      expect(res.status).toBe(400);
    });

    it('accepts single-character subject (min boundary)', async () => {
      const res = await request.post('/notifications/email').send({
        to: 'user@example.com', subject: 'X', message: 'Hello',
      });
      expect(res.status).toBe(202);
    });

    it('accepts single-character message (min boundary)', async () => {
      const res = await request.post('/notifications/email').send({
        to: 'user@example.com', subject: 'Subject', message: 'H',
      });
      expect(res.status).toBe(202);
    });
  });

  // ── XSS / injection payloads ──────────────────────────────────────────────

  describe('Malicious inputs (queue safely — sanitization is the mailer\'s job)', () => {
    const maliciousPayloads = [
      { name: 'script tag in subject',   subject: '<script>alert(1)</script>', message: 'Hello' },
      { name: 'script tag in message',   subject: 'Test', message: '<script>document.cookie</script>' },
      { name: 'img onerror in message',  subject: 'Test', message: '<img src=x onerror=alert(1)>' },
      { name: 'SQL injection in subject',subject: "'; DROP TABLE emails; --", message: 'Hi' },
      { name: 'null byte in message',    subject: 'Test', message: 'Hello\x00World' },
      { name: 'unicode in message',      subject: 'Test', message: '你好 مرحبا привет' },
      { name: 'newlines in message',     subject: 'Test', message: 'Line1\nLine2\r\nLine3' },
    ];

    maliciousPayloads.forEach(({ name, subject, message }) => {
      it(`queues without error: ${name}`, async () => {
        const res = await request.post('/notifications/email').send({
          to: 'user@example.com', subject, message,
        });
        expect(res.status).toBe(202);
        expect(mockAddEmailJob).toHaveBeenCalled();
      });
    });
  });

  // ── DoS protection (oversized body) ──────────────────────────────────────

  describe('Request body size limit', () => {
    it('rejects payload larger than 10kb with 413', async () => {
      const bigMessage = 'X'.repeat(12_000);
      const res = await request
        .post('/notifications/email')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ to: 'user@example.com', subject: 'Test', message: bigMessage }));

      expect(res.status).toBe(413);
      expect(mockAddEmailJob).not.toHaveBeenCalled();
    });
  });

  // ── Concurrent requests ───────────────────────────────────────────────────

  describe('Concurrent job submissions', () => {
    it('handles 20 simultaneous POSTs correctly', async () => {
      const requests = Array.from({ length: 20 }, (_, i) =>
        request.post('/notifications/email').send({
          to: `user${i}@example.com`,
          subject: `Subject ${i}`,
          message: `Message ${i}`,
        })
      );

      const results = await Promise.all(requests);

      results.forEach((res) => expect(res.status).toBe(202));
      expect(mockAddEmailJob).toHaveBeenCalledTimes(20);
    });

    it('each concurrent request gets a unique job ID in the response', async () => {
      const COUNT = 5;
      const results = await Promise.all(
        Array.from({ length: COUNT }, (_, i) =>
          request.post('/notifications/email').send({
            to: `u${i}@example.com`, subject: 'Hi', message: 'Hello',
          })
        )
      );

      const ids = results.map((r) => r.body.jobId);
      const uniqueIds = new Set(ids);
      // FIX: with mockImplementation counter, each call returns a distinct ID
      expect(uniqueIds.size).toBe(COUNT);
    });

    it('emitStatus is called exactly once per request', async () => {
      const COUNT = 10;
      await Promise.all(
        Array.from({ length: COUNT }, (_, i) =>
          request.post('/notifications/email').send({
            to: `c${i}@example.com`, subject: 'Hi', message: 'Hello',
          })
        )
      );
      expect(mockEmitStatus).toHaveBeenCalledTimes(COUNT);
    });
  });

  // ── Wrong field types ─────────────────────────────────────────────────────

  describe('Wrong field types', () => {
    it('returns 400 when "to" is a number', async () => {
      const res = await request.post('/notifications/email').send({ to: 12345, subject: 'Hi', message: 'Hi' });
      expect(res.status).toBe(400);
    });

    it('returns 400 when "subject" is an array', async () => {
      const res = await request.post('/notifications/email').send({ to: 'user@example.com', subject: ['a', 'b'], message: 'Hi' });
      expect(res.status).toBe(400);
    });

    it('returns 400 when "message" is null', async () => {
      const res = await request.post('/notifications/email').send({ to: 'user@example.com', subject: 'Test', message: null });
      expect(res.status).toBe(400);
    });

    it('returns 400 when body is an array instead of object', async () => {
      const res = await request.post('/notifications/email').send([{ to: 'user@example.com', subject: 'Test', message: 'Hi' }]);
      expect(res.status).toBe(400);
    });
  });

  // ── Queue status edge cases ───────────────────────────────────────────────

  describe('GET /notifications/queue-status — edge cases', () => {
    it('handles all counters being zero', async () => {
      mockGetJobCounts.mockResolvedValueOnce({ waiting: 0, active: 0, completed: 0, failed: 0 });
      const res = await request.get('/notifications/queue-status');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ waiting: 0, active: 0, completed: 0, failed: 0 });
    });

    it('handles very large counter values', async () => {
      mockGetJobCounts.mockResolvedValueOnce({ waiting: 999999, active: 100, completed: 5000000, failed: 42 });
      const res = await request.get('/notifications/queue-status');
      expect(res.status).toBe(200);
      expect(res.body.completed).toBe(5000000);
    });

    it('returns 500 when Redis is unavailable', async () => {
      mockGetJobCounts.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const res = await request.get('/notifications/queue-status');
      expect(res.status).toBe(500);
    });
  });

  // ── emitStatus argument correctness ──────────────────────────────────────

  describe('emitStatus argument correctness', () => {
    it('passes email address exactly as received — preserves case and special chars', async () => {
      const email = 'Exact.Case+Tag@Example.COM';
      await request.post('/notifications/email').send({ to: email, subject: 'Test', message: 'Hello' });
      expect(mockEmitStatus).toHaveBeenCalledWith(email, expect.any(String), expect.any(String));
    });
  });
});
