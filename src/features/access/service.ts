import { notifyAdmins } from '../../shared/notifications.ts';
import { formatDateTime, nowSeconds } from '../../shared/time.ts';
import type { Subscription } from '../../shared/types.ts';
import {
  isIgnorableInviteRevokeError,
  isUserNotMemberError,
  type AccessResult,
  type AccessService,
  type AccessServiceDeps,
  type RemoveExpiredResult,
  type RevokeChannelResult,
} from './types.ts';

export type { AccessApi, AccessResult, AccessService, AccessServiceDeps, RemoveExpiredResult, RevokeChannelResult } from './types.ts';

const presentMemberStatuses = new Set(['member', 'administrator', 'creator']);

export function createAccessService({ repository, subscriptionRepository, api, config, waitUntil }: AccessServiceDeps): AccessService {
  const alertAdmins = (message: string) => notifyAdmins(api, config.adminIds, message, { waitUntil });

  async function isChannelMember(telegramId: number | string): Promise<boolean> {
    try {
      const member = await api.getChatMember(config.clubChatId, Number(telegramId));
      return presentMemberStatuses.has(member.status) || (member.status === 'restricted' && member.is_member);
    } catch (error) {
      if (isUserNotMemberError(error)) return false;
      throw error;
    }
  }

  async function kickFromChannel(telegramId: number | string): Promise<{ kicked: boolean; skipped: boolean }> {
    if (!config.autoKickEnabled) {
      console.log(JSON.stringify({ event: 'auto_kick_skipped', telegramId: String(telegramId), reason: 'auto_kick_disabled' }));
      return { kicked: false, skipped: true };
    }
    try {
      const member = await api.getChatMember(config.clubChatId, Number(telegramId)).catch((error: unknown) => {
        if (isUserNotMemberError(error)) return null;
        throw error;
      });
      if (!member || member.status === 'left' || member.status === 'kicked') return { kicked: false, skipped: false };
      if (member.status === 'administrator' || member.status === 'creator') return { kicked: false, skipped: false };

      await api.banChatMember(config.clubChatId, Number(telegramId), { until_date: nowSeconds() + 60 });
      await api.unbanChatMember(config.clubChatId, Number(telegramId), { only_if_banned: true });
      return { kicked: true, skipped: false };
    } catch (error) {
      if (isUserNotMemberError(error)) return { kicked: false, skipped: false };
      throw error;
    }
  }

  async function revokeCurrentInvite(subscriptionId: number): Promise<boolean> {
    const invite = await repository.findCurrentInvite(subscriptionId);
    if (!invite) return true;
    if (invite.expires_at <= nowSeconds()) {
      await repository.revokeInvite(invite.id);
      return true;
    }
    try {
      await api.revokeChatInviteLink(config.clubChatId, invite.invite_link);
    } catch (error) {
      if (!isIgnorableInviteRevokeError(error)) {
        console.error(JSON.stringify({ event: 'invite_revoke_failed', subscriptionId, error: String(error) }));
        await alertAdmins(`Не вдалося відкликати запрошення підписки ${subscriptionId}. Перевірте права бота.`);
        return false;
      }
    }
    await repository.revokeInvite(invite.id);
    return true;
  }

  async function makeInvite(
    subscription: Pick<Subscription, 'id' | 'status' | 'ends_at'> | null,
    { force = false }: { force?: boolean } = {},
  ): Promise<AccessResult> {
    const now = nowSeconds();
    if (!subscription || !['active', 'expiring'].includes(subscription.status) || subscription.ends_at <= now) {
      return { ok: false, reason: 'inactive' };
    }
    const current = await repository.findCurrentInvite(subscription.id);
    const lastInvite = force ? await repository.findLastInvite(subscription.id) : null;
    if (force && lastInvite && now - lastInvite.created_at < config.inviteReissueMinutes * 60) {
      return { ok: false, reason: 'rate_limited' };
    }
    if (!force && current && current.expires_at >= subscription.ends_at && current.expires_at > now) {
      return { ok: true, url: current.invite_link, reused: true };
    }
    if (current && !(await revokeCurrentInvite(subscription.id))) {
      return { ok: false, reason: 'revoke_failed' };
    }
    const invite = await api.createChatInviteLink(config.clubChatId, {
      member_limit: 1,
      expire_date: subscription.ends_at,
      name: `club-sub-${subscription.id}-${now}`,
    });
    await repository.saveInvite(subscription.id, invite.invite_link, subscription.ends_at);
    return { ok: true, url: invite.invite_link, reused: false };
  }

  return {
    async deliverAccess(subscription, telegramId): Promise<AccessResult> {
      if (!subscription || subscription.ends_at <= nowSeconds()) return { ok: false, reason: 'inactive' };
      const endsFormatted = formatDateTime(subscription.ends_at, config.timeZone);
      try {
        if (await isChannelMember(telegramId)) {
          await api.sendMessage(telegramId, `✅ Доступ продовжено до ${endsFormatted}.`);
          return { ok: true, alreadyMember: true };
        }
      } catch (error) {
        console.error(JSON.stringify({ event: 'channel_membership_check_failed', telegramId: String(telegramId), error: String(error) }));
        await alertAdmins(`Не вдалося перевірити членство користувача ${telegramId}. Перевірте права бота в каналі.`);
        return { ok: false, reason: 'membership_check_failed' };
      }

      const invite = await makeInvite(subscription);
      if (!invite.ok) return invite;

      await api.sendMessage(
        telegramId,
        `Дякуємо! ✅ Доступ активний до ${endsFormatted}.\n\nОсь ваше одноразове запрошення:\n${invite.url}`,
      );
      return { ok: true, alreadyMember: false };
    },

    async reissueInvite(telegramId): Promise<AccessResult> {
      const subscription = await subscriptionRepository.findActive(telegramId);
      if (!subscription) return { ok: false, reason: 'inactive' };
      try {
        if (await isChannelMember(telegramId)) return { ok: true, alreadyMember: true };
      } catch (error) {
        console.error(JSON.stringify({ event: 'channel_membership_check_failed', telegramId: String(telegramId), error: String(error) }));
        await alertAdmins(`Не вдалося перевірити членство користувача ${telegramId}. Перевірте права бота в каналі.`);
        return { ok: false, reason: 'membership_check_failed' };
      }
      const invite = await makeInvite(subscription, { force: true });
      if (invite.ok) await api.sendMessage(telegramId, `Ваше нове одноразове запрошення:\n${invite.url}`);
      return invite;
    },

    async revokeAccess(telegramId): Promise<RevokeChannelResult> {
      const subscription = await subscriptionRepository.findCurrent(telegramId);
      let inviteOk = true;
      if (subscription) inviteOk = await revokeCurrentInvite(subscription.id);
      try {
        const kick = await kickFromChannel(telegramId);
        return { ok: inviteOk, skipped: kick.skipped };
      } catch (error) {
        console.error(JSON.stringify({ event: 'channel_removal_failed', telegramId: String(telegramId), error: String(error) }));
        await alertAdmins(`Не вдалося прибрати користувача ${telegramId} з каналу. Перевірте права бота.`);
        return { ok: false, skipped: false };
      }
    },

    async removeExpired(subscription): Promise<RemoveExpiredResult> {
      let skipped = false;
      try {
        if (await subscriptionRepository.hasValidAccess(subscription.telegram_id)) return { ok: true, renewed: true };
        const kick = await kickFromChannel(subscription.telegram_id);
        skipped = kick.skipped;
      } catch (error) {
        console.error(JSON.stringify({ event: 'subscription_expiry_kick_failed', subscriptionId: subscription.id, error: String(error) }));
        await alertAdmins(`Не вдалося прибрати користувача ${subscription.telegram_id} після завершення підписки. Перевірте права бота.`);
        return { ok: false };
      }
      await revokeCurrentInvite(subscription.id);
      return { ok: true, renewed: false, skipped };
    },
  };
}
