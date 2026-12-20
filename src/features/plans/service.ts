import type { Plan, Subscription } from '../../shared/types.ts';
import type { SubscriptionRepository } from '../subscriptions/repository.ts';
import type { PlanRepository } from './repository.ts';

export interface PlanService {
  listPlans(): Promise<Plan[]>;
  findPlan(id: number): Promise<Plan | null>;
  findActiveSubscription(telegramId: number | string): Promise<Subscription | null>;
}

export function createPlanService(
  planRepository: PlanRepository,
  subscriptionRepository: SubscriptionRepository,
): PlanService {
  return {
    listPlans: () => planRepository.listActive(),
    findPlan: (id: number) => planRepository.findActive(id),
    findActiveSubscription: (telegramId: number | string) => subscriptionRepository.findActive(telegramId),
  };
}
