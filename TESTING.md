# Testing Guide

---

## Running Tests

```bash
npm test                  # all 91 tests
npm run test:unit         # unit tests only
npm run test:integration  # integration tests via Supertest
npm run test:e2e          # boundary and edge case tests
npm run test:coverage     # all tests + coverage report
```

Tests run with `--runInBand` (serial execution) because the gateway test spins up a real Socket.IO server.

---

## Test Inventory

### Unit Tests

No real Redis, SMTP, or HTTP connections. All external modules are mocked.

**`redis.config.test.ts`** — 6 tests
- Default host/port when env vars not set
- Reads REDIS_HOST and REDIS_PORT from environment
- Returns a new object on each call (factory pattern — critical for BullMQ)
- Sets maxRetriesPerRequest to null (BullMQ requirement)
- Sets enableReadyCheck to false (BullMQ requirement)
- Parses REDIS_PORT as integer, not string

**`mailer.service.test.ts`** — 11 tests
- Calls sendMail with correct to/subject/text fields
- Wraps message in `<p>` tag for HTML body
- Resolves to undefined on success
- Throws on SMTP failure (triggers BullMQ retry)
- Escapes `<script>` tags, `&`, `"`, `'`, `>` characters
- Plain text passes through unchanged (no double-escaping)

**`email.worker.test.ts`** — 11 tests
- Emits PROCESSING then SENT on success
- Calls sendEmail with correct job data
- Throws when sendEmail fails (BullMQ retry mechanism)
- Emits PROCESSING before calling sendEmail (call order)
- Does NOT emit SENT when sendEmail throws
- Emits FAILED only on final attempt (attempt 3 of 3)
- Does NOT emit FAILED on attempt 1 or 2
- Falls back to queue default of 3 when job.opts.attempts is undefined
- Handles null job gracefully

**`notification.gateway.test.ts`** — 7 tests
Uses a real Socket.IO server on a dynamically assigned port (port 0).
- Emits notification-status with correct email and status
- Includes jobId when provided, omits when not
- Includes reason on failure, omits otherwise
- Timestamp is a valid ISO date string
- Broadcasts to multiple connected clients simultaneously
- Room-joined clients receive only their own events

---

### Integration Tests

Real Express router + Supertest. Redis and Socket.IO are mocked.

**`notifications.route.test.ts`** — 17 tests

POST /notifications/email:
- Returns 202 with jobId for valid request
- Calls addEmailJob with correct payload
- Calls emitStatus with QUEUED status
- Returns 400 for missing/invalid fields (6 cases)
- Does not call addEmailJob when validation fails
- Returns 500 when addEmailJob throws
- Does not call emitStatus when addEmailJob throws
- Returns 400 for wrong Content-Type

GET /notifications/queue-status:
- Returns 200 with all four counters
- Returns 0 for missing counters (not undefined)
- Returns 500 when Redis unavailable

---

### Edge Case Tests

**`edge-cases.test.ts`** — 47 tests

- Valid email formats: plus-addressing, subdomains, country TLDs (6 cases)
- Invalid email formats: missing @, double @@, spaces, empty (8 cases)
- Subject at exactly 200 chars (pass) and 201 chars (fail)
- Message at exactly 5000 chars (pass) and 5001 chars (fail)
- Single-character subject and message (min boundary)
- XSS/injection payloads: script tags, SQL injection, null bytes, unicode (7 cases)
- 12kb body → 413 Payload Too Large
- 20 concurrent POST requests — all return 202
- 5 concurrent requests return 5 unique job IDs
- Wrong field types: number, array, null, body-as-array
- Queue status: all zeros, large values, Redis unavailable
- Email address case and special characters preserved exactly

---

## Test Design Principles

**No real external connections in unit tests.**
Every test in `unit/` mocks Redis, SMTP, and Socket.IO. Tests run in under 2 seconds with no network dependency.

**Integration tests mock only infrastructure, not logic.**
The real Express router, Zod validation, and rate limiter all run. Only `addEmailJob` and `emitStatus` are mocked.

**Gateway tests use dynamic ports.**
`httpServer.listen(0)` lets the OS assign a free port. Hardcoded ports collide when multiple test processes run simultaneously.

**Promise-based Socket.IO tests with timeout guards.**
All gateway tests use a `waitForEvent()` helper that wraps listeners in a Promise with a 3-second timeout. Tests fail with a clear message instead of hanging indefinitely.

**Each gateway test uses a unique email address.**
Prevents stale listeners from one test matching events intended for another.

**`jest.clearAllMocks()` not `jest.resetModules()` in `beforeEach`.**
`resetModules()` clears the module registry including mocked modules — the next import loads real Redis/BullMQ. `clearAllMocks()` only resets call history, which is all that is needed between tests.

**Captured closure pattern for worker tests.**
The BullMQ Worker constructor is mocked to capture the processor function and worker instance into an outer `captured` variable. Tests call `captured.processor()` directly — no real Redis required, no dynamic import loops.
