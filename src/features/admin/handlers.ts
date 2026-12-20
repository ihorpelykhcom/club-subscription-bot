import type { Bot, Context } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import { escapeHtml } from '../../shared/html.ts';
import { safeAnswerCallback, safeEditOrReply } from '../../shared/telegram.ts';
import { formatDateTime } from '../../shared/time.ts';
import type { AdminService } from './service.ts';
import { registerAdminExtraHandlers } from './extra-handlers.ts';
import { ADMIN_HELP_TEXT, adminKeyboard, createAdminViews, SUBSCRIPTION_STATUS_LABELS } from './views.ts';

export interface AdminHandlerDeps {
  adminService: AdminService;
  config: ClubConfig;
}

export function registerAdminHandlers(bot: Bot, { adminService, config }: AdminHandlerDeps): void {
  const isAdmin = (ctx: Context): boolean => config.adminIds.has(String(ctx.from?.id));
  const views = createAdminViews(adminService, config);

  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx)) {
      await ctx.reply('Команда доступна лише адміністратору.');
      return;
    }
    await views.showOverview(ctx, false);
  });

  bot.callbackQuery('club_admin:overview', async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await views.showOverview(ctx, true);
  });

  bot.callbackQuery(/^club_admin:subscribers:(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await views.showSubscribers(ctx, Number(ctx.match[1]), true);
  });

  bot.callbackQuery('club_admin:plans', async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await views.showPlans(ctx, true);
  });

  bot.callbackQuery(/^club_admin:toggle_plan:(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await adminService.togglePlanActive(Number(ctx.match[1]));
    await safeAnswerCallback(ctx, { text: 'Статус тарифу оновлено.' });
    await views.showPlans(ctx, true);
  });

  bot.callbackQuery(/^club_admin:payments:(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await views.showPayments(ctx, Number(ctx.match[1]), true);
  });

  bot.callbackQuery('club_admin:help', async (ctx) => {
    if (!isAdmin(ctx)) return safeAnswerCallback(ctx, { text: 'Немає доступу.' });
    await safeAnswerCallback(ctx);
    await safeEditOrReply(ctx, ADMIN_HELP_TEXT, { parse_mode: 'HTML', reply_markup: adminKeyboard() }, { edit: true });
  });

  bot.command('subscribers', async (ctx) => {
    if (!isAdmin(ctx)) {
      await ctx.reply('Команда доступна лише адміністратору.');
      return;
    }
    await views.showSubscribers(ctx, 0, false);
  });

  bot.command('user', async (ctx) => {
    if (!isAdmin(ctx)) {
      await ctx.reply('Команда доступна лише адміністратору.');
      return;
    }
    const query = ctx.match.trim();
    if (!query) {
      await ctx.reply('Формат: /user <ID користувача або @username>');
      return;
    }
    const user = await adminService.findUser(query);
    if (!user) {
      await ctx.reply('Користувача не знайдено.', { reply_markup: adminKeyboard() });
      return;
    }
    const end = user.ends_at ? formatDateTime(user.ends_at, config.timeZone) : '—';
    const subscriptionStatus = user.status ? (SUBSCRIPTION_STATUS_LABELS[user.status] || 'немає') : 'немає';
    await ctx.reply(
      [
        `👤 <b>ID:</b> <code>${escapeHtml(user.telegram_id)}</code>`,
        `Username: ${user.username ? `@${escapeHtml(user.username)}` : '—'}`,
        `Ім’я: ${escapeHtml(user.first_name || '—')}`,
        `Підписка: ${escapeHtml(user.plan_name || '—')} · ${subscriptionStatus}`,
        `Доступ до: ${escapeHtml(end)}`,
      ].join('\n'),
      { parse_mode: 'HTML', reply_markup: adminKeyboard() },
    );
  });

  bot.command('payments', async (ctx) => {
    if (!isAdmin(ctx)) {
      await ctx.reply('Команда доступна лише адміністратору.');
      return;
    }
    await views.showPayments(ctx, 0, false);
  });

  bot.command('grant', async (ctx) => {
    if (!isAdmin(ctx) || !ctx.from) {
      await ctx.reply('Команда доступна лише адміністратору.');
      return;
    }
    const [telegramId, planIdRaw] = ctx.match.trim().split(/\s+/);
    const planId = Number(planIdRaw);
    if (!/^\d+$/.test(telegramId || '') || !Number.isInteger(planId) || planId < 1) {
      await ctx.reply('Формат: /grant <ID користувача> <ID тарифу>', { reply_markup: adminKeyboard() });
      return;
    }
    const result = await adminService.grantAccess(ctx.from.id, telegramId, planId);
    if (!result.ok) {
      await ctx.reply('Тариф не знайдено або він неактивний.', { reply_markup: adminKeyboard() });
      return;
    }
    await ctx.reply(
      `✅ Доступ надано користувачу <code>${escapeHtml(telegramId)}</code> до ${escapeHtml(formatDateTime(result.subscription.ends_at, config.timeZone))}. ${result.delivery.ok ? 'Запрошення надіслано або доступ уже є.' : 'Потрібна перевірка адміністратора.'}`,
      { parse_mode: 'HTML', reply_markup: adminKeyboard() },
    );
  });

  bot.command('kick', async (ctx) => {
    if (!isAdmin(ctx) || !ctx.from) {
      await ctx.reply('Команда доступна лише адміністратору.');
      return;
    }
    const telegramId = ctx.match.trim();
    if (!/^\d+$/.test(telegramId)) {
      await ctx.reply('Формат: /kick <ID користувача>', { reply_markup: adminKeyboard() });
      return;
    }
    const result = await adminService.revokeAccess(ctx.from.id, telegramId);
    const message = result.ok
      ? result.skipped
        ? `⚠️ Підписку ${telegramId} скасовано і запрошення відкликано, але AUTO_KICK_ENABLED=false — видаліть користувача з каналу вручну.`
        : `Доступ користувача ${telegramId} відкликано ✅`
      : result.reason === 'not_found'
        ? 'Підписку користувача не знайдено.'
        : 'Підписку скасовано, але видалити користувача з каналу не вдалося. Адміністратора сповіщено.';
    await ctx.reply(message, { reply_markup: adminKeyboard() });
  });

  registerAdminExtraHandlers(bot, adminService, views, isAdmin, config);
}
