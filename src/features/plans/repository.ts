import type { Plan } from '../../shared/types.ts';

export interface PlanInput {
  name: string;
  price: number;
  durationDays: number;
  description: string;
}

export interface PlanRepository {
  listActive(): Promise<Plan[]>;
  listAll(): Promise<Plan[]>;
  findActive(planId: number): Promise<Plan | null>;
  createPlan(input: PlanInput): Promise<Plan | null>;
  updatePlan(planId: number, input: PlanInput): Promise<boolean>;
  toggleActive(planId: number): Promise<void>;
}

export function createPlanRepository(db: D1Database): PlanRepository {
  return {
    async listActive(): Promise<Plan[]> {
      const { results } = await db
        .prepare(`SELECT id, name, price, duration_days, description
          FROM club_plans WHERE active = 1 ORDER BY price, duration_days`)
        .all<Plan>();
      return results;
    },
    async listAll(): Promise<Plan[]> {
      const { results } = await db
        .prepare(`SELECT id, name, price, duration_days, description, active
          FROM club_plans ORDER BY active DESC, price, duration_days`)
        .all<Plan>();
      return results;
    },
    async findActive(planId: number): Promise<Plan | null> {
      return db
        .prepare(`SELECT id, name, price, duration_days, description
          FROM club_plans WHERE id = ? AND active = 1`)
        .bind(planId)
        .first<Plan>();
    },
    async createPlan(input: PlanInput): Promise<Plan | null> {
      const res = await db
        .prepare(`INSERT INTO club_plans(name, price, duration_days, description, active)
          VALUES (?, ?, ?, ?, 1)`)
        .bind(input.name, input.price, input.durationDays, input.description)
        .run();
      return db
        .prepare(`SELECT id, name, price, duration_days, description, active
          FROM club_plans WHERE id = ?`)
        .bind(res.meta.last_row_id)
        .first<Plan>();
    },
    async updatePlan(planId: number, input: PlanInput): Promise<boolean> {
      const res = await db
        .prepare(`UPDATE club_plans SET name = ?, price = ?, duration_days = ?, description = ?
          WHERE id = ?`)
        .bind(input.name, input.price, input.durationDays, input.description, planId)
        .run();
      return (res.meta?.changes ?? 0) === 1;
    },
    async toggleActive(planId: number): Promise<void> {
      await db
        .prepare('UPDATE club_plans SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?')
        .bind(planId)
        .run();
    },
  };
}
