#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# API Test Script
# Run: bash API_TESTS.sh
# Requires: server running on localhost:3000 (npm run dev in another terminal)
# ─────────────────────────────────────────────────────────────────────────────

BASE="http://localhost:3000"
GREEN='\033[0;32m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m' # No Colour

echo ""
echo "=============================================="
echo " Notification Service — API Tests"
echo "=============================================="
echo ""

# ── 1. Health Check ───────────────────────────────────────────────────────────
echo -e "${BLUE}[1] Health Check${NC}"
curl -s "$BASE/health" | python3 -m json.tool 2>/dev/null || curl -s "$BASE/health"
echo ""

# ── 2. POST /notifications/email — Happy Path ─────────────────────────────────
echo -e "${BLUE}[2] POST /notifications/email — valid request${NC}"
curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"to":"user@example.com","subject":"Welcome","message":"Welcome to the platform"}' \
  | python3 -m json.tool 2>/dev/null || curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"to":"user@example.com","subject":"Welcome","message":"Welcome to the platform"}'
echo ""

# ── 3. Queue Status ───────────────────────────────────────────────────────────
echo -e "${BLUE}[3] GET /notifications/queue-status${NC}"
curl -s "$BASE/notifications/queue-status" | python3 -m json.tool 2>/dev/null || curl -s "$BASE/notifications/queue-status"
echo ""

# ── 4. Validation — Missing "to" (expect 400) ─────────────────────────────────
echo -e "${BLUE}[4] POST — missing 'to' field (expect 400)${NC}"
curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"subject":"Hello","message":"Hi"}' \
  | python3 -m json.tool 2>/dev/null || curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"subject":"Hello","message":"Hi"}'
echo ""

# ── 5. Validation — Invalid email (expect 400) ────────────────────────────────
echo -e "${BLUE}[5] POST — invalid email format (expect 400)${NC}"
curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"to":"not-an-email","subject":"Hello","message":"Hi"}' \
  | python3 -m json.tool 2>/dev/null || curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"to":"not-an-email","subject":"Hello","message":"Hi"}'
echo ""

# ── 6. Validation — Empty subject (expect 400) ────────────────────────────────
echo -e "${BLUE}[6] POST — empty subject (expect 400)${NC}"
curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"to":"user@example.com","subject":"","message":"Hi"}' \
  | python3 -m json.tool 2>/dev/null || curl -s -X POST "$BASE/notifications/email" \
  -H "Content-Type: application/json" \
  -d '{"to":"user@example.com","subject":"","message":"Hi"}'
echo ""

# ── 7. Burst — 5 jobs quickly ─────────────────────────────────────────────────
echo -e "${BLUE}[7] Burst — queue 5 jobs simultaneously${NC}"
for i in 1 2 3 4 5; do
  curl -s -X POST "$BASE/notifications/email" \
    -H "Content-Type: application/json" \
    -d "{\"to\":\"user${i}@example.com\",\"subject\":\"Job ${i}\",\"message\":\"Message ${i}\"}" &
done
wait
echo ""

# ── 8. Queue status after burst ───────────────────────────────────────────────
echo -e "${BLUE}[8] Queue status after burst${NC}"
sleep 1
curl -s "$BASE/notifications/queue-status" | python3 -m json.tool 2>/dev/null || curl -s "$BASE/notifications/queue-status"
echo ""

echo "=============================================="
echo " Done. Check server logs and ethereal.email"
echo " for email capture results."
echo "=============================================="
echo ""
