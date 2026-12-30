import type { CookieSerializeOptions } from '@nestjs/common';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from './token.constants.js';

export const ACCESS_TOKEN_COOKIE = 'access_token';
export const REFRESH_TOKEN_COOKIE = 'refresh_token';

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
} as const satisfies CookieSerializeOptions;

export const ACCESS_TOKEN_COOKIE_OPTIONS: CookieSerializeOptions = {
  ...BASE_COOKIE_OPTIONS,
  maxAge: ACCESS_TOKEN_TTL_SECONDS,
};

export const REFRESH_TOKEN_COOKIE_OPTIONS: CookieSerializeOptions = {
  ...BASE_COOKIE_OPTIONS,
  maxAge: REFRESH_TOKEN_TTL_SECONDS,
  path: '/auth/refresh',
};
