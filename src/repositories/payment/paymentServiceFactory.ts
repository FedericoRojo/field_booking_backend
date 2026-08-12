import { IPaymentRepository } from "../../domain/payment/PaymentRepository";
import { IPaymentProvider } from "../../domain/payment/IPaymentProvider";

export interface PaymentService {
  paymentRepo: IPaymentRepository;
  /** Null when the tenant has no payment gateway active — online payments are then rejected. */
  paymentProvider: IPaymentProvider | null;
}

export function paymentServiceFactory(
  paymentRepo: IPaymentRepository,
  paymentProvider: IPaymentProvider | null,
): PaymentService {
  return {
    paymentRepo,
    paymentProvider
  };
}
