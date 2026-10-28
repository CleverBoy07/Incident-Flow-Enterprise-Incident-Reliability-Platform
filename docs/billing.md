# Billing, autopay, and the platform panel

IncidentFlow is sold as a **free trial followed by one paid plan**, billed **monthly with autopay**
through **Razorpay** (INR — UPI Autopay, cards, net-banking e-mandates) or **Stripe** (USD — cards,
Apple Pay, Google Pay). Both providers' hosted pages collect payment details; IncidentFlow never sees
card numbers, UPI PINs, or bank credentials, which keeps PCI DSS scope at SAQ A.

## Customer journey

```mermaid
sequenceDiagram
  actor Owner
  participant UI as IncidentFlow UI
  participant B as billing-service
  participant P as Razorpay / Stripe
  Owner->>UI: Create workspace
  UI->>B: GET /billing/entitlement (first touch)
  B-->>UI: TRIALING, 14 days left (trial starts)
  Owner->>UI: Billing → Subscribe with autopay (INR or USD)
  UI->>B: POST /billing/checkout {provider}
  B->>P: create subscription / checkout session (orgId in metadata)
  P-->>B: hosted URL
  UI->>P: redirect — customer authorizes recurring payment
  P->>B: signed webhook (activated / charged / checkout.session.completed)
  B->>B: verify signature → ledger (dedupe) → ACTIVE + payment row
  P-->>UI: redirect back to /admin/billing?checkout=success (UI polls until ACTIVE)
  loop every month (autopay)
    P->>B: charged / invoice.paid → stays ACTIVE, new period end
    P->>B: pending / invoice.payment_failed → PAST_DUE with 7-day grace
  end
  Owner->>UI: Cancel autopay
  UI->>B: POST /billing/cancel → provider cancel-at-period-end
  P->>B: subscription ended → EXPIRED when the paid period is over
```

## States and access

| Status | Paid actions (declare incidents, upload, AI) | Reads | How it is reached |
| --- | --- | --- | --- |
| `TRIALING` | ✅ until `trialEndsAt` | ✅ | First billing touch (signup) |
| `ACTIVE` | ✅ (safety stop if no renewal arrives within period end + grace) | ✅ | Successful charge |
| `PAST_DUE` | ✅ until `graceUntil` (7 days from the *first* failure) | ✅ | Failed autopay; provider retries |
| `CANCELLED` | ✅ until the paid period ends | ✅ | Owner cancelled autopay |
| `EXPIRED` | ❌ (HTTP 402) | ✅ | Trial not converted, retries exhausted, subscription ended |

**Data is never held hostage**: an inactive organization can still read all incidents, timelines, files,
and analytics. Only *new* paid actions return `402 Payment Required` with a clear message.

Rules live in one pure function, [`entitlementFor`](../apps/billing-service/src/billing/entitlement.ts),
covered by unit tests for every state.

## Enforcement across services

Incident, file, and AI services ask billing via a shared
[`EntitlementClient`](../packages/shared/src/billing/entitlement-client.ts):

- `GET /billing/internal/entitlements/:orgId` with `x-billing-service-token` (blocked at the edge).
- Cached per process: positive 60 s, negative 15 s (a fresh payment unlocks quickly).
- **Fails open** if billing is unreachable, logged and counted as
  `incidentflow_entitlement_checks_total{outcome="fail_open"}`. A billing outage must never stop a
  customer from responding to a production incident. The trade-off is that billing downtime grants
  temporary free access, which is the commercially safer failure.
- If `BILLING_SERVICE_BASE_URL` is unset, billing is disabled (self-hosted mode) and everyone is active.

## Webhooks: correctness under retries, duplicates, and reordering

`POST /billing/webhooks/razorpay` and `/billing/webhooks/stripe` are public but **authenticated by
signature** over the exact raw bytes:

| Provider | Verification |
| --- | --- |
| Razorpay | `X-Razorpay-Signature` = HMAC-SHA256(raw body, webhook secret), constant-time compare |
| Stripe | `Stripe-Signature: t=…,v1=…` = HMAC-SHA256(`t.` + raw body); rejects timestamps older than 5 minutes (replay protection); any matching `v1` accepted (secret rotation) |

Processing ([`BillingService.applyEvent`](../apps/billing-service/src/billing/billing.service.ts)) runs in
**one transaction**:

1. Insert into `WebhookEvent` with unique `(provider, eventId)` — a duplicate delivery hits the constraint
   and returns `200 {outcome: "DUPLICATE"}` without side effects (verified with 5 concurrent deliveries on
   real PostgreSQL: exactly 1 processed).
2. Find the organization by subscription ID, else by the `organizationId` metadata we attached at
   checkout, else by customer ID. Unknown → `IGNORED` (still 200, so the provider stops retrying).
3. Apply the status only if the event is **not older** than the last status-changing event
   (`lastEventAt`). Providers do not guarantee ordering; a late "charged" can never resurrect an
   expired subscription (`STALE`).
4. Upsert the payment by `(provider, providerPaymentId)`.
5. Any error rolls back the ledger row too, so the provider's automatic retry processes it again.

## Platform panel (the company running IncidentFlow)

Operators are designated by email in `PLATFORM_ADMIN_EMAILS`; the auth service adds a `platform`
claim to their access tokens (never to refresh tokens, and recomputed on every refresh, so removing an
email revokes access within 15 minutes). No customer-facing API can grant it.

`/platform` in the UI (and `/auth/platform/*`, `/billing/platform/*`):

- **Overview:** customer organizations, active users, paying/trialing/past-due counts, estimated MRR per
  currency (active subscriptions × list price), revenue collected in 30 days, failed payments, trials
  ending within 7 days.
- **Customers:** every organization with owner, users, billing status; **extend trial** (1–90 days, not
  for paying customers); **suspend/reinstate** (suspension blocks sign-in and revokes all members'
  refresh tokens immediately).
- **Payments** and **webhook ledger** (including duplicates, ignored, and stale events) for support and
  reconciliation.

The customer side (the "client panel") is each organization's own admin area: Users (invite by email,
roles, deactivate), Billing, Audit log, Notifications, Files.

## Going live — what you must do (cannot be done from code)

1. **Accounts and verification.** Create Razorpay and Stripe accounts and complete their KYC / business
   verification (company details, bank account, PAN/GST for Razorpay). Razorpay subscriptions and
   international cards may need to be enabled on request. Stripe availability in India is limited for new
   accounts; check before relying on it.
2. **Create the plan.**
   - Razorpay: Subscriptions → Plans → monthly plan at your INR price → `RAZORPAY_PLAN_ID`.
   - Stripe: Products → recurring monthly Price in USD → `STRIPE_PRICE_ID`.
   - Set `BILLING_PRICE_INR_MINOR` / `BILLING_PRICE_USD_MINOR` to the same amounts (display only).
3. **API keys.** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `STRIPE_SECRET_KEY` — start with **test mode**
   keys (`rzp_test_…`, `sk_test_…`).
4. **Webhooks.** Point them at `https://<your-domain>/billing/webhooks/razorpay` (events: `subscription.*`,
   `payment.failed`) and `/billing/webhooks/stripe` (events: `checkout.session.completed`,
   `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`). Copy the
   signing secrets into `RAZORPAY_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET`. Webhooks need a public
   HTTPS URL; for local testing use the Stripe CLI (`stripe listen --forward-to localhost/billing/webhooks/stripe`).
5. **Stripe customer portal.** Activate it in the dashboard so "Manage payment method" works.
6. **Public URL and legal.** Set `APP_PUBLIC_URL` to your HTTPS domain. Have a lawyer review the draft
   Terms, Privacy, and Refund pages (`/terms`, `/privacy`, `/refunds`) — Razorpay requires these to be
   published on your site before activation. Add GST/tax handling as advised by your accountant.
7. **Test the whole loop in test mode**: subscribe, renew (Stripe test clocks / Razorpay test
   subscriptions), fail a payment (Stripe test card `4000 0000 0000 0341`), cancel. Then switch to live
   keys.

## Verified vs. not verified

| Verified | How |
| --- | --- |
| Entitlement rules for every state | Unit tests |
| Signature verification (valid, tampered body, wrong secret, missing, stale, malformed) for both providers | Unit tests + live stack (unsigned/tampered rejected with 400) |
| Provider request shapes (Razorpay subscription with org notes; Stripe subscription Checkout with metadata + idempotency key) | Unit tests with a recording fetch |
| Idempotency under 5 concurrent duplicates, out-of-order protection, rollback on failure | Real PostgreSQL integration test |
| Full lifecycle on the running stack: trial → halted (402 on new incident, reads OK) → charged (reactivated, duplicate ignored, payment recorded) → Stripe failed invoice (grace) | E2E journey with correctly signed webhooks |
| Checkout without credentials returns 503, never a fake success | E2E |
| Platform panel: org list, metrics, webhook ledger, trial extension, suspension blocks login, reinstatement | E2E |

**Not verified:** real calls to Razorpay and Stripe APIs (no keys were provided), real money movement,
the providers' hosted checkout pages, and their actual webhook payloads beyond the documented formats.
Run step 7 above with test-mode keys before launch.
