import { signOAuthState, verifyOAuthState } from '../../../utils/oauthState';

describe('OAuth state signing', () => {
  beforeAll(() => {
    // 32 bytes (64 hex chars), same requirement as utils/crypto.ts
    process.env.ENCRYPTION_KEY = 'a'.repeat(64);
  });

  it('round-trips a valid state back to the tenant name', () => {
    const state = signOAuthState('mi_club');
    expect(verifyOAuthState(state)).toBe('mi_club');
  });

  it('rejects a state whose tenant was tampered with', () => {
    const state = signOAuthState('mi_club');
    const decoded = Buffer.from(state, 'base64url').toString('utf8');
    const tampered = Buffer.from(decoded.replace('mi_club', 'otro_club'), 'utf8').toString('base64url');
    expect(verifyOAuthState(tampered)).toBeNull();
  });

  it('rejects an expired state', () => {
    const state = signOAuthState('mi_club');
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000); // past the 10-min TTL
    try {
      expect(verifyOAuthState(state)).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('rejects garbage input', () => {
    expect(verifyOAuthState('')).toBeNull();
    expect(verifyOAuthState('not-a-state')).toBeNull();
    expect(verifyOAuthState(Buffer.from('a:b', 'utf8').toString('base64url'))).toBeNull();
  });

  it('rejects a state signed with a different key', () => {
    const state = signOAuthState('mi_club');
    const originalKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = 'b'.repeat(64);
    try {
      expect(verifyOAuthState(state)).toBeNull();
    } finally {
      process.env.ENCRYPTION_KEY = originalKey;
    }
  });
});
