import { IPaymentRepository } from "../../domain/payment/PaymentRepository";
import { IPaymentProvider } from "../../domain/payment/IPaymentProvider";

export interface PaymentService {
  paymentRepo: IPaymentRepository;
  paymentProvider: IPaymentProvider;
}

export function paymentServiceFactory(paymentRepo: IPaymentRepository, paymentProvider: IPaymentProvider): PaymentService {
  return {
    paymentRepo,
    paymentProvider
  };
}
