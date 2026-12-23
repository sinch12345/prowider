# Prowider: Lead Generation and Automatic Distribution

Customers submit an enquiry; the system saves it and delivers it to exactly three providers using fixed allocation rules, a persistent fair rotation and monthly quotas. Providers see leads live on a dashboard.

**Live demo:** https://prowider-two-zeta.vercel.app/
- Customer form: `/request-service`
- Provider dashboard: `/dashboard`
- Test panel: `/test-tools` (needs the test key, shared with the evaluators separately)

## Stack
Next.js 16 (App Router) + TypeScript, API routes as backend, PostgreSQL (Neon), Prisma 6, Zod, Tailwind. Deployed on Vercel (functions in `sin1`, next to the database).

## Run locally
```bash
npm install
cp .env.example .env        # then fill in the values
npx prisma migrate deploy   # create tables
npx prisma db seed          # 3 services, 8 providers, rules
npm run dev                 # http://localhost:3000
```
Generate secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Pooled Neon connection (app) |
| `DIRECT_URL` | Direct Neon connection (migrations) |
| `WEBHOOK_SECRET` | HMAC secret shared with the payment gateway |
| `TEST_TOOLS_KEY` | Protects `/test-tools` and `/api/admin/*` |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional real email; otherwise emails are simulated in the server log |

Scripts: `npx tsx scripts/test-allocation.ts` (rotation, duplicates, 20 simultaneous leads, DB invariants) and `npx tsx scripts/test-webhook.ts` (needs the dev server running).

## Database design
| Table | Role |
|---|---|
| `Service`, `Provider`, `ProviderService` | Services, providers (quota, active flag, subscription state) and who offers what |
| `AllocationRule` | Per service: `MANDATORY` providers and the rotation `POOL` (rules live in the DB, so they survive restarts) |
| `RotationCursor` | Persistent rotation position per service |
| `Lead` | Enquiry with status `ASSIGNED` or `PENDING_ALLOCATION` and a recorded `pendingReason` |
| `LeadAssignment` | Lead-to-provider link plus notification status, attempts and last error |
| `Payment`, `PaymentEvent`, `WebhookLog` | Subscription payments, processed gateway events (idempotency), and an audit log of every webhook call |
| `AppSetting` | Small key/value flags (e.g. email failure simulation) |

Constraints that enforce correctness in the database:
- `UNIQUE(mobile, serviceId)` on `Lead`: no duplicate enquiry per service
- `UNIQUE(leadId, providerId)` on `LeadAssignment`: no provider gets a lead twice
- `CHECK(quotaUsed >= 0 AND quotaUsed <= monthlyQuota)` on `Provider`: quota can never be exceeded, even by a bug
- `UNIQUE(eventId)` on `PaymentEvent` and `UNIQUE(gatewayOrderId)` on `Payment`: webhook idempotency

## Lead distribution and concurrency
Each enquiry is processed in **one database transaction**:
1. Insert the lead (the unique constraint rejects duplicates, even simultaneous ones; the API returns 409).
2. Lock the service's `RotationCursor` row (`SELECT ... FOR UPDATE`), then lock all candidate providers in ascending id order. A fixed lock order prevents deadlocks, and leads of the same service are serialized.
3. Reset a provider's quota lazily if its stored month (`quotaPeriod`) is not the current month.
4. If any **mandatory** provider is inactive or out of quota, the lead is saved as `PENDING_ALLOCATION` with the reason, no quota is used and no assignments are created. Rules are never silently violated.
5. Otherwise fill the remaining slots from the pool by rotation starting at the saved cursor, skipping inactive or exhausted providers.
6. Increment quotas with one guarded `UPDATE ... WHERE quotaUsed < monthlyQuota` (the row count is verified), insert the assignments, advance the cursor and mark the lead `ASSIGNED`.

Any failure rolls the entire transaction back, so there are no partial allocations. Pending leads can be retried safely (the lead row is locked and its status re-checked).

## Real-time updates
Server-Sent Events (`/api/stream`) with automatic polling fallback (`/api/changes`). Because Vercel runs many serverless instances, the database is the source of truth: the stream checks a cheap change signature every 2 seconds and the dashboard refetches when it changes. The stream closes every ~50 s and the browser reconnects. A production system would use Postgres `LISTEN/NOTIFY` or a managed pub/sub.

## Notifications and recovery
Emails are sent after the allocation transaction commits, so a failing email can never lose a lead. Each assignment records `notificationStatus`, attempts and the last error. Retry only updates those columns (it never inserts assignments), and an atomic claim with a 60-second lock prevents two workers from sending the same email.

## Webhook security and duplicate prevention
- The gateway sends `x-signature` = HMAC-SHA256 (hex) of the **raw body** with `WEBHOOK_SECRET`; it is verified with a constant-time comparison. Missing or invalid signatures get 401 and are logged.
- Duplicate protection: inserting the `PaymentEvent` (unique `eventId`) is the first statement of the processing transaction, so a replayed or simultaneous duplicate fails and rolls back. It is counted in `duplicateCount` and logged as `DUPLICATE`.
- The payment row is locked, and the quota reset happens only if the payment is still `PENDING`. A different event for an already settled payment is recorded as `IGNORED`.
- `POST /api/subscribe` only creates a `PENDING` payment. Only a verified webhook can activate a subscription.
- Failed payments are recorded with a reason, and the quota is untouched.

## API
| Method and path | Description |
|---|---|
| `GET /api/services` | List services |
| `POST /api/leads` | Submit an enquiry: `{customerName, mobile, city, serviceId, description}`. 201 saved, 400 validation errors (`fieldErrors`), 409 duplicate |
| `GET /api/dashboard` | All providers with quota, totals and remaining quota |
| `GET /api/providers/:id/leads?page&pageSize&search&serviceId` | Paginated, searchable, filterable leads of one provider |
| `GET /api/stream` | SSE stream of data-change events |
| `GET /api/changes` | Current change signature (polling fallback) |
| `POST /api/subscribe` | `{providerId}`: creates a pending payment and returns `orderId` |
| `POST /api/webhook/payment-success` | Signed gateway callback: `{eventId, type: "payment.success" \| "payment.failed", orderId, reason?}`. 200 processed, duplicate or ignored; 400 malformed; 401 bad signature; 404 unknown order |
| `/api/admin/*` | Overview, lead generation, payment simulation, retry, provider controls, reset. All require the `x-admin-key` header |

Signing example:
```bash
node -e "const c=require('crypto');const b=JSON.stringify({eventId:'evt_12345678',type:'payment.success',orderId:'order_xxx'});console.log(b);console.log(c.createHmac('sha256',process.env.WEBHOOK_SECRET).update(b).digest('hex'))"
```

## Assumptions and limits
- A provider's monthly quota of 10 is shared across all services. It resets lazily at the start of each UTC month, or when a payment webhook succeeds.
- `/api/subscribe` has no login (the assignment has no provider authentication). In production the provider would come from the session.
- Webhook signature covers the body only. A real gateway would also sign a timestamp and reject old requests.
- `/test-tools` uses a shared key stored in the tab's session storage; every API call is re-checked on the server.