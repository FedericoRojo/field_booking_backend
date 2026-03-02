import 'express-serve-static-core'; 
import { ServiceLocator } from '../../infrastructure/serviceLocator';

declare module 'express-serve-static-core' {
  interface Response {
    locals: {
      tenant: string;
      dbClient: any;
      services: ServiceLocator
    }
  }
}