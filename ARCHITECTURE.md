# Architecture

This document explains how the service is structured internally — what each module owns, why it was split that way, and how the pieces connect.

---

## Module Ownership

Each module has a single, well-defined responsibility. No module reaches into another module's internals.

```
app.ts
  Bootstrap only. Wires modules together, owns nothing else.
  Creates: Express app, HTTP server. Mounts routes.
  Orchestrates: initSocketServer() → import worker → listen()
        │
        ├── routes/notifications.route.ts   POST /notifications/email
        │       │ calls
        │       ├── queues/email.queue.ts   adds jobs to Redis
        │       └── socket/notification.gateway.ts  emits QUEUED event
        │
        ├── routes/queue.route.ts           GET /notifications/queue-status
        │       │ reads
        │       └── queues/email.queue.ts   getJobCounts()
        │
        ├── socket/notification.gateway.ts  Socket.IO server
        │       exports emitStatus() — called by routes and worker
        │
        └── queues/email.worker.ts          BullMQ Worker
                │ calls
                ├── services/mailer.service.ts  sends email via SMTP
                └── socket/notification.gateway.ts  emits PROCESSING/SENT/FAILED
```

---

## Data Flow

### Enqueue path (synchronous — sub-millisecond)

```
HTTP POST /notifications/email
    │
    ├── Rate limit check (express-rate-limit)
    ├── Zod validation → 400 if invalid
    ├── addEmailJob({ to, subject, message })
    │       └── BullMQ pushes job to Redis (LPUSH email-queue:wait)
    ├── emitStatus(to, 'queued', jobId)
    │       └── io.to(email).emit('notification-status', payload)
    └── 202 Accepted { jobId }
```

### Process path (asynchronous — runs in background worker)

```
BullMQ Worker polls Redis (BRPOP)
    │
    ├── Job dequeued → emitStatus(to, 'processing', jobId)
    ├── sendEmail({ to, subject, message })
    │       ├── escapeHtml(message) — XSS prevention
    │       └── transporter.sendMail(...)
    │               ├── success → emitStatus(to, 'sent', jobId)
    │               └── throw  → BullMQ catches
    │                               ├── attemptsMade < 3: backoff + retry
    │                               └── attemptsMade >= 3: emitStatus(to, 'failed', jobId, error)
    └── Job moved to completed/failed set in Redis
```

---

## Redis Key Space

BullMQ manages these keys automatically.

| Key | Purpose |
|---|---|
| `bull:email-queue:wait` | List of waiting job IDs |
| `bull:email-queue:active` | List of in-flight job IDs |
| `bull:email-queue:completed` | Sorted set of completed job IDs |
| `bull:email-queue:failed` | Sorted set of failed job IDs |
| `bull:email-queue:delayed` | Jobs waiting for retry backoff |
| `bull:email-queue:{id}` | Hash containing full job data |

---

## Connection Topology

BullMQ requires the Queue and Worker to each have their own dedicated Redis connection.

```
Queue  ──► getRedisOptions() ──► ioredis client A ──► Redis
Worker ──► getRedisOptions() ──► ioredis client B ──► Redis
                                (blocking BRPOP)
```

`getRedisOptions()` is a factory function — it returns a new plain options object on each call. BullMQ creates the ioredis client internally from those options.

---

## Startup Order

Order matters. Violating it drops WebSocket events silently.

```
1. dotenv loads .env → process.env populated
2. express() → app created
3. cors middleware registered
4. express.json({ limit: '10kb' }) registered
5. createServer(app) → httpServer created
6. initSocketServer(httpServer) → io initialised, io variable set
7. await import('./email.worker') → Worker starts AFTER io is ready
8. Routes mounted
9. Global error handler registered
10. httpServer.listen(PORT) → accepting connections
11. SIGTERM/SIGINT handlers registered
```

The worker is imported dynamically (step 7) rather than as a static top-level import. Static imports run before `bootstrap()` executes — before `initSocketServer()` — so the first `emitStatus()` call from the worker would find `io` uninitialised and silently drop the event.

---

## Graceful Shutdown

When the process receives `SIGTERM` or `SIGINT`:

```
1. emailWorker.close()  — stop accepting new jobs, finish active jobs
2. emailQueue.close()   — close queue Redis connection
3. httpServer.close()   — stop accepting new HTTP connections
4. process.exit(0)      — clean exit
```

Force exit after 10 seconds if the above does not complete — prevents deployments from hanging indefinitely.

Without graceful shutdown, in-flight jobs get stuck permanently in the "active" state in Redis.

---

## Security Properties

| Property | Implementation |
|---|---|
| Input validation | Zod schema on every POST request |
| Body size limit | `express.json({ limit: '10kb' })` |
| Rate limiting | 100 req / 15 min / IP |
| HTML injection prevention | `escapeHtml()` applied to message before HTML email body |
| Credential safety | SMTP credentials never logged — only host/port appear in logs |
| CORS | Configurable via `CORS_ORIGIN` env var |
| Fail-fast config | Throws on startup if SMTP env vars are missing |
