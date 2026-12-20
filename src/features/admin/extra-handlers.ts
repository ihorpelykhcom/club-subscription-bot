import { InputFile, type Bot, type Context } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import { escapeHtml } from '../../shared/html.ts';
import { safeAnswerCallback } from '../../shared/telegram.ts';
import { nowSeconds } from '../../shared/time.ts';
import type { AdminService } from './service.ts';
import { adminKeyboard, type AdminViews } from './views.ts';

export function registerAdminExtraHandlers(
  bot: Bot,
  adminService: AdminService,
  views: AdminViews,
  isAdmin: (ctx: Context) => boolean,
  config: ClubConfig,
): void {
  bot.callbackQuery('club_admin:promos', async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await views.showPromos(ctx, true);
  });

  bot.callbackQuery(/^club_admin:toggle_promo:(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await adminService.togglePromoActive(Number(ctx.match[1]));
    await safeAnswerCallback(ctx, { text: 'Статус промокоду оновлено.' });
    await views.showPromos(ctx, true);
  });

  bot.callbackQuery('club_admin:analytics', async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await views.showAnalytics(ctx, true);
  });

  bot.callbackQuery('club_admin:export_csv', async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx, { text: 'Формую CSV...' });
    const csv = await adminService.exportAnalyticsCsv();
    await ctx.replyWithDocument(
      new InputFile(new TextEncoder().encode(csv), 'club-analytics.csv'),
      { caption: '📥 Експорт аналітики клубу' },
    );
  });

  bot.command('addplan', async (ctx) => {
    if (!isAdmin(ctx)) return void (await ctx.reply('Команда доступна лише адміністратору.'));
    const parts = ctx.match.split('|').map((s) => s.trim());
    const [name, priceRaw, daysRaw, description = ''] = parts;
    const price = Number(priceRaw);
    const durationDays = Number(daysRaw);
    if (!name || !Number.isInteger(price) || price < 0 || !Number.isInteger(durationDays) || durationDays < 1) {
      await ctx.reply('Формат: /addplan Назва | ціна | дні | [опис]');
      return;
    }
    const plan = await adminService.createPlan({ name, price, durationDays, description });
    await ctx.reply(plan ? `✅ Тариф #${plan.id} «${escapeHtml(plan.name)}» створено (${price} ${config.paymentCurrency}, ${durationDays} дн.).` : 'Не вдалося створити тариф.', {
      parse_mode: 'HTML',
      reply_markup: adminKeyboard(),
    });
  });

  bot.command('editplan', async (ctx) => {
    if (!isAdmin(ctx)) return void (await ctx.reply('Команда доступна лише адміністратору.'));
    const parts = ctx.match.split('|').map((s) => s.trim());
    const [idRaw, name, priceRaw, daysRaw, description = ''] = parts;
    const planId = Number(idRaw);
    const price = Number(priceRaw);
    const durationDays = Number(daysRaw);
    if (!Number.isInteger(planId) || planId < 1 || !name || !Number.isInteger(price) || price < 0 || !Number.isInteger(durationDays) || durationDays < 1) {
      await ctx.reply('Формат: /editplan ID | Назва | ціна | дні | [опис]');
      return;
    }
    const updated = await adminService.updatePlan(planId, { name, price, durationDays, description });
    await ctx.reply(updated ? `✅ Тариф #${planId} оновлено.` : 'Тариф не знайдено.', { reply_markup: adminKeyboard() });
  });

  bot.command('addpromo', async (ctx) => {
    if (!isAdmin(ctx)) return void (await ctx.reply('Команда доступна лише адміністратору.'));
    const [code, percentRaw, maxUsesRaw, daysValidRaw] = ctx.match.trim().split(/\s+/);
    const percentOff = Number(percentRaw);
    const maxUses = maxUsesRaw ? Number(maxUsesRaw) : null;
    const daysValid = daysValidRaw ? Number(daysValidRaw) : null;
    if (
      !code || !Number.isInteger(percentOff) || percentOff < 1 || percentOff > 100
      || (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1))
      || (daysValid !== null && (!Number.isInteger(daysValid) || daysValid < 1))
    ) {
      await ctx.reply('Формат: /addpromo <КОД> <відсоток 1-100> [макс_використань] [днів_дії]');
      return;
    }
    const expiresAt = daysValid ? nowSeconds() + daysValid * 86400 : null;
    try {
      const promo = await adminService.createPromo({ code, percentOff, maxUses, expiresAt });
      await ctx.reply(promo ? `✅ Промокод <code>${escapeHtml(promo.code)}</code> (-${promo.percent_off}%) створено.` : 'Не вдалося створити промокод.', {
        parse_mode: 'HTML',
        reply_markup: adminKeyboard(),
      });
    } catch {
      await ctx.reply('Такий промокод уже існує.');
    }
  });

  bot.command('gift', async (ctx) => {
    if (!isAdmin(ctx) || !ctx.from) return void (await ctx.reply('Команда доступна лише адміністратору.'));
    const [daysRaw, countRaw] = ctx.match.trim().split(/\s+/);
    const days = Number(daysRaw);
    const count = countRaw ? Number(countRaw) : 1;
    if (!Number.isInteger(days) || days < 1 || !Number.isInteger(count) || count < 1 || count > 20) {
      await ctx.reply('Формат: /gift <днів> [кількість 1-20]');
      return;
    }
    const codes = await adminService.createGiftCodes(ctx.from.id, days, count);
    const list = codes.map((c) => `<code>${escapeHtml(c.code)}</code>`).join('\n');
    await ctx.reply(`🎁 Подарункові коди на ${days} дн.:\n\n${list}`, {
      parse_mode: 'HTML',
      reply_markup: adminKeyboard(),
    });
  });
}
