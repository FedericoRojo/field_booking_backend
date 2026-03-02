import { userServiceFactory } from "../repositories/user/userServiceFactory";
import { UserRepositorySQL } from "../repositories/user/UserRepositorySQL";
import { IFieldTypeRepository } from "../domain/field/FieldTypeRepository";
import { fieldTypeServiceFactory } from "../repositories/field/fieldTypeServiceFactory";
import { IUserRepository } from "../domain/user/UserRepository";
import { FieldTypeRepositorySQL } from "../repositories/field/FieldTypeRepositorySQL";
import { IFieldRepository } from "../domain/field/FieldRepository";
import { FieldRepositorySQL } from "../repositories/field/FieldRepositorySQL";
import { fieldServiceFactory } from "../repositories/field/fieldServiceFactory";
import { IAvailabilityRepository } from "../domain/availability/AvailabilityRepository";
import { AvailabilityRepositorySQL } from "../repositories/availability/AvailabilityRepositorySQL";
import { availabilityServiceFactory } from "../repositories/availability/availabilityServiceFactory";
import { ReservationRepositorySQL } from "../repositories/reservation/ReservationRepositorySQL";
import { reservationServiceFactory } from "../repositories/reservation/reservationServiceFactory";
import { IReservationRepository } from "../domain/reservation/ReservationRepository";
import { ITimeSlotRepository } from "../domain/timeSlot/TimeSlotRepository";
import { TimeSlotRepositorySQL } from "../repositories/timeSlot/TimeSlotRepositorySQL";
import { timeSlotServiceFactory } from "../repositories/timeSlot/timeSlotServiceFactory";
import { IPricingRuleRepository } from "../domain/pricingRule/PricingRuleRepository";
import { PricingRuleRepositorySQL } from "../repositories/pricingRule/PricingRuleRepositorySQL";
import { pricingRuleServiceFactory } from "../repositories/pricingRule/pricingRuleServiceFactory";

export type ServiceLocator = {
    userService: IUserRepository
    fieldTypeService: IFieldTypeRepository
    fieldService: IFieldRepository
    availabilityService: IAvailabilityRepository
    timeSlotService: ITimeSlotRepository
    reservationService: IReservationRepository
    pricingRuleService: IPricingRuleRepository
}

export function createServiceLocator(dbClient: any, kind: 'pg' | 'mongo'): ServiceLocator {
  if (kind === 'pg') {
    const userRepo = new UserRepositorySQL(dbClient);
    const fieldTypeRepo = new FieldTypeRepositorySQL(dbClient)
    const fieldRepo = new FieldRepositorySQL(dbClient);
    const availabilityRepo = new AvailabilityRepositorySQL(dbClient);
    const timeSlotRepo = new TimeSlotRepositorySQL(dbClient);
    const reservationRepo = new ReservationRepositorySQL(dbClient);
    const pricingRuleRepo = new PricingRuleRepositorySQL(dbClient);
    return {
      userService: userServiceFactory(userRepo),
      fieldTypeService: fieldTypeServiceFactory(fieldTypeRepo),
      fieldService: fieldServiceFactory(fieldRepo),
      availabilityService: availabilityServiceFactory(availabilityRepo),
        timeSlotService: timeSlotServiceFactory(timeSlotRepo),
      reservationService: reservationServiceFactory(reservationRepo),
      pricingRuleService: pricingRuleServiceFactory(pricingRuleRepo)
    };
  } else{
    throw new Error('Unsupported database kind')
  }
}