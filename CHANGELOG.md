# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0] - 2026-03-22

### Added

**Core Features**
- Email queue system using BullMQ backed by Redis
- Background email sending via Nodemailer with Ethereal support for development
- Real-time WebSocket notifications via Socket.IO for every job lifecycle stage
- Queue monitoring API endpoint (`GET /notifications/queue-status`)
- Health check endpoint (`GET /health`) for Docker and load balancer integration

**Reliability**
- Automatic retry with exponential backoff (3 attempts: 2s, 4s, 8s)
- Graceful shutdown — in-flight jobs complete before process exits
- Redis connection pooling — separate connections for Queue and Worker as required by BullMQ
- Fail-fast SMTP configuration validation on first email attempt

**Security**
- HTML escaping on email body to prevent XSS injection
- Rate limiting — 100 requests per 15 minutes per IP address
- JSON body size limit (10kb) to prevent DoS attacks
- CORS configuration with environment-based origin control
- Credentials never logged — only host/port appear in logs

**Scalability**
- Socket.IO rooms scoped per email address — clients only receive their own job updates
- Worker concurrency of 5 — processes up to 5 jobs simultaneously
- Completed job cleanup — keeps last 100 completed, 200 failed jobs in Redis

**Developer Experience**
- Full TypeScript with strict mode enabled
- `@/` path aliases throughout for clean imports
- Winston structured logging with colourised development output
- Ethereal email integration — preview sent emails at ethereal.email/messages
- Visual test client (`test-client.html`) for real-time WebSocket demo
- Shell script (`API_TESTS.sh`) for manual API testing

**Testing**
- 91 tests across unit, integration, and edge case suites
- Jest with ts-jest for TypeScript test execution
- Supertest for HTTP route integration tests
- Real Socket.IO server tests with dynamic port binding
- Captured closure pattern for BullMQ Worker unit tests (no real Redis needed)
- Coverage thresholds enforced: 70% branches, 80% functions, 80% lines

**Infrastructure**
- Docker multi-stage build (builder + production stages)
- Docker Compose setup — one command starts app + Redis
- Production build via `tsc && tsc-alias` for path alias resolution
