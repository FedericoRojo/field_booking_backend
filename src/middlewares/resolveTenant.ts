import { Request, Response, NextFunction } from 'express';

export function resolveTenant(req: Request, res: Response, next: NextFunction) {
  const host = req.hostname;            
  const [subdomain] = host.split('.');  
  res.locals.tenant = subdomain.replace(/-/g, '_');  
  next();
}