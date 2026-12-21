# Club Subscription Bot

Paid community & subscription management Telegram bot with checkout, promo/gift codes, trial access, referrals, and analytics on Cloudflare Workers + D1.

## Features

- Tariff catalog and payment gateway integration with webhook replay protection
- Promo codes (`/promo`), one-time gift codes (`/gift`, `/redeem`), and 3-day free trial
- Referral bonus days credited automatically after the first paid checkout
- Invite link reissue with D1 concurrency locks and automated expiry reminders (cron)
- Safe refund handling recomputing remaining subscription periods
- Admin plan CRUD, financial analytics (MRR, conversion, revenue), CSV export, and retention survey

## Tech Stack

- **Runtime:** Cloudflare Workers (`compatibilityDate: 2026-12-06`)
- **Language:** Strict TypeScript (`<= 200` lines per source module)
- **Bot Framework:** [grammY](https://grammy.dev/)
- **Database:** Cloudflare D1 (parameterized SQL)
- **Tests:** Node.js native test runner (`node --test`)
- **CI:** GitHub Actions (`.github/workflows/ci.yml`)
- **Scheduled Trigger:** `0 * * * *`

## Architecture

```text
src/
├── app
│   ├── create-bot.ts
│   └── webhook.ts
├── config
│   └── env.ts
├── features
│   ├── access
│   │   ├── handlers.ts
│   │   ├── repository.ts
│   │   ├── service.ts
│   │   └── types.ts
│   ├── admin
│   │   ├── extra-handlers.ts
│   │   ├── handlers.ts
│   │   ├── repository.ts
│   │   ├── service.ts
│   │   └── views.ts
│   ├── payments
│   │   ├── gateway.ts
│   │   ├── repository.ts
│   │   └── service.ts
│   ├── plans
│   │   ├── extra-handlers.ts
│   │   ├── handlers.ts
│   │   ├── keyboards.ts
│   │   ├── repository.ts
│   │   └── service.ts
│   ├── promos
│   │   ├── math.ts
│   │   └── repository.ts
│   └── subscriptions
│       ├── repository.ts
│       └── service.ts
├── shared
│   ├── crypto.ts
│   ├── html.ts
│   ├── locks.ts
│   ├── menu-labels.ts
│   ├── notifications.ts
│   ├── telegram.ts
│   ├── time.ts
│   └── types.ts
└── index.ts
```

## Environment Variables & Secrets

Copy `.dev.vars.example` to `.dev.vars` for local development. **Never commit `.dev.vars` or real tokens.**

| Name | Type | Description |
|---|---|---|
| `BOT_TOKEN` | Secret | Required secret configured via Cloudflare Dashboard / `cf deploy --secrets-file` |
| `WEBHOOK_SECRET` | Secret | Required secret configured via Cloudflare Dashboard / `cf deploy --secrets-file` |
| `PAYMENT_API_TOKEN` | Secret | Required secret configured via Cloudflare Dashboard / `cf deploy --secrets-file` |
| `BOT_ID` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `PUBLIC_URL` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `PAYMENT_API_BASE_URL` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `PAYMENT_PROVIDER` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `PAYMENT_CURRENCY` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `PAYMENT_CURRENCY_CODE` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `CLUB_CHAT_ID` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `CLUB_TITLE` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `CLUB_DESCRIPTION` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `SUPPORT_URL` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `ADMIN_IDS` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `TIME_ZONE` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `INVITE_REISSUE_MINUTES` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |
| `AUTO_KICK_ENABLED` | Var | Environment variable (set in `cloudflare.config.ts` or Cloudflare Dashboard) |

## Quick Start

**Prerequisites:** Node.js >= 22.18 and a Cloudflare account.

```bash
npm install
cp .dev.vars.example .dev.vars
# Fill in your secrets in .dev.vars
npm run typecheck
npm test
npm run dev
```

## Database Migrations

Migrations are stored in `migrations/`:

- `migrations/1000_club_subscriptions.sql`
- `migrations/1001_club_enhancements.sql`

Replace `YOUR_D1_DATABASE_ID` in `cloudflare.config.ts` and `package.json` (or configure the `DB` binding in the Cloudflare Dashboard), then run:

```bash
npm run db:migrate:local
npm run db:migrate:remote
```

## Deployment & Webhook

Deploy via Cloudflare Workers (Dashboard GitHub integration or CLI):

```bash
npx cf deploy --secrets-file .dev.vars
```

Register your Telegram webhook using **your own** deployed Worker URL:

```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://<YOUR_WORKER_DOMAIN>/telegram","secret_token":"<WEBHOOK_SECRET>"}'
```

Health check endpoint:

```text
GET https://<YOUR_WORKER_DOMAIN>/health
```

Returns `200 OK` with `{"ok": true, "botId": "...", "db": "ok", "timestamp": "..."}` (or `503` if D1 is unreachable).

## Testing

Unit tests (`tests/club.test.ts`):

```bash
npm test
```

## License

[MIT](./LICENSE)
