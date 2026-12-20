import type { Api } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import { notifyAdmins } from '../../shared/notifications.ts';
import { formatDate, nowSeconds } from '../../shared/time.ts';
import type { NotificationType, WaitUntilFn } from '../../shared/types.ts';
import type { AccessService } from '../access/service.ts';
import type { SubscriptionRepository } from './repository.ts';

export interface ChatMemberJoinUpdate {
  chat: { id: number | string };
  new_chat_member: {
    status: string;
    is_member?: boolean;
    user: { id: number; is_bot: boolean };
  };
}

export interface SubscriptionService {
  handleMemberJoin(update: ChatMemberJoinUpdate): Promise<void>;
  runScheduledJobs(): Promise<void>;
}

export type SubscriptionApi = Pick<Api, 'banChatMember' | 'unbanChatMember' | 'sendMessage'>;

export interface SubscriptionServiceDeps {
  repository: Pick<
    SubscriptionRepository,
    | 'hasValidAccess'
    | 'listExpiringBetween'
    | 'createNotification'
    | 'markExpiring'
    | 'listExpired'
    | 'markExpired'
    | 'listPendingNotifications'
    | 'markNotificationSent'
    | 'markNotificationFailed'
  >;
  accessService: Pick<AccessService, 'removeExpired'>;
  api: SubscriptionApi;
  config: Pick<ClubConfig, 'clubChatId' | 'adminIds' | 'timeZone' | 'autoKickEnabled'>;
  waitUntil?: WaitUntilFn;
}

export function isPermanentTelegramError(error: unknown): boolean {
  const err = error as { error_code?: number; description?: string; message?: string };
  if (err?.error_code === 403) return true;
  const text = String(err?.description || err?.message || error).toLowerCase();
  return (
    text.includes('403')
    || text.includes('bot was blocked')
    || text.includes('user is deactivated')
    || text.includes('chat not found')
  );
}

export function createSubscriptionService({
  repository,
  accessService,
  api,
  config,
  waitUntil,
}: SubscriptionServiceDeps): SubscriptionService {
  const alertAdmins = (message: string) => notifyAdmins(api, config.adminIds, message, { waitUntil });

  return {
    async handleMemberJoin(update: ChatMemberJoinUpdate): Promise<void> {
      if (!config.autoKickEnabled) return;
      if (String(update.chat.id) !== String(config.clubChatId)) return;
      const member = update.new_chat_member;
      const telegramId = member.user.id;

      if (member.user.is_bot) return;
      if (['administrator', 'creator'].includes(member.status)) return;
      if (config.adminIds.has(String(telegramId))) return;
      if (member.status !== 'member' && !(member.status === 'restricted' && member.is_member)) return;

      if (await repository.hasValidAccess(telegramId, nowSeconds())) return;
      try {
        await api.banChatMember(config.clubChatId, telegramId, { until_date: nowSeconds() + 60 });
        await api.unbanChatMember(config.clubChatId, telegramId, { only_if_banned: true });
        await api.sendMessage(telegramId, 'Для доступу потрібна активна підписка. Оберіть тариф у боті.').catch(() => {});
      } catch (error) {
        console.error(JSON.stringify({ event: 'unauthorized_member_removal_failed', telegramId: String(telegramId), error: String(error) }));
        await alertAdmins(`Новий учасник ${telegramId} не має активної підписки, але його не вдалося видалити. Перевірте права бота.`);
      }
    },

    async runScheduledJobs(): Promise<void> {
      const now = nowSeconds();
      const windows: Array<{ type: NotificationType; start: number; end: number }> = [
        { type: 'reminder_3d', start: now + 60 * 3600, end: now + 84 * 3600 },
        { type: 'reminder_1d', start: now + 12 * 3600, end: now + 36 * 3600 },
      ];
      for (const window of windows) {
        const subscriptions = await repository.listExpiringBetween(window.start, window.end);
        for (const subscription of subscriptions) {
          await repository.createNotification(subscription.id, window.type, subscription.ends_at);
          await repository.markExpiring(subscription.id);
        }
      }

      const expired = await repository.listExpired(now);
      for (const subscription of expired) {
        const removed = await accessService.removeExpired(subscription);
        if (removed.ok && !removed.renewed) {
          await repository.createNotification(subscription.id, 'expired', subscription.ends_at);
          await repository.markExpired(subscription.id, nowSeconds());
        }
      }

      const notifications = await repository.listPendingNotifications();
      for (const notification of notifications) {
        const when = notification.notification_type === 'reminder_3d' ? 'через 3 дні' : 'завтра';
        const message = notification.notification_type === 'expired'
          ? 'Доступ до клубу завершився. Щоб повернутися, оберіть тариф 👇'
          : `⏰ Ваша підписка закінчується ${when} (${formatDate(notification.ends_at, config.timeZone)}). Продовжте, щоб не втратити доступ 👇`;
        try {
          await api.sendMessage(notification.telegram_id, message, {
            reply_markup: {
              inline_keyboard: [[{
                text: notification.notification_type === 'expired' ? 'Обрати тариф' : 'Продовжити',
                callback_data: 'plans',
              }]],
            },
          });
          await repository.markNotificationSent(notification.id);
        } catch (error) {
          const permanent = isPermanentTelegramError(error);
          const failure = await repository.markNotificationFailed(notification.id, permanent);
          console.error(JSON.stringify({
            event: 'subscription_notification_failed',
            notificationId: notification.id,
            attempt: failure.attempts,
            permanent,
            markedFailed: failure.markedFailed,
            error: String(error),
          }));
          if (failure.markedFailed) {
            await alertAdmins(
              `Не вдалося надіслати сповіщення користувачу ${notification.telegram_id} (${permanent ? 'користувач заблокував бота' : `спроб: ${failure.attempts}`}).`,
            );
          }
        }
      }
    },
  };
}
