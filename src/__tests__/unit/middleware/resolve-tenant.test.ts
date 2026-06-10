import { Request, Response, NextFunction } from 'express';

function createMockReqResNext(hostname: string) {
  const req = { hostname } as any;
  const res = {
    statusCode: 200,
    body: null as any,
    locals: {},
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

describe('resolveTenant middleware', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules(); // clears cache so env vars are re-read
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('resolves tenant from subdomain', async () => {
    // We do not set TENANT_HOST_MAP, so it falls back to extractTenantFromHost
    const { resolveTenant } = await import('../../../middlewares/resolveTenant');
    const { req, res, next } = createMockReqResNext('tenant1.example.com');

    resolveTenant(req, res, next);

    expect(res.locals.tenant).toBe('tenant1');
    expect(res.locals.tenantResolutionSource).toBe('host');
    expect(next).toHaveBeenCalled();
  });

  it('resolves localhost using DEFAULT_TENANT', async () => {
    process.env.DEFAULT_TENANT = 'local_tenant';
    const { resolveTenant } = await import('../../../middlewares/resolveTenant');
    const { req, res, next } = createMockReqResNext('localhost');

    resolveTenant(req, res, next);

    expect(res.locals.tenant).toBe('local_tenant');
    expect(next).toHaveBeenCalled();
  });

  it('returns 400 when host is localhost but DEFAULT_TENANT is not set', async () => {
    delete process.env.DEFAULT_TENANT;
    const { resolveTenant } = await import('../../../middlewares/resolveTenant');
    const { req, res, next } = createMockReqResNext('localhost');

    resolveTenant(req, res, next);

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/Tenant resolution failed/);
    expect(next).not.toHaveBeenCalled();
  });

  it('resolves using TENANT_HOST_MAP if defined', async () => {
    process.env.TENANT_HOST_MAP = 'custom.domain.com=custom_tenant';
    const { resolveTenant } = await import('../../../middlewares/resolveTenant');
    const { req, res, next } = createMockReqResNext('custom.domain.com');

    resolveTenant(req, res, next);

    expect(res.locals.tenant).toBe('custom_tenant');
    expect(next).toHaveBeenCalled();
  });

  it('normalizes hyphens to underscores in subdomains', async () => {
    const { resolveTenant } = await import('../../../middlewares/resolveTenant');
    const { req, res, next } = createMockReqResNext('my-tenant.example.com');

    resolveTenant(req, res, next);

    expect(res.locals.tenant).toBe('my_tenant');
    expect(next).toHaveBeenCalled();
  });

  it('returns 400 if tenant name is invalid', async () => {
    const { resolveTenant } = await import('../../../middlewares/resolveTenant');
    // Subdomain with invalid chars (e.g. spaces not possible in real hostname, but we mock it)
    const { req, res, next } = createMockReqResNext('invalid@tenant.example.com');

    resolveTenant(req, res, next);

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/Invalid tenant format/);
    expect(next).not.toHaveBeenCalled();
  });
});
