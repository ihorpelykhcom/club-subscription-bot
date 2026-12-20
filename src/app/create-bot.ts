import { Bot } from 'grammy';
import type { ClubConfig } from '../config/env.ts';
import { registerAccessHandlers } from '../features/access/handlers.ts';
import { createAccessRepository } from '../features/access/repository.ts';
import { createAccessService } from '../features/access/service.ts';
import { registerAdminHandlers } from '../features/admin/handlers.ts';
import { createAdminRepository } from '../features/admin/repository.ts';
import { createAdminService } from '../features/admin/service.ts';
import { createPaymentGateway } from '../features/payments/gateway.ts';
import { createPaymentRepository } from '../features/payments/repository.ts';
import { createPaymentService, type PaymentService } from '../features/payments/service.ts';
import { registerPlanHandlers } from '../features/plans/handlers.ts';
import { mainMenuKeyboard } from '../features/plans/keyboards.ts';
import { createPlanRepository } from '../features/plans/repository.ts';
import { createPlanService } from '../features/plans/service.ts';
import { createPromoRepository } from '../features/promos/repository.ts';
import { createSubscriptionRepository } from '../features/subscriptions/repository.ts';
import { createSubscriptionService, type SubscriptionService } from '../features/subscriptions/service.ts';
import { safeAnswerCallback } from '../shared/telegram.ts';
import type { WaitUntilFn } from '../shared/types.ts';

export type BotInfo = Bot['botInfo'];

export interface CreateBotOptions {
  botInfo?: BotInfo | null;
  waitUntil?: WaitUntilFn;
}

export interface CreatedBot {
  bot: Bot;
  subscriptionService: SubscriptionService;
  paymentService: PaymentService;
}

export function createBot(
  config: ClubConfig,
  workerOrigin: string,
  { botInfo, waitUntil }: CreateBotOptions = {},
): CreatedBot {
  const bot = new Bot(config.botToken, botInfo ? { botInfo } : undefined);
  const planRepository = createPlanRepository(config.db);
  const promoRepository = createPromoRepository(config.db);
  const subscriptionRepository = createSubscriptionRepository(config.db);
  const paymentRepository = createPaymentRepository(config.db);
  const accessRepository = createAccessRepository(config.db);
  const adminRepository = createAdminRepository(config.db);

  const accessService = createAccessService({
    repository: accessRepository,
    subscriptionRepository,
    api: bot.api,
    config,
    waitUntil,
  });
  const planService = createPlanService(planRepository, subscriptionRepository);
  const paymentGateway = createPaymentGateway(config);
  const paymentService = createPaymentService({
    repository: paymentRepository,
    subscriptionRepository,
    gateway: paymentGateway,
    accessService,
    promoRepository,
    config,
  });
  const subscriptionService = createSubscriptionService({
    repository: subscriptionRepository,
    accessService,
    api: bot.api,
    config,
    waitUntil,
  });
  const adminService = createAdminService({
    repository: adminRepository,
    planRepository,
    paymentRepository,
    promoRepository,
    accessService,
  });

  registerPlanHandlers(bot, {
    planService,
    paymentService,
    paymentRepository,
    subscriptionRepository,
    promoRepository,
    accessService,
    config,
    workerOrigin,
  });
  registerAdminHandlers(bot, { adminService, config });
  registerAccessHandlers(bot, subscriptionService);

  bot.on('message:text', async (ctx) => {
    await ctx.reply('Оберіть одну з кнопок меню або скористайтеся /start.', {
      reply_markup: mainMenuKeyboard(),
    });
  });

  bot.catch(async (error) => {
    console.error(JSON.stringify({
      event: 'telegram_update_failed',
      updateId: error.ctx?.update?.update_id,
      error: String(error.error),
    }));
    const ctx = error.ctx;
    if (!ctx) return;
    await safeAnswerCallback(ctx, { text: 'Сталася помилка. Спробуйте ще раз.' });
    try {
      await ctx.reply('Вибачте, сталася тимчасова помилка. Спробуйте ще раз або натисніть /start.', {
        reply_markup: mainMenuKeyboard(),
      });
    } catch {
    }
  });

  return { bot, subscriptionService, paymentService };
}
