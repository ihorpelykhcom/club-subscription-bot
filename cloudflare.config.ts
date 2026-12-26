import { bindings, defineConfig, triggers } from 'cf/config';

const botId = process.env.BOT_ID ?? 'club-subscription-bot';
const publicUrl = process.env.PUBLIC_URL ?? 'https://bot.example.com';
const botDomain = process.env.BOT_DOMAIN;
const adminIds = process.env.ADMIN_IDS ?? '8331424769';
const clubChatId = process.env.CLUB_CHAT_ID ?? '-1000000000000';
const paymentApiBaseUrl = process.env.PAYMENT_API_BASE_URL ?? 'https://payments.example.com';
const supportUrl = process.env.SUPPORT_URL ?? 'https://t.me/your_support';

export default defineConfig({
  worker: {
    name: 'club-subscription-bot',
    entrypoint: './src/worker-api.ts',
    compatibilityFlags: ['nodejs_compat'],
    workersDev: true,
    compatibilityDate: '2026-12-06',
    ...(botDomain ? { domains: [botDomain] } : {}),
    observability: {
      enabled: true,
      traces: { enabled: true, headSamplingRate: 0.1 },
      logs: { enabled: true, invocationLogs: true },
    },
    triggers: [triggers.scheduled({ schedule: '0 * * * *' })],
    env: {
      BACKEND_API_URL: bindings.text(process.env.BACKEND_API_URL ?? 'https://demo.api.ihorcore.com'),
      INTERNAL_API_SECRET: bindings.secret(),
      BOT_ID: bindings.text(botId),
      PUBLIC_URL: bindings.text(publicUrl),
      BOT_TOKEN: bindings.secret(),
      WEBHOOK_SECRET: bindings.secret(),
      PAYMENT_API_TOKEN: bindings.secret(),
      PAYMENT_API_BASE_URL: bindings.text(paymentApiBaseUrl),
      PAYMENT_PROVIDER: bindings.text('paymock'),
      PAYMENT_CURRENCY: bindings.text('UAH'),
      PAYMENT_CURRENCY_CODE: bindings.text('980'),
      CLUB_CHAT_ID: bindings.text(clubChatId),
      CLUB_TITLE: bindings.text('Клуб спільноти'),
      CLUB_DESCRIPTION: bindings.text('Оберіть тариф, щоб долучитися до закритої спільноти.'),
      SUPPORT_URL: bindings.text(supportUrl),
      ADMIN_IDS: bindings.text(adminIds),
      TIME_ZONE: bindings.text('Europe/Kyiv'),
      INVITE_REISSUE_MINUTES: bindings.text('10'),
      AUTO_KICK_ENABLED: bindings.text('false'),
    },
  },
});
