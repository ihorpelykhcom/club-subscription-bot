import { InlineKeyboard, type Context } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import { escapeHtml, truncateTelegramMessage } from '../../shared/html.ts';
import { safeEditOrReply } from '../../shared/telegram.ts';
import { formatDate, formatDateTime, formatPrice } from '../../shared/time.ts';
import type { PaymentStatus, SubscriptionStatus } from '../../shared/types.ts';
import type { AdminService } from './service.ts';

export const PAGE_SIZE = 10;

export const PAYMENT_STATUS_LABELS: Readonly<Record<PaymentStatus, string>> = Object.freeze({
  created: '⏳ створено',
  paid: '✅ сплачено',
  failed: '❌ помилка',
  refunded: '↩️ повернення',
  manual_review: '⚠️ перевірка',
});

export const SUBSCRIPTION_STATUS_LABELS: Readonly<Record<SubscriptionStatus, string>> = Object.freeze({
  active: 'активна',
  expiring: 'завершується',
  expired: 'завершилася',
  cancelled: 'скасована',
  pending: 'очікує оплати',
  grace: 'пільговий період',
});

export const ADMIN_HELP_TEXT = [
  '❔ <b>Команди адміністратора</b>',
  '/admin — відкрити панель',
  '/user &lt;ID або @username&gt; — знайти учасника',
  '/grant &lt;ID&gt; &lt;planId&gt; — надати доступ',
  '/kick &lt;ID&gt; — відкликати доступ',
  '/addplan &lt;назва&gt; | &lt;ціна&gt; | &lt;дні&gt; | [опис]',
  '/editplan &lt;id&gt; | &lt;назва&gt; | &lt;ціна&gt; | &lt;дні&gt; | [опис]',
  '/addpromo &lt;КОД&gt; &lt;%&gt; [макс_використань] [днів]',
  '/gift &lt;днів&gt; [кількість] — створити подарункові коди',
].join('\n');

export const adminKeyboard = (): InlineKeyboard => new InlineKeyboard()
  .text('📊 Огляд', 'club_admin:overview')
  .text('👥 Учасники', 'club_admin:subscribers:0').row()
  .text('🏷 Тарифи', 'club_admin:plans')
  .text('🎟 Промокоди', 'club_admin:promos').row()
  .text('💳 Оплати', 'club_admin:payments:0')
  .text('📈 Аналітика', 'club_admin:analytics').row()
  .text('📥 CSV звіт', 'club_admin:export_csv')
  .text('❔ Команди', 'club_admin:help');

export interface AdminViews {
  showOverview(ctx: Context, edit?: boolean): Promise<void>;
  showAnalytics(ctx: Context, edit?: boolean): Promise<void>;
  showSubscribers(ctx: Context, page?: number, edit?: boolean): Promise<void>;
  showPlans(ctx: Context, edit?: boolean): Promise<void>;
  showPromos(ctx: Context, edit?: boolean): Promise<void>;
  showPayments(ctx: Context, page?: number, edit?: boolean): Promise<void>;
}

export function createAdminViews(adminService: AdminService, config: ClubConfig): AdminViews {
  return {
    async showOverview(ctx, edit = false): Promise<void> {
      const [stats, plans] = await Promise.all([adminService.getStats(), adminService.listActivePlans()]);
      const revenueLines = stats.revenue.map((row) => `${formatPrice(row.amount, row.currency)} (${row.count} оплат)`);
      const text = truncateTelegramMessage([
        '🛠 <b>Панель адміністратора · клуб</b>',
        `Активні: <b>${stats.activeCount}</b> (завершуються: ${stats.expiringCount})`,
        `Завершені: <b>${stats.expiredCount}</b> · нових за тиждень: <b>${stats.newUsersThisWeek}</b>`,
        `MRR (оцінка): <b>${escapeHtml(formatPrice(stats.mrrEstimate, config.paymentCurrency))}</b> · конверсія: <b>${stats.conversionPercent}%</b>`,
        `Оплати за 30 днів: <b>${escapeHtml(revenueLines.join(', ') || 'поки немає')}</b>`,
        '',
        '<b>Активні тарифи:</b>',
        ...(plans.length
          ? plans.map((plan) => `#${plan.id} · ${escapeHtml(plan.name)} · ${escapeHtml(formatPrice(plan.price, config.paymentCurrency))} · ${plan.duration_days} днів`)
          : ['Тарифи ще не додані.']),
      ].join('\n'));
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: adminKeyboard() }, { edit });
    },

    async showAnalytics(ctx, edit = false): Promise<void> {
      const stats = await adminService.getStats();
      const rev30 = stats.revenue.map((r) => `${formatPrice(r.amount, r.currency)} (${r.count})`).join(', ') || '—';
      const revAll = stats.revenueAllTime.map((r) => `${formatPrice(r.amount, r.currency)} (${r.count})`).join(', ') || '—';
      const text = truncateTelegramMessage([
        '📈 <b>Фінансова аналітика</b>',
        `Всього користувачів: <b>${stats.totalUsers}</b>`,
        `Платників: <b>${stats.payingUsers}</b> (конверсія: <b>${stats.conversionPercent}%</b>)`,
        `Активні: <b>${stats.activeCount}</b> · Завершуються: <b>${stats.expiringCount}</b> · Завершені: <b>${stats.expiredCount}</b>`,
        `MRR (оцінка): <b>${escapeHtml(formatPrice(stats.mrrEstimate, config.paymentCurrency))}</b>`,
        `Виторг (30 днів): <b>${escapeHtml(rev30)}</b>`,
        `Виторг (увесь час): <b>${escapeHtml(revAll)}</b>`,
      ].join('\n'));
      const keyboard = new InlineKeyboard()
        .text('📥 Завантажити CSV', 'club_admin:export_csv')
        .text('← Меню', 'club_admin:overview');
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: keyboard }, { edit });
    },

    async showSubscribers(ctx, page = 0, edit = false): Promise<void> {
      const { total, items } = await adminService.listSubscribersPage(page, PAGE_SIZE);
      const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const safePage = Math.min(Math.max(0, page), totalPages - 1);
      const lines = items.map((user) => {
        const handle = user.username ? ` (@${escapeHtml(user.username)})` : '';
        return `<code>${escapeHtml(user.telegram_id)}</code>${handle} · ${escapeHtml(user.plan_name)} · до ${escapeHtml(formatDateTime(user.ends_at, config.timeZone))}`;
      });
      const text = truncateTelegramMessage(`👥 <b>Активні учасники</b> (${total}) · стор. ${safePage + 1}/${totalPages}\n\n${lines.length ? lines.join('\n') : 'Активні підписки відсутні.'}`);
      const keyboard = new InlineKeyboard();
      if (totalPages > 1) {
        if (safePage > 0) keyboard.text('◀️ Назад', `club_admin:subscribers:${safePage - 1}`);
        if (safePage < totalPages - 1) keyboard.text('Далі ▶️', `club_admin:subscribers:${safePage + 1}`);
        keyboard.row();
      }
      keyboard.text('🔄 Оновити', `club_admin:subscribers:${safePage}`).text('← Меню', 'club_admin:overview');
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: keyboard }, { edit });
    },

    async showPlans(ctx, edit = false): Promise<void> {
      const plans = await adminService.listAllPlans();
      const lines = plans.map(
        (plan) => `${plan.active ? '🟢' : '⚪️'} #${plan.id} · <b>${escapeHtml(plan.name)}</b> · ${escapeHtml(formatPrice(plan.price, config.paymentCurrency))} · ${plan.duration_days} днів`,
      );
      const text = truncateTelegramMessage(`🏷 <b>Тарифи</b> (натисніть, щоб увімкнути/вимкнути)\n\n${lines.length ? lines.join('\n') : 'Тарифів ще немає.'}`);
      const keyboard = new InlineKeyboard();
      for (const plan of plans.slice(0, 20)) {
        keyboard.text(`${plan.active ? '🟢' : '⚪️'} #${plan.id} ${plan.name}`, `club_admin:toggle_plan:${plan.id}`).row();
      }
      keyboard.text('← Меню', 'club_admin:overview');
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: keyboard }, { edit });
    },

    async showPromos(ctx, edit = false): Promise<void> {
      const promos = await adminService.listPromos();
      const lines = promos.map((p) => {
        const uses = p.max_uses !== null ? `${p.used_count}/${p.max_uses}` : `${p.used_count}/∞`;
        const exp = p.expires_at ? ` · до ${escapeHtml(formatDate(p.expires_at, config.timeZone))}` : '';
        return `${p.active ? '🟢' : '⚪️'} <code>${escapeHtml(p.code)}</code> · -${p.percent_off}% · ${uses}${exp}`;
      });
      const text = truncateTelegramMessage(`🎟 <b>Промокоди</b> (натисніть, щоб увімкнути/вимкнути)\n\n${lines.length ? lines.join('\n') : 'Промокодів ще немає.'}`);
      const keyboard = new InlineKeyboard();
      for (const promo of promos.slice(0, 20)) {
        keyboard.text(`${promo.active ? '🟢' : '⚪️'} ${promo.code} (-${promo.percent_off}%)`, `club_admin:toggle_promo:${promo.id}`).row();
      }
      keyboard.text('← Меню', 'club_admin:overview');
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: keyboard }, { edit });
    },

    async showPayments(ctx, page = 0, edit = false): Promise<void> {
      const { total, items } = await adminService.listPaymentsPage(page, PAGE_SIZE);
      const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const safePage = Math.min(Math.max(0, page), totalPages - 1);
      const lines = items.map((payment) => (
        `#${payment.id} · <code>${escapeHtml(payment.telegram_id)}</code> · ${escapeHtml(payment.plan_name)} · ${escapeHtml(formatPrice(payment.amount, payment.currency))} · ${PAYMENT_STATUS_LABELS[payment.status] || escapeHtml(payment.status)}`
      ));
      const text = truncateTelegramMessage(`💳 <b>Останні оплати</b> (${total}) · стор. ${safePage + 1}/${totalPages}\n\n${lines.length ? lines.join('\n') : 'Оплат поки немає.'}`);
      const keyboard = new InlineKeyboard();
      if (totalPages > 1) {
        if (safePage > 0) keyboard.text('◀️ Назад', `club_admin:payments:${safePage - 1}`);
        if (safePage < totalPages - 1) keyboard.text('Далі ▶️', `club_admin:payments:${safePage + 1}`);
        keyboard.row();
      }
      keyboard.text('🔄 Оновити', `club_admin:payments:${safePage}`).text('← Меню', 'club_admin:overview');
      await safeEditOrReply(ctx, text, { parse_mode: 'HTML', reply_markup: keyboard }, { edit });
    },
  };
}
