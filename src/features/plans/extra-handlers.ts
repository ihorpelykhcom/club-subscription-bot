import type { Bot } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import { escapeHtml } from '../../shared/html.ts';
import { safeAnswerCallback, safeEditOrReply } from '../../shared/telegram.ts';
import { formatDateTime, nowSeconds } from '../../shared/time.ts';
import type { AccessService } from '../access/service.ts';
import { isPromoCodeUsable, TRIAL_DURATION_DAYS } from '../promos/math.ts';
import type { PromoRepository } from '../promos/repository.ts';
import type { SubscriptionRepository } from '../subscriptions/repository.ts';
import { cancelReasonKeyboard, mainMenuKeyboard, planKeyboard } from './keyboards.ts';
import type { PlanService } from './service.ts';

const CANCEL_REASON_LABELS: Record<string, string> = {
  price: 'Задорого',
  time: 'Немає часу',
  content: 'Контент не підійшов',
  skip: 'Не вказано',
};

export interface PlanExtraHandlerDeps {
  promoRepository: PromoRepository;
  subscriptionRepository: SubscriptionRepository;
  accessService: AccessService;
  planService: PlanService;
  config: ClubConfig;
}

export function registerPlanExtraHandlers(
  bot: Bot,
  { promoRepository, subscriptionRepository, accessService, planService, config }: PlanExtraHandlerDeps,
): void {
  bot.command('promo', async (ctx) => {
    if (!ctx.from) return;
    await subscriptionRepository.saveTelegramUser(ctx.from);
    const arg = ctx.match.trim();
    if (!arg) {
      const flags = await promoRepository.getUserFlags(ctx.from.id);
      await ctx.reply(
        flags?.pending_promo_code
          ? `Поточний промокод: <code>${escapeHtml(flags.pending_promo_code)}</code>.\nЩоб прибрати: /promo clear`
          : 'Формат: /promo <КОД>',
        { parse_mode: 'HTML' },
      );
      return;
    }
    if (arg.toLowerCase() === 'clear') {
      await promoRepository.setPendingPromo(ctx.from.id, null);
      await ctx.reply('Промокод прибрано.');
      return;
    }
    const promo = await promoRepository.findPromoByCode(arg);
    if (!isPromoCodeUsable(promo, nowSeconds()) || !promo) {
      await ctx.reply('Промокод недійсний, неактивний або вичерпаний.');
      return;
    }
    await promoRepository.setPendingPromo(ctx.from.id, promo.code);
    await ctx.reply(`✅ Промокод <code>${escapeHtml(promo.code)}</code> (-${promo.percent_off}%) активовано! Знижка застосується при наступній оплаті тарифу.`, {
      parse_mode: 'HTML',
    });
  });

  bot.command('redeem', async (ctx) => {
    if (!ctx.from) return;
    await subscriptionRepository.saveTelegramUser(ctx.from);
    const code = ctx.match.trim();
    if (!code) {
      await ctx.reply('Формат: /redeem <ПОДАРУНКОВИЙ_КОД>');
      return;
    }
    const result = await promoRepository.redeemGiftCode(ctx.from.id, code, config.paymentCurrency);
    if (!result.ok) {
      await ctx.reply('Код недійсний або вже використаний.');
      return;
    }
    await accessService.deliverAccess(result.subscription, ctx.from.id);
    await ctx.reply(`🎁 Подарунковий код активовано! +${result.days} дн. доступу до ${escapeHtml(formatDateTime(result.subscription.ends_at, config.timeZone))}.`, {
      parse_mode: 'HTML',
      reply_markup: mainMenuKeyboard(),
    });
  });

  bot.callbackQuery('trial:start', async (ctx) => {
    await safeAnswerCallback(ctx);
    await subscriptionRepository.saveTelegramUser(ctx.from);
    const active = await planService.findActiveSubscription(ctx.from.id);
    if (active) {
      await safeEditOrReply(ctx, 'У вас уже є активна підписка.');
      return;
    }
    const sub = await promoRepository.claimTrial(ctx.from.id, TRIAL_DURATION_DAYS, config.paymentCurrency);
    if (!sub) {
      await safeEditOrReply(ctx, 'Безкоштовний тріал уже був використаний раніше.');
      return;
    }
    await accessService.deliverAccess(sub, ctx.from.id);
    await safeEditOrReply(
      ctx,
      `🎁 Активовано безкоштовний тріал на <b>${TRIAL_DURATION_DAYS} дні</b> до ${escapeHtml(formatDateTime(sub.ends_at, config.timeZone))}. Запрошення надіслано!`,
      { parse_mode: 'HTML' },
      { edit: true },
    );
  });

  bot.callbackQuery('sub:cancel', async (ctx) => {
    await safeAnswerCallback(ctx);
    await safeEditOrReply(
      ctx,
      'Шкода, що ви йдете 😔 Підкажете причину скасування? Це допоможе нам стати кращими:',
      { reply_markup: cancelReasonKeyboard() },
      { edit: true },
    );
  });

  bot.callbackQuery(/^cancel_reason:(price|time|content|skip)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const reasonKey = ctx.match[1];
    const reason = CANCEL_REASON_LABELS[reasonKey] ?? 'Не вказано';
    const cancelled = await subscriptionRepository.cancelSubscription(ctx.from.id, reason);
    if (cancelled) await accessService.revokeAccess(ctx.from.id);
    const plans = await planService.listPlans();
    await safeEditOrReply(
      ctx,
      cancelled
        ? 'Підписку скасовано. Дякуємо за відгук! Повернутися можна будь-коли:'
        : 'Активної підписки не знайдено.',
      { reply_markup: plans.length ? planKeyboard(plans, config.paymentCurrency) : undefined },
      { edit: true },
    );
  });
}
