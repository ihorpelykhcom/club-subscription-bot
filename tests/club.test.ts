import test from 'node:test';
import assert from 'node:assert/strict';
import { constantTimeEqual } from '../src/shared/crypto.ts';
import { formatOrderLabel, truncateTelegramMessage } from '../src/shared/html.ts';
import { createAccessService, type AccessServiceDeps } from '../src/features/access/service.ts';
import {
  buildAnalyticsCsv,
  calculateDiscountedPrice,
  formatCsvCell,
  isPromoCodeUsable,
  recomputeEndsAtFromPeriods,
} from '../src/features/promos/math.ts';
import {
  createSubscriptionService,
  isPermanentTelegramError,
  type SubscriptionServiceDeps,
} from '../src/features/subscriptions/service.ts';
import { createSubscriptionRepository } from '../src/features/subscriptions/repository.ts';
import { createPaymentService, type PaymentServiceDeps } from '../src/features/payments/service.ts';

const baseConfig = {
  clubChatId: '-100123456',
  adminIds: new Set(['999']),
  timeZone: 'Europe/Kyiv',
  inviteReissueMinutes: 10,
  autoKickEnabled: true,
  paymentProvider: 'paymock',
  paymentCurrency: 'UAH',
  paymentCurrencyCode: 980,
};

test('constantTimeEqual compares strings safely regardless of length', async () => {
  assert.equal(await constantTimeEqual('secret-token', 'secret-token'), true);
  assert.equal(await constantTimeEqual('secret-token', 'secret-tokeN'), false);
  assert.equal(await constantTimeEqual('short', 'much-longer-secret'), false);
});

test('accessService delivers invite when getChatMember returns user not found', async () => {
  const sentMessages: Array<{ chatId: unknown; text: string }> = [];
  const savedInvites: Array<{ subId: number; url: string; exp: number }> = [];
  const api = {
    async getChatMember() {
      throw new Error('400: Bad Request: user not found');
    },
    async createChatInviteLink() {
      return { invite_link: 'https://t.me/+fresh-invite' };
    },
    async sendMessage(chatId: unknown, text: string) {
      sentMessages.push({ chatId, text });
    },
  } as unknown as AccessServiceDeps['api'];
  const repository = {
    findCurrentInvite: async () => null,
    saveInvite: async (subId: number, url: string, exp: number) => {
      savedInvites.push({ subId, url, exp });
      return savedInvites.length;
    },
  } as unknown as AccessServiceDeps['repository'];

  const service = createAccessService({
    repository,
    subscriptionRepository: {} as AccessServiceDeps['subscriptionRepository'],
    api,
    config: baseConfig,
  });

  const endsAt = Math.floor(Date.now() / 1000) + 86400;
  const result = await service.deliverAccess({ id: 1, status: 'active', ends_at: endsAt }, '555');

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.alreadyMember, false);
  assert.equal(savedInvites.length, 1);
  assert.match(sentMessages[0].text, /https:\/\/t\.me\/\+fresh-invite/);
});

test('accessService.revokeAccess succeeds even if old invite is already revoked in Telegram', async () => {
  let kicked = false;
  let dbRevoked = false;
  const api = {
    async revokeChatInviteLink() {
      throw new Error('400: Bad Request: INVITE_REVOKED');
    },
    async getChatMember() {
      return { status: 'member' };
    },
    async banChatMember() {
      kicked = true;
    },
    async unbanChatMember() {},
  } as unknown as AccessServiceDeps['api'];
  const repository = {
    findCurrentInvite: async () => ({
      id: 7,
      invite_link: 'https://t.me/+old',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      created_at: Math.floor(Date.now() / 1000) - 10,
    }),
    revokeInvite: async () => {
      dbRevoked = true;
    },
  } as unknown as AccessServiceDeps['repository'];
  const subscriptionRepository = {
    findCurrent: async () => ({ id: 1 }),
  } as unknown as AccessServiceDeps['subscriptionRepository'];

  const service = createAccessService({ repository, subscriptionRepository, api, config: baseConfig });
  const result = await service.revokeAccess('555');

  assert.equal(result.ok, true);
  assert.equal(result.skipped, false);
  assert.equal(dbRevoked, true);
  assert.equal(kicked, true);
});

test('subscriptionService.handleMemberJoin never kicks channel admins, creators, or bot admins', async () => {
  let banCalls = 0;
  const api = {
    async banChatMember() {
      banCalls += 1;
    },
    async unbanChatMember() {},
    async sendMessage() {},
  } as unknown as SubscriptionServiceDeps['api'];
  const repository = {
    hasValidAccess: async () => false,
  } as unknown as SubscriptionServiceDeps['repository'];

  const service = createSubscriptionService({
    repository,
    accessService: {} as SubscriptionServiceDeps['accessService'],
    api,
    config: baseConfig,
  });

  await service.handleMemberJoin({
    chat: { id: -100123456 },
    new_chat_member: { status: 'administrator', user: { id: 111, is_bot: false } },
  });
  await service.handleMemberJoin({
    chat: { id: -100123456 },
    new_chat_member: { status: 'creator', user: { id: 222, is_bot: false } },
  });
  await service.handleMemberJoin({
    chat: { id: -100123456 },
    new_chat_member: { status: 'member', user: { id: 999, is_bot: false } },
  });
  assert.equal(banCalls, 0);

  // Regular unauthorized member IS kicked
  await service.handleMemberJoin({
    chat: { id: -100123456 },
    new_chat_member: { status: 'member', user: { id: 555, is_bot: false } },
  });
  assert.equal(banCalls, 1);
});

test('paymentService.processWebhookEvent uses payment.id when event.orderId is null', async () => {
  let activatedOrderId: number | null = null;
  let delivered = false;
  const repository = {
    findByExternalId: async () => ({
      id: 77,
      subscription_id: 10,
      telegram_id: '555',
      plan_name: 'Monthly',
      duration_days: 30,
      provider: 'paymock',
      amount: 500,
      currency: 'UAH',
      status: 'created' as const,
      checkout_url: null,
      external_id: 'p2_abc',
    }),
    activatePaidPayment: async (ev: { orderId: number }) => {
      activatedOrderId = ev.orderId;
      return true;
    },
    findByOrderId: async () => ({ id: 77, status: 'paid' as const }),
  } as unknown as PaymentServiceDeps['repository'];
  const subscriptionRepository = {
    findCurrent: async () => ({ id: 10, status: 'active' as const, ends_at: Math.floor(Date.now() / 1000) + 86400 }),
  } as unknown as PaymentServiceDeps['subscriptionRepository'];
  const gateway = {
    getInvoiceStatus: async () => ({
      invoiceId: 'p2_abc',
      reference: 'club-payment-77',
      status: 'success',
      amount: 50000,
      ccy: 980,
    }),
  } as unknown as PaymentServiceDeps['gateway'];
  const accessService = {
    deliverAccess: async () => {
      delivered = true;
      return { ok: true as const };
    },
  } as unknown as PaymentServiceDeps['accessService'];

  const service = createPaymentService({
    repository,
    subscriptionRepository,
    gateway,
    accessService,
    config: baseConfig,
  });

  const result = await service.processWebhookEvent({
    orderId: null,
    invoiceId: 'p2_abc',
    providerStatus: 'success',
    amountMinor: 50000,
    currencyCode: 980,
  });

  assert.equal(result.action, 'paid');
  assert.equal(result.orderId, 77);
  assert.equal(activatedOrderId, 77);
  assert.equal(delivered, true);
});

test('accessService.revokeAccess reports skipped=true when autoKickEnabled is false', async () => {
  const api = {
    async revokeChatInviteLink() {},
    async getChatMember() {
      throw new Error('should not be called when autoKickEnabled is false');
    },
  } as unknown as AccessServiceDeps['api'];
  const repository = {
    findCurrentInvite: async () => null,
  } as unknown as AccessServiceDeps['repository'];
  const subscriptionRepository = {
    findCurrent: async () => ({ id: 1 }),
  } as unknown as AccessServiceDeps['subscriptionRepository'];

  const service = createAccessService({
    repository,
    subscriptionRepository,
    api,
    config: { ...baseConfig, autoKickEnabled: false },
  });
  const result = await service.revokeAccess('555');
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});

test('promo math calculates discounts and checks usability correctly', () => {
  assert.deepEqual(calculateDiscountedPrice(500, 20), {
    finalPrice: 400,
    discountAmount: 100,
    appliedPercent: 20,
  });
  assert.deepEqual(calculateDiscountedPrice(500, 100), {
    finalPrice: 0,
    discountAmount: 500,
    appliedPercent: 100,
  });
  assert.equal(
    isPromoCodeUsable({ id: 1, code: 'SAVE20', percent_off: 20, max_uses: 5, used_count: 4, expires_at: 2000, active: 1 }, 1000),
    true,
  );
  assert.equal(
    isPromoCodeUsable({ id: 1, code: 'SAVE20', percent_off: 20, max_uses: 5, used_count: 5, expires_at: 2000, active: 1 }, 1000),
    false,
  );
  assert.equal(
    isPromoCodeUsable({ id: 1, code: 'SAVE20', percent_off: 20, max_uses: null, used_count: 0, expires_at: 900, active: 1 }, 1000),
    false,
  );
  assert.equal(
    isPromoCodeUsable({ id: 1, code: 'SAVE20', percent_off: 20, max_uses: null, used_count: 0, expires_at: null, active: 0 }, 1000),
    false,
  );
});

test('recomputeEndsAtFromPeriods keeps access active when another paid period remains', () => {
  const now = 1_000_000;
  const partial = recomputeEndsAtFromPeriods([
    { paymentId: 1, status: 'paid', endsAt: now + 86400 * 10 },
    { paymentId: 2, status: 'refunded', endsAt: now + 86400 * 40 },
  ], now);
  assert.deepEqual(partial, { stillActive: true, endsAt: now + 86400 * 10 });

  const full = recomputeEndsAtFromPeriods([
    { paymentId: 1, status: 'refunded', endsAt: now + 86400 * 10 },
    { paymentId: 2, status: 'paid', endsAt: now - 100 },
  ], now);
  assert.deepEqual(full, { stillActive: false, endsAt: now });
});

test('paymentService skips revokeAccess on duplicate refund webhook replay', async () => {
  let revokeCalls = 0;
  const repository = {
    findByOrderId: async () => ({
      id: 88,
      subscription_id: 10,
      telegram_id: '555',
      plan_name: 'Monthly',
      duration_days: 30,
      provider: 'paymock',
      amount: 500,
      currency: 'UAH',
      status: 'refunded' as const,
      checkout_url: null,
      external_id: 'p2_ref',
    }),
  } as unknown as PaymentServiceDeps['repository'];
  const gateway = {
    getInvoiceStatus: async () => ({
      invoiceId: 'p2_ref',
      reference: 'club-payment-88',
      status: 'reversed',
      amount: 50000,
      ccy: 980,
    }),
  } as unknown as PaymentServiceDeps['gateway'];
  const accessService = {
    revokeAccess: async () => {
      revokeCalls += 1;
      return { ok: true, skipped: false };
    },
  } as unknown as PaymentServiceDeps['accessService'];

  const service = createPaymentService({
    repository,
    subscriptionRepository: {} as PaymentServiceDeps['subscriptionRepository'],
    gateway,
    accessService,
    config: baseConfig,
  });

  const result = await service.processWebhookEvent({
    orderId: 88,
    invoiceId: 'p2_ref',
    providerStatus: 'reversed',
    amountMinor: 50000,
    currencyCode: 980,
  });

  assert.equal(result.action, 'duplicate_refund');
  assert.equal(revokeCalls, 0);
});

test('createPending SQL guards active and expiring subscriptions from being wiped', async () => {
  const capturedSql: string[] = [];
  const fakeDb = {
    prepare(sql: string) {
      capturedSql.push(sql);
      return {
        bind() {
          return {
            run: async () => ({ meta: { changes: 0 } }),
            first: async () => ({ id: 1, telegram_id: '555', plan_name: 'Pro', status: 'active', starts_at: 100, ends_at: 9999999999 }),
          };
        },
      };
    },
  } as unknown as D1Database;

  const repo = createSubscriptionRepository(fakeDb);
  const sub = await repo.createPending('555', { id: 2, name: 'Basic' });

  assert.equal(sub?.status, 'active');
  assert.match(capturedSql[0], /WHERE club_subscriptions\.status NOT IN \('active', 'expiring'\)/);
  assert.match(capturedSql[0], /club_subscriptions\.ends_at <= excluded\.updated_at/);
});

test('CSV export escapes formulas, formatOrderLabel avoids #null, and truncation caps at 4096', () => {
  assert.equal(formatOrderLabel(null), '(невідоме замовлення)');
  assert.equal(formatOrderLabel(42), '#42');

  assert.equal(formatCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  const csv = buildAnalyticsCsv([
    { telegram_id: '123', username: 'alice', status: 'active', plan_name: 'Pro, Plus', ends_at: 1700000000, total_paid: 500, currency: 'UAH' },
  ]);
  assert.match(csv, /^telegram_id,username,status,plan_name,ends_at_iso,total_paid,currency\n/);
  assert.match(csv, /"Pro, Plus"/);

  const longText = `${'рядок плану\n'.repeat(500)}кінець`;
  const truncated = truncateTelegramMessage(longText);
  assert.ok(truncated.length <= 4096);
  assert.ok(truncated.endsWith('…'));

  assert.equal(isPermanentTelegramError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }), true);
  assert.equal(isPermanentTelegramError(new Error('500 Internal Server Error')), false);
});
