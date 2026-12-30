import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import {
  INestApplication,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { MockInstance } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { LOGIN_HMAC } from '../src/auth/confirmation/confirmation-secret.providers.js';
import { ConfirmationSecretService } from '../src/auth/confirmation/confirmation-secret.service.js';
import { LoginChallengesRepository } from '../src/auth/login/login-challenges.repository.js';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from '../src/auth/tokens/auth-cookies.js';
import { confirmLoginSchema } from '../src/auth/dto/confirm-login.dto.js';
import {
  type TokenPayload,
  TokenService,
} from '../src/auth/tokens/token.service.js';
import {
  ConfirmationMethod,
  UserStatus,
} from '../src/generated/prisma/enums.js';
import { MailerService } from '../src/mailer/mailer.service.js';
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

  // inspect, not JSON.stringify: the latter turns an Error into {} and hides a leak
  const captureLogs = () => {
    const lines: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(
        (...args: unknown[]) => {
          lines.push(inspect(args, { depth: null }));
        },
      );
    }
    return () => lines.join('\n');
  };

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
      ['access', '/', '900', ACCESS_TOKEN_COOKIE],
      ['refresh', '/auth/refresh', '2592000', REFRESH_TOKEN_COOKIE],
    ])(
      '%s cookie has HttpOnly; Secure; SameSite=Strict; Path=%s; Max-Age=%s, no Domain/Expires',
      async (_kind, path, maxAge, name) => {
        const user = await seedUser();

        const res = await login({ email: user.email, password });

        const cookie = setCookies(res)
          .map(parseSetCookie)
          .find((c) => c.name === name);
        expect(cookie?.attributes).toEqual({
          httponly: true,
          secure: true,
          samesite: 'Strict',
          path,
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

  it('cookie names match the spec', () => {
    expect(ACCESS_TOKEN_COOKIE).toBe('access_token');
    expect(REFRESH_TOKEN_COOKIE).toBe('refresh_token');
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

    it('a rejected login logs neither the email nor the password', async () => {
      const user = await seedUser();
      const wrongPassword = 'Wr0ng-secret!';
      const logs = captureLogs();

      await login({ email: user.email, password: wrongPassword });
      await login({ email: 'nobody@login.test', password: wrongPassword });

      expect(logs()).toContain('invalid_password');
      expect(logs()).toContain('user_not_found');
      expect(logs()).not.toContain(user.email);
      expect(logs()).not.toContain('nobody@login.test');
      expect(logs()).not.toContain(wrongPassword);
      expect(logs()).not.toContain(user.passwordHash);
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
      vi.spyOn(jwt, 'signAsync').mockImplementation(((
        payload: Pick<TokenPayload, 'token_use'>,
        options?: JwtSignOptions,
      ) =>
        payload.token_use === 'refresh'
          ? Promise.reject(new Error('sign failed'))
          : realSign(payload, options)) as JwtService['signAsync']);
      const logs = captureLogs();

      const res = await login({ email: user.email, password });

      expect(res.status).toBe(503);
      expect(setCookies(res)).toEqual([]);
      expect(logs()).toContain('token.sign_failed');
      expect(logs()).not.toMatch(/eyJ[\w-]+\./); // JWT prefix
      expect(logs()).not.toContain(user.email);
    });
  });

  describe('confirmation enabled', () => {
    let sendSpy: MockInstance<MailerService['send']>;

    beforeEach(() => {
      sendSpy = vi.spyOn(app.get(MailerService), 'send').mockResolvedValue();
    });

    const enableConfirmation = (method: ConfirmationMethod) => {
      const overrides: Record<string, unknown> = {
        LOGIN_EMAIL_CONFIRMATION_ENABLED: true,
        LOGIN_EMAIL_CONFIRMATION_METHOD: method,
      };
      const config = app.get(ConfigService);
      const realGet = config.get.bind(config) as (
        key: string,
        options?: unknown,
      ) => unknown;
      vi.spyOn(config, 'get').mockImplementation(
        (key: string, options?: unknown) =>
          key in overrides ? overrides[key] : realGet(key, options),
      );
    };

    const secretFromMail = (method: ConfirmationMethod): string => {
      const text = sendSpy.mock.calls[0]?.[0].text ?? '';
      const pattern =
        method === 'otp' ? /\b(\d{6})\b/ : /#token=[\w-]+\.([\w-]+)/;
      const secret = pattern.exec(text)?.[1];
      if (!secret) throw new Error('no secret in the email');
      return secret;
    };

    it('the emailed link carries a token the confirm schema accepts', async () => {
      enableConfirmation('magic_link');
      const user = await seedUser();

      await login({ email: user.email, password });

      const text = sendSpy.mock.calls[0]?.[0].text ?? '';
      const link = new URL(/http\S+/.exec(text)?.[0] ?? '');
      const token = new URLSearchParams(link.hash.slice(1)).get('token');
      const attempt = await prisma.loginChallenge.findFirstOrThrow();
      expect(confirmLoginSchema.parse({ token })).toEqual({
        method: 'magic_link',
        attemptId: attempt.id,
        secret: secretFromMail('magic_link'),
      });
    });

    describe.each<ConfirmationMethod>(['otp', 'magic_link'])('%s', (method) => {
      beforeEach(() => enableConfirmation(method));

      it('responds 202 with the stored attempt and sets no cookies', async () => {
        const user = await seedUser();

        const res = await login({ email: user.email, password });

        const attempts = await prisma.loginChallenge.findMany();
        expect(attempts).toHaveLength(1);
        expect(attempts[0]).toMatchObject({
          userId: user.id,
          method,
          closedAt: null,
        });
        expect(res.status).toBe(202);
        // exact match: neither the secret nor its hash may appear in the body
        expect(res.body).toEqual({
          confirmationRequired: true,
          method,
          attemptId: attempts[0].id,
          expiresInSeconds: 600,
          resendAfterSeconds: 60,
        });
        expect(setCookies(res)).toEqual([]);
      });

      it('emails the user the secret whose hash is stored', async () => {
        const user = await seedUser();

        await login({ email: user.email, password });

        expect(sendSpy).toHaveBeenCalledTimes(1);
        expect(sendSpy.mock.calls[0]?.[0].to).toBe(user.email);
        const secret = secretFromMail(method);
        const secrets = app.get<ConfirmationSecretService>(LOGIN_HMAC);
        const attempt = await prisma.loginChallenge.findFirstOrThrow();
        expect(attempt.secretHash).toBe(
          method === 'otp'
            ? secrets.hashOtp(attempt.id, secret)
            : secrets.hashToken(secret),
        );
      });

      it('SMTP failure → 503 with attemptId, the attempt stays open', async () => {
        const user = await seedUser();
        sendSpy.mockRejectedValue(new Error('smtp down'));

        const res = await login({ email: user.email, password });

        const attempts = await prisma.loginChallenge.findMany();
        expect(attempts).toHaveLength(1);
        expect(attempts[0].closedAt).toBeNull();
        expect(res.status).toBe(503);
        expect(res.body).toEqual({
          statusCode: 503,
          code: 'login_mail_failed',
          confirmationRequired: true,
          method,
          attemptId: attempts[0].id,
          retryAfterSeconds: 60,
          message: 'Sign-in email could not be sent',
        });
        expect(setCookies(res)).toEqual([]);
      });

      it.each([
        ['a sent email', false, 'login.email_sent'],
        ['an SMTP failure', true, 'login.email_failed'],
      ])(
        '%s leaks no email, password or secret to logs',
        async (_case, smtpFails, event) => {
          const user = await seedUser();
          const logs = captureLogs();
          if (smtpFails) {
            // a real SMTP error may quote the address and the message
            sendSpy.mockImplementation((mail) =>
              Promise.reject(new Error(`rejected: ${mail.to} ${mail.text}`)),
            );
          }

          await login({ email: user.email, password });

          const attempt = await prisma.loginChallenge.findFirstOrThrow();
          expect(logs()).toContain(event);
          expect(logs()).not.toContain(user.email);
          expect(logs()).not.toContain(password);
          expect(logs()).not.toContain(user.passwordHash);
          expect(logs()).not.toContain(attempt.secretHash);
          expect(logs()).not.toContain(secretFromMail(method));
        },
      );
    });

    it('a rejected DB query → 503, its arguments do not reach the logs', async () => {
      enableConfirmation('otp');
      const user = await seedUser();
      const repository = app.get(LoginChallengesRepository);
      const realCreate = repository.create.bind(repository);
      // Prisma prints all query arguments when one of them is invalid
      const createSpy = vi
        .spyOn(repository, 'create')
        .mockImplementation((data) =>
          realCreate({ ...data, method: 'invalid' as ConfirmationMethod }),
        );
      const logs = captureLogs();

      const res = await login({ email: user.email, password });

      expect(res.status).toBe(503);
      expect(sendSpy).not.toHaveBeenCalled();
      expect(logs()).toContain('login.challenge_failed');
      expect(logs()).toContain('PrismaClientValidationError');
      expect(logs()).not.toContain(createSpy.mock.calls[0][0].secretHash);
    });

    it.each([
      ['a sent email', false],
      ['an SMTP failure', true],
    ])(
      'repeated login after %s → 429, no new attempt or email',
      async (_case, smtpFails) => {
        enableConfirmation('otp');
        const user = await seedUser();
        if (smtpFails) sendSpy.mockRejectedValueOnce(new Error('smtp down'));
        const first = await login({ email: user.email, password });
        expect(first.status).toBe(smtpFails ? 503 : 202);
        const before = await prisma.loginChallenge.findMany();

        const res = await login({ email: user.email, password });

        expect(res.status).toBe(429);
        const { retryAfterSeconds } = res.body as { retryAfterSeconds: number };
        expect(retryAfterSeconds).toBeGreaterThan(0);
        expect(retryAfterSeconds).toBeLessThanOrEqual(60);
        expect(res.body).toEqual({
          statusCode: 429,
          code: 'login_cooldown',
          retryAfterSeconds,
          message: `Please wait ${retryAfterSeconds} seconds before trying again`,
        });
        expect(setCookies(res)).toEqual([]);
        expect(await prisma.loginChallenge.findMany()).toEqual(before);
        expect(sendSpy).toHaveBeenCalledTimes(1);
      },
    );
  });
});
