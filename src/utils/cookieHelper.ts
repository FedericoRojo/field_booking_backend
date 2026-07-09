import { Response } from 'express';

const COOKIE_NAME = 'auth_token';
const isProduction = process.env.NODE_ENV === 'production';

export function setAuthCookie(res: Response, rawToken: string): void {
  const token = rawToken.replace(/^Bearer\s+/i, '');
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    maxAge: 24 * 60 * 60 * 1000, // 1 day (matches JWT expiry)
    path: '/',
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    path: '/',
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
  });
}

