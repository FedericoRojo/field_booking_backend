import 'express-serve-static-core'; 
import { ServiceLocator } from '../../infrastructure/serviceLocator';

declare module 'express-serve-static-core' {
  interface Request {
    rawBody?: Buffer;
  }

  interface Response {
    locals: {
      tenant: string;
      tenantResolutionSource?: 'host' | 'whatsapp_phone_number';
      whatsappPhoneNumberId?: string;
      dbClient: any;
      services: ServiceLocator
    }
  }
}