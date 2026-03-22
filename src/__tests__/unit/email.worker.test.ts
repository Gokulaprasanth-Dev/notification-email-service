// ─── Why this file is structured the way it is ────────────────────────────
//
// The worker module (email.worker.ts) is unusual to test because:
//   1. It creates a BullMQ Worker at module load time (side effect on import)
//   2. That Worker registers event listeners (.on) immediately
//   3. We need to both (a) call the processor function and (b) fire the
//      'failed' event listener in tests
//
// The approach: jest.mock('bullmq') replaces Worker with a jest.fn() that
// stores the processor and returns a mock instance we control. We capture
// references to both via a module-level variable `captured` that the factory
// closure writes into synchronously when the Worker constructor is called.
//
// CRITICAL: jest.mock() calls are hoisted by ts-jest to the top of the file
// BEFORE any imports run. This means jest.mock() CANNOT be called inside a
// function body at runtime — it will be silently ignored. All mocks must be
// declared at the top level of the file.
//
// We do NOT use jest.resetModules() + re-import in a loop, because:
//   - resetModules() clears the mock registry
//   - jest.mock() calls inside loadWorker() are hoisted and never re-executed
//   - The re-import would load real BullMQ, making the processor undefined

// ─── Captured state written by the mock factory ───────────────────────────
// Declared before jest.mock() so the factory closure can reference it.
// The factory runs synchronously when `import '@/queues/email.worker'` executes.

let captured: {
  processor: ((job: any) => Promise<void>) | null;
  workerInstance: {
    on: jest.Mock;
    close: jest.Mock;
    _listeners: Record<string, Function>;
  } | null;
} = { processor: null, workerInstance: null };

// ─── Hoist-safe top-level mocks ───────────────────────────────────────────

jest.mock('@/services/mailer.service', () => ({
  sendEmail: jest.fn(),
}));

jest.mock('@/socket/notification.gateway', () => ({
  emitStatus: jest.fn(),
}));

jest.mock('@/config/redis.config', () => ({
  getRedisOptions: () => ({ host: 'localhost', port: 6379 }),
}));

jest.mock('bullmq', () => {
  // Build a mock Worker instance with an .on() that stores listeners by name
  const inst = {
    on: jest.fn().mockImplementation(function(event: string, handler: Function) {
      inst._listeners[event] = handler;
      return inst;
    }),
    close: jest.fn().mockResolvedValue(undefined),
    _listeners: {} as Record<string, Function>,
  };

  const MockWorker = jest.fn().mockImplementation((_name: string, processor: Function) => {
    // Write into the outer `captured` variable synchronously
    captured.processor = processor as (job: any) => Promise<void>;
    captured.workerInstance = inst;
    // Reset listeners for each new Worker instance
    inst._listeners = {};
    return inst;
  });

  return { Worker: MockWorker, Job: jest.fn() };
});

// ─── Imports (run AFTER hoisted mocks are registered) ─────────────────────

import { sendEmail } from '@/services/mailer.service';
import { emitStatus } from '@/socket/notification.gateway';
import { EmailJobStatus } from '@/types/email.types';

const mockSendEmail = sendEmail as jest.Mock;
const mockEmitStatus = emitStatus as jest.Mock;

// ─── Trigger the worker module's side effect (creates Worker instance) ─────
// This import executes `new Worker(...)` which fires the mock factory above,
// populating `captured.processor` and `captured.workerInstance`.

beforeAll(async () => {
  await import('@/queues/email.worker');
});

// ─── Helpers ───────────────────────────────────────────────────────────────

function makeJob(overrides: Partial<{
  id: string;
  attemptsMade: number;
  opts: Record<string, unknown>;
  data: { to: string; subject: string; message: string };
}> = {}) {
  return {
    id: 'job-1',
    attemptsMade: 1,
    opts: { attempts: 3 },
    data: { to: 'user@example.com', subject: 'Test', message: 'Hello' },
    ...overrides,
  };
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe('email.worker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // ── processEmailJob — processor logic ──────────────────────────────────

  describe('processEmailJob — processor logic', () => {
    it('emits PROCESSING then SENT on success', async () => {
      mockSendEmail.mockResolvedValueOnce(undefined);

      await captured.processor!(makeJob());

      expect(mockEmitStatus).toHaveBeenCalledWith('user@example.com', EmailJobStatus.PROCESSING, 'job-1');
      expect(mockEmitStatus).toHaveBeenCalledWith('user@example.com', EmailJobStatus.SENT, 'job-1');
      expect(mockEmitStatus).toHaveBeenCalledTimes(2);
    });

    it('calls sendEmail with the correct job data', async () => {
      mockSendEmail.mockResolvedValueOnce(undefined);

      await captured.processor!(makeJob());

      expect(mockSendEmail).toHaveBeenCalledWith({
        to: 'user@example.com',
        subject: 'Test',
        message: 'Hello',
      });
    });

    it('throws when sendEmail fails — allows BullMQ to retry', async () => {
      mockSendEmail.mockRejectedValueOnce(new Error('SMTP error'));

      await expect(captured.processor!(makeJob())).rejects.toThrow('SMTP error');
    });

    it('emits PROCESSING before calling sendEmail (call order)', async () => {
      const callOrder: string[] = [];
      mockEmitStatus.mockImplementation((_email: string, status: string) => {
        callOrder.push(status);
      });
      mockSendEmail.mockImplementation(async () => {
        callOrder.push('sendEmail');
      });

      await captured.processor!(makeJob());

      expect(callOrder).toEqual([EmailJobStatus.PROCESSING, 'sendEmail', EmailJobStatus.SENT]);
    });

    it('does NOT emit SENT when sendEmail throws', async () => {
      mockSendEmail.mockRejectedValueOnce(new Error('fail'));

      try { await captured.processor!(makeJob()); } catch {}

      const sentCalls = mockEmitStatus.mock.calls.filter(([, s]) => s === EmailJobStatus.SENT);
      expect(sentCalls).toHaveLength(0);
    });
  });

  // ── worker.on("failed") — retry boundary logic ─────────────────────────

  describe('worker.on("failed") — retry boundary logic', () => {
    function triggerFailedEvent(job: ReturnType<typeof makeJob> | null, error: Error) {
      // The worker registers its 'failed' listener via emailWorker.on('failed', handler).
      // Our mock .on() stores handlers in inst._listeners keyed by event name.
      const handler = captured.workerInstance!._listeners['failed'];
      if (handler) handler(job, error);
    }

    it('emits FAILED only on the final attempt (attempt 3 of 3)', () => {
      triggerFailedEvent(makeJob({ attemptsMade: 3, opts: { attempts: 3 } }), new Error('perm'));

      const failed = mockEmitStatus.mock.calls.filter(([, s]) => s === EmailJobStatus.FAILED);
      expect(failed).toHaveLength(1);
    });

    it('does NOT emit FAILED on attempt 1 of 3', () => {
      triggerFailedEvent(makeJob({ attemptsMade: 1, opts: { attempts: 3 } }), new Error('transient'));

      const failed = mockEmitStatus.mock.calls.filter(([, s]) => s === EmailJobStatus.FAILED);
      expect(failed).toHaveLength(0);
    });

    it('does NOT emit FAILED on attempt 2 of 3', () => {
      triggerFailedEvent(makeJob({ attemptsMade: 2, opts: { attempts: 3 } }), new Error('transient'));

      const failed = mockEmitStatus.mock.calls.filter(([, s]) => s === EmailJobStatus.FAILED);
      expect(failed).toHaveLength(0);
    });

    it('includes error message in the FAILED payload', () => {
      triggerFailedEvent(makeJob({ attemptsMade: 3 }), new Error('Connection timeout'));

      expect(mockEmitStatus).toHaveBeenCalledWith(
        'user@example.com',
        EmailJobStatus.FAILED,
        'job-1',
        'Connection timeout'
      );
    });

    it('falls back to queue default of 3 when job.opts.attempts is undefined', () => {
      triggerFailedEvent(makeJob({ attemptsMade: 3, opts: {} }), new Error('err'));

      const failed = mockEmitStatus.mock.calls.filter(([, s]) => s === EmailJobStatus.FAILED);
      expect(failed).toHaveLength(1);
    });

    it('handles null job gracefully without throwing', () => {
      expect(() => triggerFailedEvent(null, new Error('err'))).not.toThrow();
      expect(mockEmitStatus).not.toHaveBeenCalled();
    });
  });
});
