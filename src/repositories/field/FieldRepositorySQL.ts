import { IFieldRepository } from "../../domain/field/FieldRepository";
import { Field } from "../../domain/models/models";
import { QueryRunner } from '../../infrastructure/db/adapter';

export class FieldRepositorySQL implements IFieldRepository {
    constructor(private db: QueryRunner) {}

    async create(field: Omit<Field, 'id'>): Promise<Field> {
        const result = await this.db.query(
            `INSERT INTO "Field" (name, field_type_id) VALUES ($1, $2) RETURNING *`,
            [field.name, field.field_type_id]
        );
        return result.rows[0] || null;
    }

    async getById(id: number): Promise<Field | null> {
        const result = await this.db.query('SELECT * FROM "Field" WHERE id = $1', [id]);
        return result.rowCount > 0 ? result.rows[0] : null;
    }

    async getAll(): Promise<Field[]> {
        const result = await this.db.query('SELECT * FROM "Field"');
        return result.rows;
    }

    async update(id: number, updates: Partial<Field>): Promise<Field | null> {
        const { name, field_type_id } = updates;
        const result = await this.db.query(
            `UPDATE "Field" 
            SET name = COALESCE($1, name),
                field_type_id = COALESCE($2, field_type_id)
            WHERE id = $3 RETURNING *`,
            [name, field_type_id, id]
        );
        return result.rowCount > 0 ? result.rows[0] : null;
    }

    async delete(id: number): Promise<boolean> {
        const result = await this.db.query('DELETE FROM "Field" WHERE id = $1', [id]);
        return result.rowCount > 0;
    }
}