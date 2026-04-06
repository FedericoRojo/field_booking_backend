import { PricingRule } from '../../domain/models/models';
import { IPricingRuleRepository } from '../../domain/pricingRule/PricingRuleRepository';
import { QueryRunner } from '../../infrastructure/db/adapter';

export class PricingRuleRepositorySQL implements IPricingRuleRepository {
  constructor(private db: QueryRunner) {}

  async create(pricingRule: Omit<PricingRule, 'id' | 'created_at'>): Promise<PricingRule> {
    const result = await this.db.query(
      `INSERT INTO "PricingRule" (field_type_id, day_of_week, start_time, end_time, discount_percentage)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        pricingRule.field_type_id,
        pricingRule.day_of_week,
        pricingRule.start_time,
        pricingRule.end_time,
        pricingRule.discount_percentage,
      ],
    );

    return result.rows[0];
  }

  async getById(id: number): Promise<PricingRule | null> {
    const result = await this.db.query('SELECT * FROM "PricingRule" WHERE id = $1', [id]);
    return result.rowCount > 0 ? result.rows[0] : null;
  }

  async getAll(): Promise<PricingRule[]> {
    const result = await this.db.query(
      'SELECT * FROM "PricingRule" ORDER BY field_type_id ASC, day_of_week ASC, start_time ASC',
    );
    return result.rows;
  }

  async update(id: number, updates: Partial<PricingRule>): Promise<PricingRule | null> {
    const result = await this.db.query(
      `UPDATE "PricingRule"
       SET field_type_id = COALESCE($1, field_type_id),
           day_of_week = COALESCE($2, day_of_week),
           start_time = COALESCE($3, start_time),
           end_time = COALESCE($4, end_time),
           discount_percentage = COALESCE($5, discount_percentage)
       WHERE id = $6
       RETURNING *`,
      [
        updates.field_type_id,
        updates.day_of_week,
        updates.start_time,
        updates.end_time,
        updates.discount_percentage,
        id,
      ],
    );

    return result.rowCount > 0 ? result.rows[0] : null;
  }

  async delete(id: number): Promise<boolean> {
    const result = await this.db.query('DELETE FROM "PricingRule" WHERE id = $1', [id]);
    return result.rowCount > 0;
  }
}
