import { randomUUID } from 'node:crypto';
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from '../src/auth/tokens/auth-cookies.js';
import { TokenService } from '../src/auth/tokens/token.service.js';
import { UserStatus } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetDatabase } from './utils/reset-database.js';

interface ParsedCookie {
  name: string;
  value: string;
  attributes: Record<string, string | true>;
}

const parseSetCookie = (header: string): ParsedCookie => {
  const [pair, ...rest] = header.split(';').map((part) => part.trim());
  const eq = pair.indexOf('=');
  const attributes: Record<string, string | true> = {};
  for (const attr of rest) {
    const i = attr.indexOf('=');
    if (i === -1) attributes[attr.toLowerCase()] = true;
    else attributes[attr.slice(0, i).toLowerCase()] = attr.slice(i + 1);
  }
  return {
    name: pair.slice(0, eq),
    value: decodeURIComponent(pair.slice(eq + 1)),
    attributes,
  };
};

const setCookies = (res: request.Response): string[] => {
  const header = res.headers['set-cookie'] as string[] | string | undefined;
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [header];
};

describe('POST /auth/login (e2e)', () => {
  const password = 'Passw0rd!';

  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tokenService: TokenService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    await app.init();

    prisma = app.get(PrismaService);
    tokenService = app.get(TokenService);
    await resetDatabase(prisma);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  const seedUser = async (status: UserStatus = 'active') => {
    const email = `login-${randomUUID()}@login.test`;
    const user = await prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(password, 4), status },
    });
    return { ...user, email };
  };

  const login = (body: object) =>
    request(app.getHttpServer()).post('/auth/login').send(body);

  describe('success', () => {
    it('responds 204 with an empty body', async () => {
      const user = await seedUser();

      const res = await login({ email: user.email, password });

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
    });

    it('sets exactly the access and refresh cookies', async () => {
      const user = await seedUser();

      const res = await login({ email: user.email, password });

      const names = setCookies(res).map((h) => parseSetCookie(h).name);
      expect(names.sort()).toEqual(
        [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE].sort(),
      );
    });

    it.each([
      ['access', ACCESS_TOKEN_COOKIE, '900'],
      ['refresh', REFRESH_TOKEN_COOKIE, '2592000'],
    ])(
      '%s cookie has HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=%s, no Domain/Expires',
      async (_kind, name, maxAge) => {
        const user = await seedUser();

        const res = await login({ email: user.email, password });

        const cookie = setCookies(res)
          .map(parseSetCookie)
          .find((c) => c.name === name);
        expect(cookie?.attributes).toEqual({
          httponly: true,
          secure: true,
          samesite: 'Strict',
          path: '/',
          'max-age': maxAge,
        });
      },
    );

    it('cookie values are tokens of the right type for this user', async () => {
      const user = await seedUser();

      const res = await login({ email: user.email, password });

      const cookies = Object.fromEntries(
        setCookies(res)
          .map(parseSetCookie)
          .map((c) => [c.name, c.value]),
      );
      const access = await tokenService.verifyAccessToken(
        cookies[ACCESS_TOKEN_COOKIE],
      );
      const refresh = await tokenService.verifyRefreshToken(
        cookies[REFRESH_TOKEN_COOKIE],
      );
      expect(access.sub).toBe(user.id);
      expect(refresh.sub).toBe(user.id);
    });

    it('normalizes email (case, surrounding spaces)', async () => {
      const user = await seedUser();

      const res = await login({
        email: `  ${user.email.toUpperCase()}  `,
        password,
      });

      expect(res.status).toBe(204);
      expect(setCookies(res)).toHaveLength(2);
    });
  });

  describe('cookie names', () => {
    it.each([ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE])(
      '%s uses the __Host- prefix',
      (name) => {
        expect(name).toMatch(/^__Host-/);
      },
    );
  });

  describe('failures set no cookies', () => {
    const expectInvalidCredentials = (res: request.Response) => {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        statusCode: 401,
        code: 'invalid_credentials',
        message: 'Invalid email or password',
      });
      expect(setCookies(res)).toEqual([]);
    };

    it('unknown email → 401', async () => {
      const res = await login({ email: 'nobody@login.test', password });

      expectInvalidCredentials(res);
    });

    it('wrong password → 401', async () => {
      const user = await seedUser();

      const res = await login({ email: user.email, password: 'wrong' });

      expectInvalidCredentials(res);
    });

    it('password is not trimmed: correct password with spaces → 401', async () => {
      const user = await seedUser();

      const res = await login({ email: user.email, password: ` ${password} ` });

      expectInvalidCredentials(res);
    });

    it('pending user with correct password → 401', async () => {
      const user = await seedUser('pending');

      const res = await login({ email: user.email, password });

      expectInvalidCredentials(res);
    });

    it('invalid body → 400', async () => {
      const res = await login({ email: 'not-an-email', password });

      expect(res.status).toBe(400);
      expect(setCookies(res)).toEqual([]);
    });

    it('signPair failure → 503', async () => {
      const user = await seedUser();
      vi.spyOn(tokenService, 'signPair').mockRejectedValue(
        new ServiceUnavailableException(),
      );

      const res = await login({ email: user.email, password });

      expect(res.status).toBe(503);
      expect(setCookies(res)).toEqual([]);
    });

    it('refresh signing fails after access succeeded → 503', async () => {
      const user = await seedUser();
      const jwt = app.get(JwtService);
      const realSign = jwt.signAsync.bind(jwt);
      vi.spyOn(jwt, 'signAsync').mockImplementation(((payload, options) =>
        (payload as { typ?: string }).typ === 'refresh'
          ? Promise.reject(new Error('sign failed'))
          : realSign(payload as object, options)) as JwtService['signAsync']);

      const res = await login({ email: user.email, password });

      expect(res.status).toBe(503);
      expect(setCookies(res)).toEqual([]);
    });
  });
});
