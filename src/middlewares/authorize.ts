import { RequestHandler } from 'express';
import { RoleEnum } from '../domain/models/models';

export const requireRoles = (...allowedRoles: RoleEnum[]): RequestHandler => {
  return (req, res, next) => {
    const user = req.user as { role_id?: RoleEnum } | undefined;

    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (!user.role_id || !allowedRoles.includes(user.role_id)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    next();
  };
};

export const requireAdmin = requireRoles(RoleEnum.ADMIN);