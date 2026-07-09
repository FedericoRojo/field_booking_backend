import { Response } from 'express';

const COOKIE_NAME = 'auth_token';

export function setAuthCookie(res: Response, rawToken: string): void {
  const token = rawToken.replace(/^Bearer\s+/i, '');
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: 24 * 60 * 60 * 1000, // 1 day (matches JWT expiry)
    path: '/',
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    path: '/',
    secure: true,
    sameSite: 'none',
  });
}

