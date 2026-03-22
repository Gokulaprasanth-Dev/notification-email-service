// ─── Email Job Data ────────────────────────────────────────────────────────
// Shape of data pushed into the BullMQ queue and consumed by the worker.

export interface EmailJobData {
  to: string;
  subject: string;
  message: string;
}

// ─── Job Status ────────────────────────────────────────────────────────────
// Lifecycle stages emitted via WebSocket to connected clients.

export enum EmailJobStatus {
  QUEUED = 'queued',
  PROCESSING = 'processing',
  SENT = 'sent',
  FAILED = 'failed',
}

// ─── WebSocket Payload ─────────────────────────────────────────────────────
// Shape of the `notification-status` event payload sent to clients.

export interface NotificationStatusPayload {
  email: string;
  status: EmailJobStatus;
  timestamp: string; // ISO date string
  jobId?: string;
  reason?: string;   // populated on failure
}
