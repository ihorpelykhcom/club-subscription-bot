import { InlineKeyboard, Keyboard } from 'grammy';
import { MENU_LABELS } from '../../shared/menu-labels.ts';
import { formatPrice } from '../../shared/time.ts';
import type { Plan } from '../../shared/types.ts';
import { TRIAL_DURATION_DAYS } from '../promos/math.ts';

export function mainMenuKeyboard(): Keyboard {
  return new Keyboard()
    .text(MENU_LABELS.PLANS).text(MENU_LABELS.MY_SUBSCRIPTION).row()
    .text(MENU_LABELS.SUPPORT)
    .resized();
}

export function planKeyboard(
  plans: readonly Plan[],
  currency: string,
  { showTrial = false }: { showTrial?: boolean } = {},
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (showTrial) {
    keyboard.text(`🎁 Спробувати ${TRIAL_DURATION_DAYS} дні безкоштовно`, 'trial:start').row();
  }
  for (const plan of plans) {
    keyboard.text(`${plan.name} · ${formatPrice(plan.price, currency)}`, `plan:${plan.id}`).row();
  }
  return keyboard;
}

export function checkoutKeyboard(checkoutUrl: string): InlineKeyboard {
  return new InlineKeyboard()
    .url('💳 Перейти до оплати', checkoutUrl).row()
    .text('← До тарифів', 'plans');
}

export function subscriptionKeyboard(pendingCheckoutUrl?: string | null): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text('🔗 Отримати запрошення', 'access:refresh')
    .text('🔄 Продовжити', 'plans').row();
  if (pendingCheckoutUrl) {
    keyboard.url('💳 Продовжити оплату', pendingCheckoutUrl).row();
  }
  return keyboard.text('🚫 Скасувати підписку', 'sub:cancel');
}

export function cancelReasonKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('💸 Задорого', 'cancel_reason:price')
    .text('⏰ Немає часу', 'cancel_reason:time').row()
    .text('📚 Контент', 'cancel_reason:content')
    .text('Пропустити', 'cancel_reason:skip').row()
    .text('← Залишити підписку', 'plans');
}
