import { IFieldTypeDurationPriceRepository } from '../../domain/field/FieldTypeDurationPriceRepository';
import { FieldTypeDurationPrice } from '../../domain/models/models';
import { QueryRunner } from '../../infrastructure/db/adapter';

export class FieldTypeDurationPriceRepositorySQL implements IFieldTypeDurationPriceRepository {
  constructor(private db: QueryRunner) {}

  async create(input: Omit<FieldTypeDurationPrice, 'id'>): Promise<FieldTypeDurationPrice> {
    const result = await this.db.query(
      `INSERT INTO "FieldTypeDurationPrice" (field_type_id, slot_duration_minutes, price_per_slot)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [input.field_type_id, input.slot_duration_minutes, input.price_per_slot],
    );

    return result.rows[0];
  }

  async getById(id: number): Promise<FieldTypeDurationPrice | null> {
    const result = await this.db.query('SELECT * FROM "FieldTypeDurationPrice" WHERE id = $1', [id]);
    return result.rowCount > 0 ? result.rows[0] : null;
  }

  async getAll(fieldTypeId?: number): Promise<FieldTypeDurationPrice[]> {
    if (fieldTypeId) {
      const result = await this.db.query(
        `SELECT *
         FROM "FieldTypeDurationPrice"
         WHERE field_type_id = $1
         ORDER BY field_type_id ASC, slot_duration_minutes ASC`,
        [fieldTypeId],
      );
      return result.rows;
    }

    const result = await this.db.query(
      'SELECT * FROM "FieldTypeDurationPrice" ORDER BY field_type_id ASC, slot_duration_minutes ASC',
    );
    return result.rows;
  }

  async update(id: number, updates: Partial<Omit<FieldTypeDurationPrice, 'id'>>): Promise<FieldTypeDurationPrice | null> {
    const result = await this.db.query(
      `UPDATE "FieldTypeDurationPrice"
       SET field_type_id = COALESCE($1, field_type_id),
           slot_duration_minutes = COALESCE($2, slot_duration_minutes),
           price_per_slot = COALESCE($3, price_per_slot)
       WHERE id = $4
       RETURNING *`,
      [updates.field_type_id, updates.slot_duration_minutes, updates.price_per_slot, id],
    );

    return result.rowCount > 0 ? result.rows[0] : null;
  }

  async delete(id: number): Promise<boolean> {
    const result = await this.db.query('DELETE FROM "FieldTypeDurationPrice" WHERE id = $1', [id]);
    return result.rowCount > 0;
  }
}
