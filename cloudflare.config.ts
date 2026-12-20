import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'club-subscription-bot',
    entrypoint: './src/index.ts',
    compatibilityDate: '2026-12-06',
    observability: {
      enabled: true,
      traces: { enabled: true, headSamplingRate: 0.1 },
      logs: { enabled: true, invocationLogs: true },
    },
    triggers: [triggers.scheduled({ schedule: '0 * * * *' })],
    env: {
      DB: bindings.d1({ name: 'salon-booking-db', id: 'YOUR_D1_DATABASE_ID' }),
      BOT_ID: bindings.text('your-bot-id'),
      PUBLIC_URL: bindings.text('https://bot.example.com'),
      BOT_TOKEN: bindings.secret(),
      WEBHOOK_SECRET: bindings.secret(),
      PAYMENT_API_TOKEN: bindings.secret(),
      PAYMENT_API_BASE_URL: bindings.text('https://payments.example.com'),
      PAYMENT_PROVIDER: bindings.text('paymock'),
      PAYMENT_CURRENCY: bindings.text('UAH'),
      PAYMENT_CURRENCY_CODE: bindings.text('980'),
      CLUB_CHAT_ID: bindings.text('-1000000000000'),
      CLUB_TITLE: bindings.text('Клуб спільноти'),
      CLUB_DESCRIPTION: bindings.text('Оберіть тариф, щоб долучитися до закритої спільноти.'),
      SUPPORT_URL: bindings.text('https://t.me/your_support'),
      ADMIN_IDS: bindings.text('YOUR_TELEGRAM_USER_ID'),
      TIME_ZONE: bindings.text('Europe/Kyiv'),
      INVITE_REISSUE_MINUTES: bindings.text('10'),
      AUTO_KICK_ENABLED: bindings.text('false'),
    },
  },
});
