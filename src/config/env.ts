export interface ClubEnv {
  DB?: D1Database;
  BOT_TOKEN?: string;
  WEBHOOK_SECRET?: string;
  PAYMOCK_WEBHOOK_SECRET?: string;
  PAYMENT_API_BASE_URL?: string;
  PAYMENT_API_TOKEN?: string;
  PAYMENT_PROVIDER?: string;
  PAYMENT_CURRENCY?: string;
  PAYMENT_CURRENCY_CODE?: string;
  CLUB_CHAT_ID?: string;
  CLUB_TITLE?: string;
  CLUB_DESCRIPTION?: string;
  SUPPORT_URL?: string;
  ADMIN_IDS?: string;
  TIME_ZONE?: string;
  INVITE_REISSUE_MINUTES?: string;
  AUTO_KICK_ENABLED?: string;
}

export interface ClubConfig {
  readonly botToken: string;
  readonly telegramWebhookSecret: string;
  readonly paymockWebhookSecret: string | null;
  readonly paymentApiBaseUrl: string;
  readonly paymentApiToken: string;
  readonly paymentProvider: string;
  readonly paymentCurrency: string;
  readonly paymentCurrencyCode: number;
  readonly clubChatId: string;
  readonly clubTitle: string;
  readonly clubDescription: string;
  readonly supportUrl: string;
  readonly adminIds: ReadonlySet<string>;
  readonly timeZone: string;
  readonly inviteReissueMinutes: number;
  readonly autoKickEnabled: boolean;
  readonly db: D1Database;
}

const readInteger = (env: ClubEnv, key: keyof ClubEnv, fallback: number, min = 0): number => {
  const value = Number(env[key] ?? fallback);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${key} must be an integer greater than or equal to ${min}`);
  }
  return value;
};

export function loadConfig(env: ClubEnv): ClubConfig {
  const required = ['BOT_TOKEN', 'WEBHOOK_SECRET', 'PAYMENT_API_BASE_URL', 'PAYMENT_API_TOKEN', 'CLUB_CHAT_ID'] as const;
  const missing: string[] = required.filter((key) => !env[key]);
  if (!env.DB) missing.push('DB binding');
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')}`);
  return Object.freeze({
    botToken: env.BOT_TOKEN!,
    telegramWebhookSecret: env.WEBHOOK_SECRET!,
    paymockWebhookSecret: env.PAYMOCK_WEBHOOK_SECRET?.trim() || null,
    paymentApiBaseUrl: env.PAYMENT_API_BASE_URL!,
    paymentApiToken: env.PAYMENT_API_TOKEN!,
    paymentProvider: env.PAYMENT_PROVIDER || 'paymock',
    paymentCurrency: env.PAYMENT_CURRENCY || 'UAH',
    paymentCurrencyCode: readInteger(env, 'PAYMENT_CURRENCY_CODE', 980, 1),
    clubChatId: env.CLUB_CHAT_ID!,
    clubTitle: env.CLUB_TITLE || 'Закритий клуб',
    clubDescription: env.CLUB_DESCRIPTION || 'Підписка на доступ до клубу.',
    supportUrl: env.SUPPORT_URL || '',
    adminIds: new Set((env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean)),
    timeZone: env.TIME_ZONE || 'Europe/Kyiv',
    inviteReissueMinutes: readInteger(env, 'INVITE_REISSUE_MINUTES', 10, 1),
    autoKickEnabled: String(env.AUTO_KICK_ENABLED ?? 'false').toLowerCase() === 'true',
    db: env.DB!,
  });
}
