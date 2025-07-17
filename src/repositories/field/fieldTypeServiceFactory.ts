import { IField } from './fieldTypeService.js';
import { fieldServiceSQL } from './fieldTypeServiceSQL.js';
import { QueryRunner } from '../../infrastructure/db/adapter.js';

export function fieldServiceFactory(db: QueryRunner): IField {
    return {
        getById(id){
            return fieldServiceSQL.getById(db, id);
        },
        getAll() {
            return fieldServiceSQL.getAll(db);
        },
        create(fieldType){
            return fieldServiceSQL.create(db, fieldType);
        },
        update(id, fieldType){
            return fieldServiceSQL.update(db, id, fieldType);
        },
        delete(id){
            return fieldServiceSQL.delete(db, id);
        }
    }
}