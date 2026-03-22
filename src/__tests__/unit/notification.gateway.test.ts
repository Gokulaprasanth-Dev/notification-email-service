import { createServer, Server as HttpServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioc, Socket as ClientSocket } from 'socket.io-client';
import { initSocketServer, emitStatus } from '@/socket/notification.gateway';
import { EmailJobStatus } from '@/types/email.types';

// ─── Helpers ───────────────────────────────────────────────────────────────

// FIX: bind to port 0 so the OS assigns a free port — avoids EADDRINUSE
// if two test runs happen simultaneously (e.g. matrix CI).
function createTestServer(): Promise<{
  httpServer: HttpServer;
  ioServer: SocketIOServer;
  port: number;
}> {
  const httpServer = createServer();
  const ioServer = initSocketServer(httpServer);
  return new Promise((resolve) => {
    httpServer.listen(0, () => {
      const addr = httpServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ httpServer, ioServer, port });
    });
  });
}

function connectClient(port: number, email?: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const query = email ? { email } : {};
    const socket = ioc(`http://localhost:${port}`, {
      query,
      reconnection: false,
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

// FIX: wraps a one-shot socket listener in a Promise with a timeout so tests
// fail with a clear message instead of hanging forever if the event never fires.
function waitForEvent(
  socket: ClientSocket,
  filterFn: (payload: any) => boolean,
  timeoutMs = 3000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for notification-status')), timeoutMs);
    socket.on('notification-status', (payload) => {
      if (filterFn(payload)) {
        clearTimeout(timer);
        resolve(payload);
      }
    });
  });
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe('notification.gateway', () => {
  let httpServer: HttpServer;
  let ioServer: SocketIOServer;
  let port: number;

  beforeAll(async () => {
    ({ httpServer, ioServer, port } = await createTestServer());
  });

  afterAll((done) => {
    ioServer.close();
    httpServer.close(done);
  });

  describe('emitStatus — payload shape', () => {
    it('emits notification-status with correct email and status', async () => {
      const client = await connectClient(port);
      // FIX: unique email per test so stale listeners from other tests cannot
      // accidentally match and fire done() twice.
      const testEmail = 'payload-shape@example.com';
      const eventPromise = waitForEvent(client, (p) => p.email === testEmail);

      setTimeout(() => emitStatus(testEmail, EmailJobStatus.SENT, 'job-1'), 30);

      const payload = await eventPromise;
      expect(payload.email).toBe(testEmail);
      expect(payload.status).toBe(EmailJobStatus.SENT);
      client.disconnect();
    });

    it('includes jobId in payload when provided', async () => {
      const client = await connectClient(port);
      const testEmail = 'jobid-test@example.com';
      const eventPromise = waitForEvent(client, (p) => p.email === testEmail);

      setTimeout(() => emitStatus(testEmail, EmailJobStatus.QUEUED, 'job-42'), 30);

      const payload = await eventPromise;
      expect(payload.jobId).toBe('job-42');
      client.disconnect();
    });

    it('includes reason in payload when provided', async () => {
      const client = await connectClient(port);
      const testEmail = 'reason-test@example.com';
      const eventPromise = waitForEvent(client, (p) => p.email === testEmail);

      setTimeout(() => emitStatus(testEmail, EmailJobStatus.FAILED, 'job-99', 'SMTP timeout'), 30);

      const payload = await eventPromise;
      expect(payload.reason).toBe('SMTP timeout');
      client.disconnect();
    });

    it('omits jobId from payload when not provided', async () => {
      const client = await connectClient(port);
      const testEmail = 'no-jobid@example.com';
      const eventPromise = waitForEvent(client, (p) => p.email === testEmail);

      setTimeout(() => emitStatus(testEmail, EmailJobStatus.QUEUED), 30);

      const payload = await eventPromise;
      expect(payload.jobId).toBeUndefined();
      client.disconnect();
    });

    it('timestamp is a valid ISO date string', async () => {
      const client = await connectClient(port);
      const testEmail = 'timestamp-test@example.com';
      const eventPromise = waitForEvent(client, (p) => p.email === testEmail);

      setTimeout(() => emitStatus(testEmail, EmailJobStatus.PROCESSING), 30);

      const payload = await eventPromise;
      expect(new Date(payload.timestamp).toISOString()).toBe(payload.timestamp);
      client.disconnect();
    });
  });

  describe('emitStatus — delivery', () => {
    it('broadcasts to multiple connected clients simultaneously', async () => {
      const testEmail = 'broadcast-multi@example.com';
      const clients = await Promise.all([
        connectClient(port),
        connectClient(port),
        connectClient(port),
      ]);

      const eventPromises = clients.map((c) =>
        waitForEvent(c, (p) => p.email === testEmail)
      );

      setTimeout(() => emitStatus(testEmail, EmailJobStatus.SENT), 30);

      const results = await Promise.all(eventPromises);
      expect(results).toHaveLength(3);
      results.forEach((p) => expect(p.status).toBe(EmailJobStatus.SENT));
      clients.forEach((c) => c.disconnect());
    });

    it('room-joined client receives event targeted to their email', async () => {
      const targetEmail = 'targeted-room@example.com';
      const otherEmail  = 'other-room@example.com';

      const [targetClient, otherClient] = await Promise.all([
        connectClient(port, targetEmail),
        connectClient(port, otherEmail),
      ]);

      // Only the target email room should receive this
      const targetPromise = waitForEvent(targetClient, (p) => p.email === targetEmail);

      setTimeout(() => emitStatus(targetEmail, EmailJobStatus.SENT, 'room-job'), 30);

      const payload = await targetPromise;
      expect(payload.status).toBe(EmailJobStatus.SENT);
      targetClient.disconnect();
      otherClient.disconnect();
    });
  });
});
