import { webhookCallback } from 'grammy';
import { loadConfig, type ClubConfig, type ClubEnv } from '../config/env.ts';
import { constantTimeEqual } from '../shared/crypto.ts';
import { formatOrderLabel } from '../shared/html.ts';
import { notifyAdmins } from '../shared/notifications.ts';
import type { WaitUntilFn } from '../shared/types.ts';
import { createBot, type BotInfo } from './create-bot.ts';

let cachedBotInfo: BotInfo | null = null;
let cachedBotToken: string | null = null;

function configurationForRequest(env: ClubEnv): ClubConfig | null {
  try {
    return loadConfig(env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: 'worker_configuration_error', error: message }));
    return null;
  }
}

function getWaitUntil(executionCtx?: ExecutionContext): WaitUntilFn | undefined {
  return typeof executionCtx?.waitUntil === 'function'
    ? (promise) => executionCtx.waitUntil(promise)
    : undefined;
}

export async function handleTelegramWebhook(
  request: Request,
  env: ClubEnv,
  executionCtx?: ExecutionContext,
): Promise<Response> {
  const config = configurationForRequest(env);
  if (!config) return new Response('Worker is not configured', { status: 503 });

  const supplied = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!(await constantTimeEqual(config.telegramWebhookSecret, supplied))) {
    return new Response('Unauthorized', { status: 401 });
  }

  const botInfo = cachedBotToken === config.botToken ? cachedBotInfo : null;
  const waitUntil = getWaitUntil(executionCtx);
  const { bot } = createBot(config, new URL(request.url).origin, { botInfo, waitUntil });

  if (!botInfo) {
    await bot.init();
    cachedBotInfo = bot.botInfo;
    cachedBotToken = config.botToken;
  }

  return webhookCallback(bot, 'cloudflare-mod')(request);
}

interface RawPaymentWebhookBody {
  invoiceId?: unknown;
  status?: unknown;
  amount?: unknown;
  ccy?: unknown;
  reference?: unknown;
}

export async function handlePaymentWebhook(
  request: Request,
  env: ClubEnv,
  executionCtx?: ExecutionContext,
): Promise<Response> {
  const config = configurationForRequest(env);
  if (!config) return new Response('Worker is not configured', { status: 503 });

  if (config.paymockWebhookSecret) {
    const url = new URL(request.url);
    const suppliedSecret = request.headers.get('X-Webhook-Secret') ?? url.searchParams.get('secret') ?? '';
    if (!(await constantTimeEqual(config.paymockWebhookSecret, suppliedSecret))) {
      return new Response('Unauthorized', { status: 401 });
    }
  }

  const rawBody = await request.text();
  let event: RawPaymentWebhookBody;
  try {
    event = JSON.parse(rawBody) as RawPaymentWebhookBody;
  } catch {
    console.error(JSON.stringify({ event: 'payment_webhook_invalid_json' }));
    return new Response('Invalid payload', { status: 400 });
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    console.error(JSON.stringify({ event: 'payment_webhook_invalid_fields' }));
    return new Response('Invalid payload', { status: 400 });
  }

  const invoiceId = typeof event.invoiceId === 'string' ? event.invoiceId : '';
  const providerStatus = typeof event.status === 'string' ? event.status.toLowerCase() : '';
  const amountMinor = Number(event.amount);
  const currencyCode = Number(event.ccy);
  const referenceMatch = String(event.reference ?? '').match(/^club-payment-(\d+)$/);
  const orderId = referenceMatch ? Number(referenceMatch[1]) : null;
  const validStatuses = ['created', 'processing', 'hold', 'success', 'failure', 'reversed', 'expired'];

  if (
    !/^[a-zA-Z0-9_-]{1,100}$/.test(invoiceId)
    || !Number.isSafeInteger(amountMinor) || amountMinor <= 0
    || !Number.isSafeInteger(currencyCode) || currencyCode <= 0
    || !validStatuses.includes(providerStatus)
  ) {
    console.error(JSON.stringify({ event: 'payment_webhook_invalid_fields' }));
    return new Response('Invalid payload', { status: 400 });
  }

  const waitUntil = getWaitUntil(executionCtx);
  const { bot, paymentService } = createBot(config, new URL(request.url).origin, { waitUntil });

  try {
    const result = await paymentService.processWebhookEvent({
      orderId,
      invoiceId,
      providerStatus,
      amountMinor,
      currencyCode,
    });
    const resolvedOrderId = result.orderId ?? orderId;
    const orderLabel = formatOrderLabel(resolvedOrderId);

    if ([
      'unknown_order', 'provider_mismatch', 'amount_mismatch',
      'paid_without_active_subscription', 'late_success_manual_review',
      'invalid_event', 'stale_event',
    ].includes(result.action)) {
      console.error(JSON.stringify({ event: 'payment_webhook_anomaly', orderId: resolvedOrderId, action: result.action }));
      if ([
        'provider_mismatch', 'amount_mismatch',
        'paid_without_active_subscription', 'late_success_manual_review',
      ].includes(result.action)) {
        await notifyAdmins(bot.api, config.adminIds, `⚠️ Потрібна перевірка платежу ${orderLabel}: ${result.action}.`, { waitUntil });
      }
    }

    if (['failed', 'expired'].includes(result.action) && result.telegramId) {
      const notifyUser = bot.api
        .sendMessage(result.telegramId, 'Оплата не пройшла 😔 Спробуйте ще раз або напишіть у підтримку.')
        .catch(() => {});
      if (waitUntil) waitUntil(notifyUser);
      else await notifyUser;
    }

    if (result.action === 'refunded_partial' && result.telegramId) {
      await notifyAdmins(
        bot.api,
        config.adminIds,
        `↩️ Часткове повернення платежу ${orderLabel}; у користувача ${result.telegramId} залишився інший оплачений період.`,
        { waitUntil },
      );
      const notifyUser = bot.api
        .sendMessage(result.telegramId, 'Оплату повернуто. Ваш попередній оплачений період залишається активним.')
        .catch(() => {});
      if (waitUntil) waitUntil(notifyUser);
      else await notifyUser;
    }

    if (result.action === 'refunded' && result.telegramId) {
      const kickNote = result.kickSkipped
        ? 'запрошення відкликано (автовидалення вимкнено — перевірте канал вручну).'
        : 'доступ відкликано.';
      await notifyAdmins(
        bot.api,
        config.adminIds,
        `↩️ Повернення платежу ${orderLabel}; користувач ${result.telegramId}: ${kickNote}`,
        { waitUntil },
      );
      const notifyUser = bot.api
        .sendMessage(result.telegramId, 'Оплату повернуто, доступ до клубу відкликано.')
        .catch(() => {});
      if (waitUntil) waitUntil(notifyUser);
      else await notifyUser;
    }

    if (result.referrerId) {
      const notifyReferrer = bot.api
        .sendMessage(result.referrerId, '🎉 За вашим реферальним посиланням оплатили підписку! Вам нараховано +7 бонусних днів.')
        .catch(() => {});
      if (waitUntil) waitUntil(notifyReferrer);
      else await notifyReferrer;
    }

    return Response.json({ received: true });
  } catch (error) {
    console.error(JSON.stringify({ event: 'payment_webhook_processing_failed', orderId, error: String(error) }));
    return new Response('Temporary processing error', { status: 500 });
  }
}

export async function handleScheduled(_event: ScheduledEvent, env: ClubEnv, executionCtx?: ExecutionContext): Promise<void> {
  const config = configurationForRequest(env);
  if (!config) return;
  const { subscriptionService } = createBot(config, 'https://worker.invalid', { waitUntil: getWaitUntil(executionCtx) });
  await subscriptionService.runScheduledJobs();
}
