import type { Bot } from 'grammy';
import type { SubscriptionService } from '../subscriptions/service.ts';

export function registerAccessHandlers(bot: Bot, subscriptionService: SubscriptionService): void {
  bot.on('chat_member', async (ctx) => {
    await subscriptionService.handleMemberJoin(ctx.update.chat_member);
  });
}
