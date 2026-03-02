import { RequestHandler } from 'express';

export const resolveTenant:RequestHandler = (req, res, next) => {
  const host = req.hostname;            
  const [subdomain] = host.split('.');  
  res.locals.tenant = subdomain.replace(/-/g, '_');  
  next();
}