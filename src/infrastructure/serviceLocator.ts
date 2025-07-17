import { QueryRunner } from "./db/adapter";
import { userServiceFactory } from "../repositories/user/userServiceFactory";
import { fieldServiceFactory } from "../repositories/field/fieldTypeServiceFactory";
import { IUserService } from "../repositories/user/userService";
import { IField } from "../repositories/field/fieldTypeService";

export type ServiceLocator = {
    userService: IUserService
    fieldService: IField
}

export const createServiceLocator = (db: QueryRunner): ServiceLocator => ({
    userService: userServiceFactory(db),
    fieldService: fieldServiceFactory(db)
})