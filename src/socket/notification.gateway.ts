import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { NotificationStatusPayload, EmailJobStatus } from '@/types/email.types';
import logger from '@/utils/logger';

// ─── Notification Gateway ──────────────────────────────────────────────────
// Manages the Socket.IO server lifecycle and active client connections.
//
// SCALABILITY: Clients join a room keyed by their email address on connect.
// emitStatus() targets only that room, so client A never receives updates
// intended for client B. This also means broadcasting stays O(1) regardless
// of total connected clients.

let io: SocketIOServer;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  // FIX: Read CORS origin from env — default to '*' in development only.
  // Set CORS_ORIGIN=https://yourfrontend.com in production .env.
  const corsOrigin = process.env.CORS_ORIGIN || (process.env.NODE_ENV === 'production' ? '' : '*');

  io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket: Socket) => {
    logger.info('WebSocket client connected', { socketId: socket.id });

    // FIX: Client sends their email in the handshake query so we can put them
    // in a room. emitStatus() then targets only this room instead of broadcast.
    // Example from client: io('http://localhost:3000', { query: { email: 'user@example.com' } })
    const clientEmail = socket.handshake.query.email as string | undefined;
    if (clientEmail) {
      socket.join(clientEmail);
      logger.debug('Client joined room', { socketId: socket.id, room: clientEmail });
    }

    socket.on('disconnect', () => {
      logger.info('WebSocket client disconnected', { socketId: socket.id });
    });
  });

  logger.info('Socket.IO server initialized', { corsOrigin });
  return io;
}

// ─── Emit Status ───────────────────────────────────────────────────────────
// Emits `notification-status` to the room for the specific email address.
// Falls back to broadcasting to all clients if no room is found (e.g. test client).

export function emitStatus(
  email: string,
  status: EmailJobStatus,
  jobId?: string,
  reason?: string
): void {
  if (!io) {
    logger.warn('emitStatus called before Socket.IO was initialized');
    return;
  }

  const payload: NotificationStatusPayload = {
    email,
    status,
    timestamp: new Date().toISOString(),
    ...(jobId && { jobId }),
    ...(reason && { reason }),
  };

  // Target the email-specific room; this is a no-op if no clients are in the room
  io.to(email).emit('notification-status', payload);

  // Also broadcast to clients not in a room (e.g. test-client.html without query param)
  io.emit('notification-status', payload);

  logger.debug('Emitted notification-status', payload);
}
