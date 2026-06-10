import { requireAdmin, requireRoles } from '../../../middlewares/authorize';
import { RoleEnum } from '../../../domain/models/models';

// Minimal Express req/res/next mocks
function createMockReqResNext(user?: any) {
  const req = { user } as any;
  const res = {
    statusCode: 200,
    body: null as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
  } as any;
  const next = jest.fn();

  return { req, res, next };
}

describe('Authorization middleware', () => {
  describe('requireAdmin', () => {
    it('rejects a BASIC role user with 403', () => {
      const { req, res, next } = createMockReqResNext({ role_id: RoleEnum.BASIC });

      requireAdmin(req, res, next);

      expect(res.statusCode).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden' });
      expect(next).not.toHaveBeenCalled();
    });

    it('allows an ADMIN role user', () => {
      const { req, res, next } = createMockReqResNext({ role_id: RoleEnum.ADMIN });

      requireAdmin(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.statusCode).toBe(200); // unchanged
    });

    it('rejects unauthenticated request with 401', () => {
      const { req, res, next } = createMockReqResNext(undefined);

      requireAdmin(req, res, next);

      expect(res.statusCode).toBe(401);
      expect(res.body).toEqual({ error: 'Authentication required' });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('requireRoles', () => {
    it('allows a user with any of the specified roles', () => {
      const middleware = requireRoles(RoleEnum.BASIC, RoleEnum.ADMIN);
      const { req, res, next } = createMockReqResNext({ role_id: RoleEnum.BASIC });

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });

    it('rejects a user whose role is not in the allowed list', () => {
      const middleware = requireRoles(RoleEnum.ADMIN);
      const { req, res, next } = createMockReqResNext({ role_id: RoleEnum.BASIC });

      middleware(req, res, next);

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
