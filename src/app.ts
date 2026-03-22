import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import cors from 'cors';
import logger from '@/utils/logger';
import { initSocketServer } from '@/socket/notification.gateway';
import notificationsRouter from '@/routes/notifications.route';
import queueRouter from '@/routes/queue.route';

const PORT = parseInt(process.env.PORT || '3000', 10);

async function bootstrap() {
  // 1. Create Express app
  const app = express();

  // 2. CORS — allow cross-origin requests (required when frontend is on a different port)
  //    In production, set CORS_ORIGIN env var to your frontend URL.
  app.use(cors({
    origin: process.env.CORS_ORIGIN || '*',
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  }));

  // 3. Limit JSON body size to prevent DoS via large payloads
  app.use(express.json({ limit: '10kb' }));

  // 4. Wrap Express with Node's HTTP server
  //    Socket.IO must attach to the HTTP server, not to the Express app directly
  const httpServer = createServer(app);

  // 5. Initialize Socket.IO — MUST happen before worker is started
  //    so emitStatus() is available when the first job event fires
  initSocketServer(httpServer);

  // 6. Start the BullMQ worker AFTER Socket.IO is ready
  //    Imported dynamically to guarantee execution order (top-level imports
  //    run before bootstrap() is called, which would break the socket dependency)
  await import('@/queues/email.worker');

  // 7. Health check — used by Docker, load balancers, and monitoring tools
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // 8. Mount routes under /notifications
  app.use('/notifications', notificationsRouter);
  app.use('/notifications', queueRouter);

  // 9. Global error handler — catches any unhandled errors from route handlers
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      logger.error('Unhandled route error', { error: err.message });
      res.status(500).json({ error: 'Internal server error' });
    }
  );

  // 10. Start HTTP server (Socket.IO rides on the same port)
  httpServer.listen(PORT, () => {
    logger.info(`Server running on http://localhost:${PORT}`);
    logger.info(`WebSocket server ready on ws://localhost:${PORT}`);
  });

  // 11. Graceful shutdown — without this, jobs get stuck in "active" state
  //     in Redis when the process is killed (Docker stop, PM2 restart, K8s rollout)
  const shutdown = async (signal: string) => {
    logger.info(`${signal} received — shutting down gracefully`);
    try {
      const { emailWorker } = await import('@/queues/email.worker');
      const { emailQueue } = await import('@/queues/email.queue');

      // Close worker first: stop accepting new jobs, let active jobs finish
      await emailWorker.close();
      await emailQueue.close();

      httpServer.close(() => {
        logger.info('HTTP server closed');
        process.exit(0);
      });

      // Force exit after 10s if connections don't close cleanly
      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10_000);
    } catch (err) {
      logger.error('Error during shutdown', { err });
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.error('Failed to start server', { error: err.message });
  process.exit(1);
});
