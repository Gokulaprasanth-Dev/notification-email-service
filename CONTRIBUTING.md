# Contributing

Thank you for your interest in this project. Contributions are welcome.

---

## Getting Started

```bash
git clone https://github.com/yourusername/notification-service.git
cd notification-service
npm install
cp .env.example .env
# Add Ethereal SMTP credentials to .env
npm run dev
```

---

## Making Changes

1. Create a branch: `git checkout -b feature/your-feature-name`
2. Make your changes
3. Run tests: `npm test`
4. Ensure coverage thresholds pass: `npm run test:coverage`
5. Commit with a clear message: `git commit -m "feat: add SMS notification support"`
6. Open a pull request

---

## Code Walkthrough (for understanding the codebase)

### Recommended reading order

**1. `src/types/email.types.ts`** — Start here. Defines the data contracts for the whole system: `EmailJobData`, `EmailJobStatus`, `NotificationStatusPayload`. Everything else references these.

**2. `src/config/redis.config.ts`** — The factory function pattern. Key point: BullMQ requires separate Redis connections for Queue and Worker — this factory ensures each caller gets an independent options object.

**3. `src/socket/notification.gateway.ts`** — Socket.IO setup and the `emitStatus()` function. Note that `initSocketServer()` must run before the worker starts.

**4. `src/services/mailer.service.ts`** — Nodemailer singleton, HTML escaping, fail-fast config validation.

**5. `src/queues/email.queue.ts`** — BullMQ Queue with retry policy (3 attempts, exponential backoff 2s/4s/8s).

**6. `src/queues/email.worker.ts`** — The job processor. Note the retry boundary logic: `FAILED` only emits after all attempts are exhausted, not on every failure.

**7. `src/routes/notifications.route.ts`** — The POST endpoint. Five-step flow: rate limit → validate → queue → emit QUEUED → 202.

**8. `src/app.ts`** — Bootstrap. The initialization order is critical — see ARCHITECTURE.md.

---

## Commit Message Convention

```
feat:     new feature
fix:      bug fix
docs:     documentation only
test:     adding or updating tests
refactor: code change that is not a feature or fix
chore:    build process, dependency updates
```

---

## Running Tests

```bash
npm test                 # all tests
npm run test:coverage    # with coverage report
```

All pull requests must pass all 91 tests and maintain coverage thresholds.
