# Real-Time Notification and Email Queue Service

![Tests](https://img.shields.io/badge/tests-91%20passing-brightgreen)
![TypeScript](https://img.shields.io/badge/TypeScript-5.4-blue)
![Node](https://img.shields.io/badge/Node.js-18%2B-green)
![License](https://img.shields.io/badge/license-MIT-blue)

A production-ready Node.js + TypeScript service that processes background email jobs via **Redis + BullMQ** and delivers real-time status notifications to connected clients via **Socket.IO**.

---

## What This Project Demonstrates

- Background job processing with **BullMQ** and **Redis**
- Real-time browser notifications using **Socket.IO** WebSockets
- Async email delivery with **Nodemailer** (Ethereal for local dev)
- Request validation and rate limiting in **Express**
- **TypeScript** throughout with strict type checking
- Unit, integration, and edge case testing with **Jest** (91 tests)
- Graceful shutdown handling for production deployments
- Security: HTML escaping, body size limits, CORS, rate limiting
- Docker + Docker Compose for one-command startup

---

## Architecture

```
POST /notifications/email
        │
        ▼
  Express API  ──────────► Redis Queue (BullMQ)
        │                        │
        │ emits "queued"         │ worker consumes
        ▼                        ▼
  Socket.IO  ◄──────────  BullMQ Worker
  (broadcast)   emits          │
                "processing"   ▼
                "sent"     Nodemailer ──► SMTP
                "failed"
```

**Request flow:**
1. Client POSTs an email job — API validates, enqueues, responds `202` immediately
2. BullMQ worker picks up the job asynchronously and sends the email via Nodemailer
3. At each stage (`queued → processing → sent/failed`), a Socket.IO event is emitted to connected clients

---

## Tech Stack

| Concern | Library | Version |
|---|---|---|
| HTTP server | Express | ^4.18.3 |
| Queue | BullMQ | ^5.4.2 |
| Redis client | ioredis | ^5.3.2 |
| WebSocket | Socket.IO | ^4.7.5 |
| Email | Nodemailer | ^6.9.13 |
| Validation | Zod | ^3.22.4 |
| Rate limiting | express-rate-limit | ^7.2.0 |
| Logging | Winston | ^3.13.0 |
| Language | TypeScript | ^5.4.3 |

---

## Quickstart (Docker — Recommended)

The fastest way to run the project. Requires Docker Desktop.

```bash
# 1. Clone the repository
git clone https://github.com/yourusername/notification-service.git
cd notification-service

# 2. Configure environment
cp .env.example .env
# Edit .env and add your Ethereal SMTP credentials (see SMTP Setup below)

# 3. Start everything
docker-compose up
```

The app and Redis start together. Visit `http://localhost:3000/health` to confirm it is running.

---

## Manual Setup (Without Docker)

### Prerequisites

| Requirement | Version | Check |
|---|---|---|
| Node.js | 18 or higher | `node --version` |
| Redis | 6 or higher | `redis-cli ping` |
| npm | 9 or higher | `npm --version` |

**Start Redis with Docker (easiest):**
```bash
docker run -d -p 6379:6379 --name redis redis:alpine
```

### Installation

```bash
# Install dependencies
npm install

# Copy environment config
cp .env.example .env
```

### SMTP Setup (Ethereal — Free, No Real Emails Sent)

1. Visit [https://ethereal.email](https://ethereal.email)
2. Click **"Create Ethereal Account"**
3. Copy the generated credentials into your `.env`:

```env
SMTP_HOST=smtp.ethereal.email
SMTP_PORT=587
SMTP_USER=your.generated@ethereal.email
SMTP_PASS=your_generated_password
```

After sending emails, view them at [https://ethereal.email/messages](https://ethereal.email/messages).

### Running

```bash
# Development (hot reload)
npm run dev

# Production build
npm run build
npm start
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3000` | HTTP port. Socket.IO shares this port. |
| `REDIS_HOST` | No | `localhost` | Redis server hostname |
| `REDIS_PORT` | No | `6379` | Redis server port |
| `SMTP_HOST` | **Yes** | — | SMTP server hostname |
| `SMTP_PORT` | **Yes** | — | SMTP port (587 for STARTTLS) |
| `SMTP_USER` | **Yes** | — | SMTP username — never logged |
| `SMTP_PASS` | **Yes** | — | SMTP password — never logged |
| `SMTP_FROM` | No | `Notification Service <no-reply@example.com>` | Sender address |
| `CORS_ORIGIN` | No | `*` in dev | Allowed WebSocket origin in production |
| `NODE_ENV` | No | — | Set to `production` for production logging |

---

## API Reference

### POST `/notifications/email`

Queue an email job for background processing.

**Request:**
```bash
curl -X POST http://localhost:3000/notifications/email \
  -H "Content-Type: application/json" \
  -d '{"to":"user@example.com","subject":"Welcome","message":"Welcome to the platform"}'
```

**Request body:**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `to` | string | Yes | Valid email address |
| `subject` | string | Yes | 1–200 characters |
| `message` | string | Yes | 1–5000 characters |

**Response `202 Accepted`:**
```json
{ "message": "Email queued successfully", "jobId": "1" }
```

**Error responses:** `400` validation failed · `413` body too large · `429` rate limited · `500` Redis unavailable

---

### GET `/notifications/queue-status`

Get current job counts from Redis.

```bash
curl http://localhost:3000/notifications/queue-status
```

**Response `200 OK`:**
```json
{ "waiting": 5, "active": 2, "completed": 10, "failed": 1 }
```

---

### GET `/health`

Liveness check for Docker and load balancers.

```bash
curl http://localhost:3000/health
```

**Response `200 OK`:**
```json
{ "status": "ok", "timestamp": "2024-03-15T10:30:00.000Z" }
```

---

## WebSocket Reference

Connect using Socket.IO v4:

```javascript
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000', {
  query: { email: 'user@example.com' } // subscribe to your own job events only
});

socket.on('notification-status', (payload) => {
  console.log(payload.status); // queued | processing | sent | failed
});
```

**Event: `notification-status`**

| Field | Type | Always present |
|---|---|---|
| `email` | string | Yes |
| `status` | `queued` \| `processing` \| `sent` \| `failed` | Yes |
| `timestamp` | ISO string | Yes |
| `jobId` | string | Yes |
| `reason` | string | Only on `failed` |

**Status lifecycle:**
```
queued ──► processing ──► sent
                    └────► failed  (after all 3 retries exhausted)
```

---

## Testing

```bash
npm test                  # all 91 tests
npm run test:unit         # unit tests only
npm run test:integration  # route tests via Supertest
npm run test:e2e          # boundary and edge case tests
npm run test:coverage     # with coverage report
```

**Test structure:**

```
src/__tests__/
├── unit/
│   ├── mailer.service.test.ts       # sendEmail, HTML escaping
│   ├── email.worker.test.ts         # job processor, retry logic
│   ├── notification.gateway.test.ts # Socket.IO events, rooms
│   └── redis.config.test.ts         # connection factory
├── integration/
│   └── notifications.route.test.ts  # HTTP routes via Supertest
└── e2e/
    └── edge-cases.test.ts           # boundaries, XSS, concurrency
```

---

## Project Structure

```
src/
├── app.ts                        # Bootstrap: Express + Socket.IO + graceful shutdown
├── config/
│   └── redis.config.ts           # Redis connection factory
├── queues/
│   ├── email.queue.ts            # BullMQ Queue — adds jobs, defines retry policy
│   └── email.worker.ts           # BullMQ Worker — processes jobs, emits status
├── services/
│   └── mailer.service.ts         # Nodemailer singleton, HTML escaping
├── socket/
│   └── notification.gateway.ts   # Socket.IO server, rooms, emitStatus()
├── routes/
│   ├── notifications.route.ts    # POST /notifications/email
│   └── queue.route.ts            # GET /notifications/queue-status
├── types/
│   └── email.types.ts            # EmailJobData, EmailJobStatus, NotificationStatusPayload
└── utils/
    └── logger.ts                 # Winston logger
```

---

## Testing the Full Flow Visually

1. Start the server: `npm run dev`
2. Open `test-client.html` in your browser
3. Click **"Queue Email →"**
4. Watch the right panel update in real time: `queued → processing → sent`
5. Check [ethereal.email/messages](https://ethereal.email/messages) to see the captured email

---

## Design Decisions

**Why `202 Accepted` instead of `200 OK`?**
The email has not been sent when the response is returned — it is queued. `202` is semantically honest: "we accepted your request, processing is ongoing."

**Why separate Redis connections for Queue and Worker?**
BullMQ requires this. The Worker uses blocking Redis commands (`BRPOP`) that occupy a connection. Sharing it with the Queue would cause both to compete on the same channel.

**Why dynamic import for the worker in `app.ts`?**
Static imports run before `bootstrap()` executes — before `initSocketServer()`. The worker emits status events the moment it picks up a job. Dynamic import guarantees Socket.IO is initialised first.

**Why Socket.IO rooms keyed by email?**
Without rooms, every status event goes to every connected client. With rooms, `io.to(email).emit(...)` targets only the relevant client — correct behaviour at any scale.

**Why `attempts: 3` with exponential backoff?**
Transient SMTP failures resolve within seconds. Three attempts with 2s/4s/8s backoff gives the server time to recover without hammering it. The `FAILED` WebSocket event only emits after all retries are exhausted.

---

## Troubleshooting

**`Missing required SMTP environment variables`**
Run `cp .env.example .env` and fill in SMTP credentials from [ethereal.email](https://ethereal.email).

**`ECONNREFUSED 127.0.0.1:6379`**
Redis is not running. Start it: `docker run -d -p 6379:6379 --name redis redis:alpine`

**`EADDRINUSE :3000`**
Port 3000 is in use. Change `PORT=3001` in `.env` or kill the conflicting process.

**Jobs stuck in "active" after restart**
BullMQ marks jobs active when picked up. If the process is killed mid-job, they stay active until the lock expires (default ~30s). Restart the service — BullMQ automatically re-queues stalled jobs.

---

## License

MIT — see [LICENSE](LICENSE) for details.
