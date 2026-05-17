import { userServiceFactory } from "../repositories/user/userServiceFactory";
import { UserRepositorySQL } from "../repositories/user/UserRepositorySQL";
import { IFieldTypeRepository } from "../domain/field/FieldTypeRepository";
import { fieldTypeServiceFactory } from "../repositories/field/fieldTypeServiceFactory";
import { IFieldTypeDurationPriceRepository } from "../domain/field/FieldTypeDurationPriceRepository";
import { fieldTypeDurationPriceServiceFactory } from "../repositories/field/fieldTypeDurationPriceServiceFactory";
import { IUserRepository } from "../domain/user/UserRepository";
import { FieldTypeRepositorySQL } from "../repositories/field/FieldTypeRepositorySQL";
import { FieldTypeDurationPriceRepositorySQL } from "../repositories/field/FieldTypeDurationPriceRepositorySQL";
import { IFieldRepository } from "../domain/field/FieldRepository";
import { FieldRepositorySQL } from "../repositories/field/FieldRepositorySQL";
import { fieldServiceFactory } from "../repositories/field/fieldServiceFactory";
import { IAvailabilityRepository } from "../domain/availability/AvailabilityRepository";
import { AvailabilityRepositorySQL } from "../repositories/availability/AvailabilityRepositorySQL";
import { availabilityServiceFactory } from "../repositories/availability/availabilityServiceFactory";
import { ReservationRepositorySQL } from "../repositories/reservation/ReservationRepositorySQL";
import { reservationServiceFactory } from "../repositories/reservation/reservationServiceFactory";
import { IReservationRepository } from "../domain/reservation/ReservationRepository";
import { IPricingRuleRepository } from "../domain/pricingRule/PricingRuleRepository";
import { PricingRuleRepositorySQL } from "../repositories/pricingRule/PricingRuleRepositorySQL";
import { pricingRuleServiceFactory } from "../repositories/pricingRule/pricingRuleServiceFactory";
import { IWhatsAppConversationRepository } from "../domain/whatsapp/WhatsAppConversationRepository";
import { WhatsAppConversationRepositorySQL } from "../repositories/whatsapp/WhatsAppConversationRepositorySQL";
import { whatsappConversationServiceFactory } from "../repositories/whatsapp/whatsappConversationServiceFactory";
import { PaymentService, paymentServiceFactory } from "../repositories/payment/paymentServiceFactory";
import { PaymentRepositorySQL } from "../repositories/payment/PaymentRepositorySQL";
import { MercadoPagoProvider } from "./payment/MercadoPagoProvider";

export type ServiceLocator = {
    userService: IUserRepository
    fieldTypeService: IFieldTypeRepository
    fieldTypeDurationPriceService: IFieldTypeDurationPriceRepository
    fieldService: IFieldRepository
    availabilityService: IAvailabilityRepository
    reservationService: IReservationRepository
    pricingRuleService: IPricingRuleRepository
  whatsappConversationService: IWhatsAppConversationRepository
  paymentService: PaymentService
}

export function createServiceLocator(dbClient: any, kind: 'pg' | 'mongo'): ServiceLocator {
  if (kind === 'pg') {
    const userRepo = new UserRepositorySQL(dbClient);
    const fieldTypeRepo = new FieldTypeRepositorySQL(dbClient)
    const fieldTypeDurationPriceRepo = new FieldTypeDurationPriceRepositorySQL(dbClient);
    const fieldRepo = new FieldRepositorySQL(dbClient);
    const availabilityRepo = new AvailabilityRepositorySQL(dbClient);
    const reservationRepo = new ReservationRepositorySQL(dbClient);
    const pricingRuleRepo = new PricingRuleRepositorySQL(dbClient);
    const whatsappConversationRepo = new WhatsAppConversationRepositorySQL(dbClient);
    const paymentRepo = new PaymentRepositorySQL(dbClient);
    const paymentProvider = new MercadoPagoProvider();

    return {
      userService: userServiceFactory(userRepo),
      fieldTypeService: fieldTypeServiceFactory(fieldTypeRepo),
      fieldTypeDurationPriceService: fieldTypeDurationPriceServiceFactory(fieldTypeDurationPriceRepo),
      fieldService: fieldServiceFactory(fieldRepo),
      availabilityService: availabilityServiceFactory(availabilityRepo),
      reservationService: reservationServiceFactory(reservationRepo),
      pricingRuleService: pricingRuleServiceFactory(pricingRuleRepo),
      whatsappConversationService: whatsappConversationServiceFactory(whatsappConversationRepo),
      paymentService: paymentServiceFactory(paymentRepo, paymentProvider)
    };
  } else{
    throw new Error('Unsupported database kind')
  }
}