import {
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { MockInstance } from 'vitest';
import { Env } from '../../config/env.schema.js';
import { TokenPayload, TokenService } from './token.service.js';

describe('TokenService', () => {
  const userId = 'user-uuid';
  const env = {
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    JWT_ISSUER: 'test-issuer',
    JWT_AUDIENCE: 'test-audience',
  };

  let jwtService: JwtService;
  let service: TokenService;
  let warnSpy: MockInstance<Logger['warn']>;
  let errorSpy: MockInstance<Logger['error']>;

  beforeEach(() => {
    warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    jwtService = new JwtService({});
    const config = { get: (key: keyof typeof env) => env[key] };
    service = new TokenService(
      jwtService,
      config as unknown as ConfigService<Env, true>,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('signPair', () => {
    it.each([
      ['access', 'accessToken', 900],
      ['refresh', 'refreshToken', 2_592_000],
    ] as const)(
      '%s token: %s has only the expected claims and lives %i seconds',
      async (token_use, key, ttl) => {
        const pair = await service.signPair(userId);
        const payload = jwtService.decode<TokenPayload>(pair[key]);

        expect(payload).toEqual({
          sub: userId,
          token_use,
          iss: env.JWT_ISSUER,
          aud: env.JWT_AUDIENCE,
          iat: expect.any(Number),
          exp: payload.iat + ttl,
        });
      },
    );

    it('responds 503 and logs the cause when signing fails', async () => {
      const cause = new Error('sign failed');
      vi.spyOn(jwtService, 'signAsync').mockRejectedValue(cause);

      await expect(service.signPair(userId)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(errorSpy).toHaveBeenCalledExactlyOnceWith({
        event: 'token.sign_failed',
        userId,
        err: cause,
      });
    });
  });

  describe.each([
    {
      method: 'verifyAccessToken',
      token_use: 'access',
      otherTokenUse: 'refresh',
      key: 'accessToken',
      otherKey: 'refreshToken',
      secret: env.JWT_ACCESS_SECRET,
      otherSecret: env.JWT_REFRESH_SECRET,
      ttlSeconds: 900,
    },
    {
      method: 'verifyRefreshToken',
      token_use: 'refresh',
      otherTokenUse: 'access',
      key: 'refreshToken',
      otherKey: 'accessToken',
      secret: env.JWT_REFRESH_SECRET,
      otherSecret: env.JWT_ACCESS_SECRET,
      ttlSeconds: 2_592_000,
    },
  ] as const)(
    '$method',
    ({
      method,
      token_use,
      otherTokenUse,
      key,
      otherKey,
      secret,
      otherSecret,
      ttlSeconds,
    }) => {
      const forge = (
        options: JwtSignOptions = {},
        claims: { token_use?: string } = { token_use },
      ) =>
        jwtService.signAsync(
          { sub: userId, ...claims },
          {
            secret,
            issuer: env.JWT_ISSUER,
            audience: env.JWT_AUDIENCE,
            expiresIn: 60,
            algorithm: 'HS256',
            ...options,
          },
        );

      const expectRejected = async (token: string) => {
        await expect(service[method](token)).rejects.toThrow(
          UnauthorizedException,
        );
        expect(warnSpy).toHaveBeenCalledExactlyOnceWith({
          event: 'token.verify_failed',
          type: token_use,
          err: expect.any(Error),
        });
      };

      it('accepts its own token from signPair', async () => {
        const pair = await service.signPair(userId);

        await expect(service[method](pair[key])).resolves.toMatchObject({
          sub: userId,
          token_use,
        });
        expect(warnSpy).not.toHaveBeenCalled();
      });

      it('accepts an untouched forged token (baseline for the cases below)', async () => {
        await expect(service[method](await forge())).resolves.toMatchObject({
          sub: userId,
          token_use,
        });
      });

      it('rejects the other token of the pair', async () => {
        const pair = await service.signPair(userId);
        await expectRejected(pair[otherKey]);
      });

      it('rejects a token signed with the other secret', async () => {
        await expectRejected(await forge({ secret: otherSecret }));
      });

      it('rejects a wrong token_use despite a valid signature', async () => {
        await expectRejected(await forge({}, { token_use: otherTokenUse }));
      });

      it('rejects a missing token_use', async () => {
        await expectRejected(await forge({}, {}));
      });

      it('rejects a wrong audience', async () => {
        await expectRejected(await forge({ audience: 'other-audience' }));
      });

      it('rejects a wrong issuer', async () => {
        await expectRejected(await forge({ issuer: 'other-issuer' }));
      });

      it('rejects an algorithm other than HS256', async () => {
        await expectRejected(await forge({ algorithm: 'HS512' }));
      });

      it('accepts a token just before expiry and rejects it at expiry', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const start = new Date('2026-01-01T00:00:00Z').getTime();
        vi.setSystemTime(start);
        const token = (await service.signPair(userId))[key];

        vi.setSystemTime(start + (ttlSeconds - 1) * 1000);
        await expect(service[method](token)).resolves.toMatchObject({
          token_use,
        });

        vi.setSystemTime(start + ttlSeconds * 1000);
        await expectRejected(token);
      });

      it.each(['', 'not-a-jwt'])(
        'rejects malformed token "%s"',
        async (token) => {
          await expectRejected(token);
        },
      );
    },
  );
});
