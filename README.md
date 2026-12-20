# Club subscription bot

Telegram membership bot built with Node.js, grammY, Cloudflare Workers and Cloudflare D1. It shares the **existing `salon-booking-db`** binding with `salon-booking-bot`; all its tables use the `club_` prefix.

Sharing D1 avoids creating another database resource. Reads, writes, storage, and the database's single-threaded query capacity are shared, so this does not reduce usage quotas. See [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [pricing](https://developers.cloudflare.com/d1/platform/pricing/).

## Project structure

```text
club-subscription-bot/
├── migrations/1000_club_subscriptions.sql  # club_* D1 tables
├── src/
│   ├── app/                                 # Worker request handlers and bot wiring
│   ├── config/                              # Worker environment validation
│   ├── features/
│   │   ├── access/                          # Single-use invites, joins, removal
│   │   ├── admin/                           # Stats, search, payments, manual actions
│   │   ├── payments/                        # Checkout adapter, webhook, payment state
│   │   ├── plans/                           # Tariff selection and subscription screen
│   │   └── subscriptions/                   # Renewal, expiry and scheduled messages
│   ├── shared/                              # Date/price formatting and HMAC helpers
│   └── index.js                             # Cloudflare Worker entrypoint
├── cloudflare.config.ts                     # Worker and shared D1 binding
└── seed.example.sql                         # Example tariffs
```

Handlers deal with Telegram updates. Feature services apply subscription rules. Repositories own D1 queries. `src/app/create-bot.js` wires dependencies; `src/index.js` routes Telegram, payment, and scheduled events.

## What is implemented

- `/start`, tariff selection, subscription status, support, and single-use invite delivery.
- A single current subscription per Telegram ID. Renewals extend from `max(ends_at, now)`.
- Paymock checkout invoices, minor-unit currency conversion, idempotent payment activation, and manual review on mismatches.
- Paymock callbacks are confirmed against the authenticated invoice-status API before they can activate or revoke access.
- Hourly cron processing with 3-day/1-day reminder windows, notification de-duplication per expiry date, and expiry removal.
- Reissue invite flow with a configurable cooldown; `chat_member` checks remove channel members without active access.
- Admin allowlist, summary, subscriber list, user lookup, payment list, manual `/grant`, and `/kick` with audit rows.
- Refunds revoke the subscription and channel access immediately.

Grace periods are not enabled. Refunds end access immediately, following the default in the supplied requirements.

## Paymock payments

The club bot creates invoices through `POST /api/merchant/invoice/create` and sends the customer to the returned `pageUrl`. It sends a project token in `X-Token`; use a project token (`pmk_live_…`) for this bot, not the account-wide MCP token (`pmk_usr_…`). Plan prices are stored and displayed in UAH, while the gateway converts them to Paymock's minor units (kopiykas) and uses currency code `980`.

Paymock callbacks arrive at `POST /payments/webhook` with `invoiceId`, `status`, `amount`, `ccy`, and `reference`. The Paymock webhook documentation does not define a callback signature. The Worker therefore treats the callback only as a notification: it reads the invoice again through the authenticated status endpoint and checks the current status, amount, currency, invoice ID, and `club-payment-<id>` reference before changing subscription access. The browser return page is never treated as proof of payment.

Supported Paymock states are `success` (activate access), `failure` and `expired` (mark the attempt failed), and `reversed` (record refund and revoke access). Intermediate states (`created`, `processing`, `hold`) do not grant access.

## Cloudflare setup

1. Use Node.js 22.18+ and install dependencies with `npm install`.
2. Use the existing shared D1 database `salon-booking-db` in region EEUR. All four bot projects point to its same database ID.
3. This bot's `club_*` schema is already applied remotely and tracked in Wrangler's D1 migration history. For local development, apply only this bot's migration:

   ```sh
   npm run db:migrate:local
   ```

4. Copy `.dev.vars.example` to `.dev.vars` and set `BOT_TOKEN`, `WEBHOOK_SECRET`, and the Paymock project token as `PAYMENT_API_TOKEN`. Keep `.dev.vars` local and uncommitted. The Paymock URL, provider name, currency, and numeric currency code are already set in `cloudflare.config.ts`.
5. Add real tariffs to D1 using the dashboard console. `seed.example.sql` contains demo rows; replace them before use.
6. Add this bot as a channel administrator with permission to invite and ban members. Register a Telegram webhook at `https://<worker>.<subdomain>.workers.dev/telegram` and include `message`, `callback_query`, and `chat_member` in `allowed_updates`. Set Telegram's `secret_token` to `WEBHOOK_SECRET`.
7. The bot sends `https://<worker>.<subdomain>.workers.dev/payments/webhook` as the `webHookUrl` on each invoice. No webhook signing secret is needed; the Worker verifies callbacks by reading the invoice through Paymock's authenticated status API.
8. Replace the remaining placeholders for `CLUB_CHAT_ID`, club text, support URL, and `ADMIN_IDS` in `cloudflare.config.ts`. Store `BOT_TOKEN`, `WEBHOOK_SECRET`, and `PAYMENT_API_TOKEN` as Worker secrets. For an already deployed Worker, the installed Cloudflare CLI docs list `npx wrangler secret put PAYMENT_API_TOKEN --name club-subscription-bot`; Wrangler does not read `cloudflare.config.ts`, so continue using the project `cf` CLI for development and deployment. Deploy with `npm run deploy` when ready. The Worker runs expiry and reminder jobs hourly.

`cloudflare.config.ts` uses the same D1 database ID as the other three bots and a distinct Worker name. Do not create another D1 database for this bot.

## Admin commands

- `/admin` — counts, recent revenue, and command guide.
- `/subscribers` — active members and expiry dates.
- `/user <tg_id|username>` — find a member.
- `/payments` — recent payment statuses.
- `/grant <tg_id> <plan_id>` — grant or extend a plan; records an audit action.
- `/kick <tg_id>` — revoke access and record an audit action.

Only IDs listed in `ADMIN_IDS` can use these commands.
