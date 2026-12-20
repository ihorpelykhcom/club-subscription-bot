import type { Bot, Context } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import { escapeHtml, truncateTelegramMessage } from '../../shared/html.ts';
import { releaseLock, tryAcquireLock } from '../../shared/locks.ts';
import { MENU_LABELS } from '../../shared/menu-labels.ts';
import { safeAnswerCallback, safeEditOrReply } from '../../shared/telegram.ts';
import { formatDateTime, formatPrice, nowSeconds } from '../../shared/time.ts';
import type { AccessService } from '../access/service.ts';
import type { PaymentRepository } from '../payments/repository.ts';
import type { PaymentService } from '../payments/service.ts';
import { calculateDiscountedPrice, isPromoCodeUsable } from '../promos/math.ts';
import type { PromoRepository } from '../promos/repository.ts';
import type { SubscriptionRepository } from '../subscriptions/repository.ts';
import { registerPlanExtraHandlers } from './extra-handlers.ts';
import { checkoutKeyboard, mainMenuKeyboard, planKeyboard, subscriptionKeyboard } from './keyboards.ts';
import type { PlanService } from './service.ts';

export interface PlanHandlerDeps {
  planService: PlanService;
  paymentService: PaymentService;
  paymentRepository: Pick<PaymentRepository, 'findPendingByUser'>;
  subscriptionRepository: SubscriptionRepository;
  promoRepository: PromoRepository;
  accessService: AccessService;
  config: ClubConfig;
  workerOrigin: string;
}

export function registerPlanHandlers(
  bot: Bot,
  { planService, paymentService, paymentRepository, subscriptionRepository, promoRepository, accessService, config, workerOrigin }: PlanHandlerDeps,
): void {
  async function showPlans(ctx: Context, { edit = false }: { edit?: boolean } = {}): Promise<void> {
    if (!ctx.from) return;
    const [plans, active, flags] = await Promise.all([
      planService.listPlans(),
      planService.findActiveSubscription(ctx.from.id),
      promoRepository.getUserFlags(ctx.from.id),
    ]);
    if (!plans.length) {
      await safeEditOrReply(ctx, 'Тарифи ще не налаштовані. Напишіть у підтримку.', {
        reply_markup: edit ? undefined : mainMenuKeyboard(),
      }, { edit });
      return;
    }
    const promo = flags?.pending_promo_code ? await promoRepository.findPromoByCode(flags.pending_promo_code) : null;
    const usablePromo = isPromoCodeUsable(promo, nowSeconds()) ? promo : null;
    const intro = active
      ? `✅ У вас активна підписка до <b>${escapeHtml(formatDateTime(active.ends_at, config.timeZone))}</b>.\nОберіть тариф, щоб продовжити:`
      : '🏷 <b>Оберіть тариф:</b>';
    const promoLine = usablePromo ? `\n🎟 Активний промокод: <code>${escapeHtml(usablePromo.code)}</code> (-${usablePromo.percent_off}%)` : '';
    const descriptions = plans.map((plan) => {
      const priceText = usablePromo
        ? `${formatPrice(calculateDiscountedPrice(plan.price, usablePromo.percent_off).finalPrice, config.paymentCurrency)} (замість ${formatPrice(plan.price, config.paymentCurrency)})`
        : formatPrice(plan.price, config.paymentCurrency);
      return `<b>${escapeHtml(plan.name)}</b> — ${escapeHtml(priceText)} · ${plan.duration_days} днів${plan.description ? `\n${escapeHtml(plan.description)}` : ''}`;
    }).join('\n\n');
    const showTrial = !active && flags?.trial_used === 0;
    const text = truncateTelegramMessage(`${intro}${promoLine}\n\n${descriptions}`);
    await safeEditOrReply(ctx, text, {
      parse_mode: 'HTML',
      reply_markup: planKeyboard(plans, config.paymentCurrency, { showTrial }),
    }, { edit });
  }

  bot.command('start', async (ctx) => {
    if (!ctx.from) return;
    await subscriptionRepository.saveTelegramUser(ctx.from);
    const refMatch = ctx.match.trim().match(/^ref_(\d+)$/);
    if (refMatch) await promoRepository.saveReferralIfEmpty(ctx.from.id, refMatch[1]);
    await ctx.reply(
      `Вітаємо у клубі <b>«${escapeHtml(config.clubTitle)}»</b>!\n${escapeHtml(config.clubDescription)}`,
      { parse_mode: 'HTML', reply_markup: mainMenuKeyboard() },
    );
  });

  bot.hears(MENU_LABELS.PLANS, (ctx) => showPlans(ctx, { edit: false }));

  bot.callbackQuery('plans', async (ctx) => {
    await safeAnswerCallback(ctx);
    await showPlans(ctx, { edit: true });
  });

  bot.callbackQuery(/^plan:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    if (!(await tryAcquireLock(config.db, 'club_checkout_locks', ctx.from.id, 10))) {
      await safeEditOrReply(ctx, '⏳ Створюємо оплату, зачекайте кілька секунд...');
      return;
    }
    try {
      await subscriptionRepository.saveTelegramUser(ctx.from);
      const plan = await planService.findPlan(Number(ctx.match[1]));
      if (!plan) {
        await safeEditOrReply(ctx, 'Цей тариф більше недоступний. Оновіть список тарифів.');
        return;
      }
      const active = await planService.findActiveSubscription(ctx.from.id);
      const checkout = await paymentService.startCheckout({
        telegramId: ctx.from.id, plan, currentSubscription: active, origin: workerOrigin,
      });
      if (checkout.freeActivated) {
        await safeEditOrReply(ctx, `✅ Тариф <b>${escapeHtml(plan.name)}</b> активовано безкоштовно за промокодом <code>${escapeHtml(checkout.promoCode ?? '')}</code>!`, { parse_mode: 'HTML' }, { edit: true });
        return;
      }
      const text = [
        '💳 <b>Оплата тарифу</b>', '',
        `🏷 Тариф: <b>${escapeHtml(plan.name)}</b>`,
        `💰 Ціна: <b>${escapeHtml(formatPrice(checkout.finalPrice, config.paymentCurrency))}</b>${checkout.promoCode ? ` (промокод <code>${escapeHtml(checkout.promoCode)}</code>)` : ''}`,
        `📆 Тривалість: <b>${plan.duration_days} днів</b>`,
      ].join('\n');
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: checkoutKeyboard(checkout.checkoutUrl) }, { edit: true });
    } catch (error) {
      console.error(JSON.stringify({ event: 'checkout_creation_failed', paymentProvider: config.paymentProvider, error: String(error) }));
      await safeEditOrReply(ctx, 'Зараз не вдалося створити оплату. Спробуйте пізніше або зверніться у підтримку.');
    } finally {
      await releaseLock(config.db, 'club_checkout_locks', ctx.from.id);
    }
  });

  bot.hears(MENU_LABELS.MY_SUBSCRIPTION, async (ctx) => {
    if (!ctx.from) return;
    const now = nowSeconds();
    const [subscription, pending] = await Promise.all([
      subscriptionRepository.findCurrent(ctx.from.id),
      paymentRepository.findPendingByUser(ctx.from.id, now - 900),
    ]);
    const isActive = subscription && ['active', 'expiring'].includes(subscription.status) && subscription.ends_at > now;
    if (!isActive) {
      const text = pending
        ? 'Активної підписки немає, але є незавершена оплата. Завершіть її або оберіть новий тариф:'
        : 'Активної підписки немає. Оберіть тариф, щоб отримати доступ.';
      await ctx.reply(text, {
        reply_markup: pending ? checkoutKeyboard(pending.checkout_url) : mainMenuKeyboard(),
      });
      return;
    }
    await ctx.reply(
      `✅ <b>Ваша підписка активна</b>\n\n🏷 Тариф: <b>${escapeHtml(subscription.plan_name)}</b>\n📅 Доступ до: <b>${escapeHtml(formatDateTime(subscription.ends_at, config.timeZone))}</b>`,
      { parse_mode: 'HTML', reply_markup: subscriptionKeyboard(pending?.checkout_url) },
    );
  });

  bot.callbackQuery('access:refresh', async (ctx) => {
    await safeAnswerCallback(ctx);
    if (!(await tryAcquireLock(config.db, 'club_invite_locks', ctx.from.id, 10))) {
      await ctx.reply('⏳ Запрошення вже формується, зачекайте кілька секунд.');
      return;
    }
    try {
      const result = await accessService.reissueInvite(ctx.from.id);
      if (!result.ok && result.reason === 'inactive') {
        await ctx.reply('Активної підписки немає. Оберіть тариф, щоб отримати доступ.');
      } else if (!result.ok && result.reason === 'rate_limited') {
        await ctx.reply(`Нове запрошення можна запросити раз на ${config.inviteReissueMinutes} хвилин.`);
      } else if (result.ok && result.alreadyMember) {
        await ctx.reply('Ви вже є учасником клубу — нове запрошення не потрібне ✅');
      } else if (!result.ok) {
        await ctx.reply('Не вдалося створити запрошення. Напишіть у підтримку.');
      }
    } finally {
      await releaseLock(config.db, 'club_invite_locks', ctx.from.id);
    }
  });

  bot.hears(MENU_LABELS.SUPPORT, async (ctx) => {
    if (config.supportUrl) {
      await ctx.reply('Напишіть у підтримку:', {
        reply_markup: { inline_keyboard: [[{ text: '💬 Відкрити підтримку', url: config.supportUrl }]] },
      });
      return;
    }
    await ctx.reply('Контакт підтримки ще не налаштований.', { reply_markup: mainMenuKeyboard() });
  });

  registerPlanExtraHandlers(bot, { promoRepository, subscriptionRepository, accessService, planService, config });
}
