import type {
  AdminStats,
  AdminUserLookup,
  GiftCode,
  PaginatedResult,
  PaymentListItem,
  Plan,
  PromoCode,
  SubscriberListItem,
  Subscription,
} from '../../shared/types.ts';
import type { AccessResult, AccessService } from '../access/service.ts';
import type { PaymentRepository } from '../payments/repository.ts';
import type { PlanInput, PlanRepository } from '../plans/repository.ts';
import { buildAnalyticsCsv } from '../promos/math.ts';
import type { CreatePromoInput, PromoRepository } from '../promos/repository.ts';
import type { AdminRepository } from './repository.ts';

export type GrantAccessResult =
  | { ok: false; reason: 'plan_not_found' }
  | { ok: true; subscription: Subscription; delivery: AccessResult };

export type RevokeAccessResult =
  | { ok: true; skipped: boolean }
  | { ok: false; reason: 'not_found' | 'removal_failed' };

export interface AdminService {
  getStats(): Promise<AdminStats>;
  exportAnalyticsCsv(): Promise<string>;
  findUser(query: string): Promise<AdminUserLookup | null>;
  listSubscribersPage(page: number, pageSize: number): Promise<PaginatedResult<SubscriberListItem>>;
  listPaymentsPage(page: number, pageSize: number): Promise<PaginatedResult<PaymentListItem>>;
  listActivePlans(): Promise<Plan[]>;
  listAllPlans(): Promise<Plan[]>;
  createPlan(input: PlanInput): Promise<Plan | null>;
  updatePlan(planId: number, input: PlanInput): Promise<boolean>;
  togglePlanActive(planId: number): Promise<void>;
  listPromos(): Promise<PromoCode[]>;
  createPromo(input: CreatePromoInput): Promise<PromoCode | null>;
  togglePromoActive(promoId: number): Promise<void>;
  createGiftCodes(adminId: number | string, durationDays: number, count: number): Promise<GiftCode[]>;
  grantAccess(adminId: number | string, telegramId: number | string, planId: number): Promise<GrantAccessResult>;
  revokeAccess(adminId: number | string, telegramId: number | string): Promise<RevokeAccessResult>;
}

export interface AdminServiceDeps {
  repository: AdminRepository;
  planRepository: PlanRepository;
  paymentRepository: PaymentRepository;
  promoRepository: PromoRepository;
  accessService: AccessService;
}

export function createAdminService({
  repository, planRepository, paymentRepository, promoRepository, accessService,
}: AdminServiceDeps): AdminService {
  return {
    getStats: () => repository.getStats(),
    exportAnalyticsCsv: async () => buildAnalyticsCsv(await repository.listAnalyticsExport()),
    findUser: (query) => repository.findUser(query),
    listSubscribersPage: (page, pageSize) => repository.listSubscribersPage(page, pageSize),
    listPaymentsPage: (page, pageSize) => paymentRepository.listPage(page, pageSize),
    listActivePlans: () => planRepository.listActive(),
    listAllPlans: () => planRepository.listAll(),
    createPlan: (input) => planRepository.createPlan(input),
    updatePlan: (planId, input) => planRepository.updatePlan(planId, input),
    togglePlanActive: (planId) => planRepository.toggleActive(planId),
    listPromos: () => promoRepository.listPromos(),
    createPromo: (input) => promoRepository.createPromo(input),
    togglePromoActive: (promoId) => promoRepository.togglePromoActive(promoId),
    createGiftCodes: (adminId, durationDays, count) => promoRepository.createGiftCodes(adminId, durationDays, count),

    async grantAccess(adminId, telegramId, planId): Promise<GrantAccessResult> {
      const plan = await planRepository.findActive(planId);
      if (!plan) return { ok: false, reason: 'plan_not_found' };
      const subscription = await repository.grantAccess(adminId, telegramId, plan);
      if (!subscription) return { ok: false, reason: 'plan_not_found' };
      const delivery = await accessService.deliverAccess(subscription, telegramId);
      return { ok: true, subscription, delivery };
    },

    async revokeAccess(adminId, telegramId): Promise<RevokeAccessResult> {
      const subscription = await repository.revokeAccess(adminId, telegramId);
      if (!subscription) return { ok: false, reason: 'not_found' };
      const revoke = await accessService.revokeAccess(telegramId);
      if (!revoke.ok) return { ok: false, reason: 'removal_failed' };
      return { ok: true, skipped: revoke.skipped };
    },
  };
}
