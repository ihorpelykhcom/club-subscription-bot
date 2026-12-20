import type { Api } from 'grammy';
import type { ClubConfig } from '../../config/env.ts';
import type { Subscription, WaitUntilFn } from '../../shared/types.ts';
import type { SubscriptionRepository } from '../subscriptions/repository.ts';
import type { AccessRepository } from './repository.ts';

export type AccessResult =
  | { ok: true; alreadyMember?: boolean; url?: string; reused?: boolean }
  | { ok: false; reason: string };

export type RemoveExpiredResult =
  | { ok: true; renewed: boolean; skipped?: boolean }
  | { ok: false };

export interface RevokeChannelResult {
  ok: boolean;
  skipped: boolean;
}

export interface AccessService {
  deliverAccess(subscription: Pick<Subscription, 'id' | 'status' | 'ends_at'> | null, telegramId: number | string): Promise<AccessResult>;
  reissueInvite(telegramId: number | string): Promise<AccessResult>;
  revokeAccess(telegramId: number | string): Promise<RevokeChannelResult>;
  removeExpired(subscription: Pick<Subscription, 'id' | 'telegram_id'>): Promise<RemoveExpiredResult>;
}

export type AccessApi = Pick<
  Api,
  'getChatMember' | 'banChatMember' | 'unbanChatMember' | 'revokeChatInviteLink' | 'createChatInviteLink' | 'sendMessage'
>;

export interface AccessServiceDeps {
  repository: Pick<AccessRepository, 'findCurrentInvite' | 'saveInvite' | 'revokeInvite' | 'findLastInvite'>;
  subscriptionRepository: Pick<SubscriptionRepository, 'findActive' | 'findCurrent' | 'hasValidAccess'>;
  api: AccessApi;
  config: Pick<ClubConfig, 'clubChatId' | 'adminIds' | 'timeZone' | 'inviteReissueMinutes' | 'autoKickEnabled'>;
  waitUntil?: WaitUntilFn;
}

function errorText(error: unknown): string {
  const err = error as { description?: string; message?: string };
  return String(err?.description || err?.message || error).toLowerCase();
}

export function isIgnorableInviteRevokeError(error: unknown): boolean {
  const msg = errorText(error);
  return (
    msg.includes('invite_revoked')
    || msg.includes('invite_hash_expired')
    || msg.includes('invite_hash_invalid')
    || msg.includes('already revoked')
  );
}

export function isUserNotMemberError(error: unknown): boolean {
  const msg = errorText(error);
  return (
    msg.includes('user not found')
    || msg.includes('user_not_participant')
    || msg.includes('participant_id_invalid')
  );
}
