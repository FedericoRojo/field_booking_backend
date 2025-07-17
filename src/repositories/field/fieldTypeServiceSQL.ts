import { FieldType } from "../../domain/models/models";
import { QueryRunner } from '../../infrastructure/db/adapter';

export const fieldServiceSQL = {
    async create (db: QueryRunner, fieldType: Omit<FieldType, 'id'>): Promise<FieldType>{
        const result = await db.query(
            `INSERT INTO FieldType (name, price_per_slot, slot_duration_minutes) 
            VALUES ($1, $2, $3) RETURNING *`,
            [fieldType.name, fieldType.price_per_slot, fieldType.slot_duration_minutes]
        );
        return result.rows[0] || null;
    },
    async getById(db: QueryRunner, id: number): Promise<FieldType | null> {
        const result = await db.query('SELECT * FROM FieldType WHERE id = $1', [id]);
        return result.rowCount > 0 ? result.rows[0] : null;
    },
    async getAll(db: QueryRunner): Promise<FieldType[]> {
        const result = await db.query('SELECT * FROM FieldType');
        return result.rows;
    },
    async update(db: QueryRunner, id: number, updates: Partial<FieldType>): Promise<FieldType | null> {
        const { name, price_per_slot, slot_duration_minutes } = updates;
        const result = await db.query(
            `UPDATE FieldType 
            SET name = COALESCE($1, name),
                price_per_slot = COALESCE($2, price_per_slot),
                slot_duration_minutes = COALESCE($3, slot_duration_minutes)
            WHERE id = $4 RETURNING *`,
            [name, price_per_slot, slot_duration_minutes, id]
        );
        return result.rowCount > 0 ? result.rows[0] : null;
    },  
    async delete(db: QueryRunner, id: number): Promise<boolean> {
        const result = await db.query('DELETE FROM FieldType WHERE id = $1', [id]);
        return result.rowCount > 0;
    }
}





