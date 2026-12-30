import {
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import { Mock, MockInstance } from 'vitest';
import {
  ConfirmationMethod,
  LoginChallenge,
  Prisma,
} from '../../generated/prisma/client.js';
import { ConfirmationSecretService } from '../confirmation/confirmation-secret.service.js';
import { LOGIN_HMAC } from '../confirmation/confirmation-secret.providers.js';
import { MailerService } from '../../mailer/mailer.service.js';
import { LoginChallengesRepository } from './login-challenges.repository.js';
import { LoginChallengesService } from './login-challenges.service.js';
import {
  INVALID_CREDENTIALS_CODE,
  InvalidCredentialsException,
  LOGIN_COOLDOWN_CODE,
  LOGIN_MAIL_FAILED_CODE,
  LoginChallengeMailFailedException,
  LoginCooldownException,
} from './login.errors.js';

describe('LoginChallengesService', () => {
  const userId = 'user-uuid';
  const now = new Date('2026-12-15T12:00:00.000Z');
  const secondsAgo = (s: number) => new Date(now.getTime() - s * 1000);
  const confirmUrl = 'http://localhost:5173/confirm-login';
  const secrets = new ConfirmationSecretService('login-test-hmac-key');

  let service: LoginChallengesService;
  let method: ConfirmationMethod;
  let repo: {
    findActiveByUserId: Mock<LoginChallengesRepository['findActiveByUserId']>;
    lockUserForUpdate: Mock<LoginChallengesRepository['lockUserForUpdate']>;
    lockActiveByUserId: Mock<LoginChallengesRepository['lockActiveByUserId']>;
    close: Mock<LoginChallengesRepository['close']>;
    create: Mock<LoginChallengesRepository['create']>;
  };
  let mailer: { send: Mock<MailerService['send']> };
  let transactionHost: { withTransaction: Mock };

  const activeChallenge = (issuedAt: Date): LoginChallenge => ({
    id: 'prev-attempt',
    userId,
    method: 'otp',
    secretHash: 'a'.repeat(64),
    issuedAt,
    attempts: 0,
    closedAt: null,
    closeReason: null,
    createdAt: issuedAt,
  });

  const catchError = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
      await promise;
    } catch (err) {
      return err;
    }
    throw new Error('expected promise to reject');
  };

  beforeEach(async () => {
    method = 'otp';
    repo = {
      findActiveByUserId: vi.fn().mockResolvedValue(null),
      lockUserForUpdate: vi
        .fn()
        .mockResolvedValue({ id: userId, status: 'active' }),
      lockActiveByUserId: vi.fn().mockResolvedValue(null),
      close: vi.fn().mockResolvedValue(true),
      create: vi.fn(async (data) => ({
        ...activeChallenge(data.issuedAt),
        ...data,
      })),
    };
    mailer = { send: vi.fn().mockResolvedValue(undefined) };
    transactionHost = {
      withTransaction: vi.fn((fn: () => Promise<unknown>) => fn()),
    };
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const moduleRef = await Test.createTestingModule({
      providers: [
        LoginChallengesService,
        { provide: LoginChallengesRepository, useValue: repo },
        { provide: TransactionHost, useValue: transactionHost },
        { provide: MailerService, useValue: mailer },
        { provide: LOGIN_HMAC, useValue: secrets },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              ({
                LOGIN_EMAIL_CONFIRMATION_METHOD: method,
                LOGIN_CONFIRM_URL: confirmUrl,
                REGISTRATION_CONFIRM_URL: 'http://localhost:5173/confirm-email',
              })[key],
          },
        },
      ],
    }).compile();

    service = moduleRef.get(LoginChallengesService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('precheck (no transaction)', () => {
    it('active challenge issued 59s ago → 429 retryAfter 1, no tx, no create', async () => {
      repo.findActiveByUserId.mockResolvedValue(
        activeChallenge(secondsAgo(59)),
      );

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(LoginCooldownException);
      const body = (err as LoginCooldownException).getResponse();
      expect(body).toMatchObject({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: LOGIN_COOLDOWN_CODE,
        retryAfterSeconds: 1,
      });
      expect(transactionHost.withTransaction).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('active challenge issued 0.5s ago → retryAfter rounds up to 60', async () => {
      repo.findActiveByUserId.mockResolvedValue(
        activeChallenge(new Date(now.getTime() - 500)),
      );

      const err = await catchError(service.start(userId, now));

      expect((err as LoginCooldownException).getResponse()).toMatchObject({
        retryAfterSeconds: 60,
      });
    });

    it('challenge issued 5ms after now → retryAfter is still 60', async () => {
      repo.findActiveByUserId.mockResolvedValue(
        activeChallenge(new Date(now.getTime() + 5)),
      );

      const err = await catchError(service.start(userId, now));

      expect((err as LoginCooldownException).getResponse()).toMatchObject({
        retryAfterSeconds: 60,
      });
    });

    it('active challenge issued exactly 60s ago → passes, goes to tx', async () => {
      repo.findActiveByUserId.mockResolvedValue(
        activeChallenge(secondsAgo(60)),
      );
      repo.lockActiveByUserId.mockResolvedValue({
        id: 'prev-attempt',
        issuedAt: secondsAgo(60),
      });

      await service.start(userId, now);

      expect(transactionHost.withTransaction).toHaveBeenCalledTimes(1);
      expect(repo.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('inside transaction', () => {
    it('user gone under lock → 401, no create', async () => {
      repo.lockUserForUpdate.mockResolvedValue(null);

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(InvalidCredentialsException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('status changed to pending under lock → 401 (not 503), no create', async () => {
      repo.lockUserForUpdate.mockResolvedValue({
        id: userId,
        status: 'pending',
      });

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(InvalidCredentialsException);
      expect((err as InvalidCredentialsException).getResponse()).toMatchObject({
        code: INVALID_CREDENTIALS_CODE,
      });
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('precheck saw nothing, but under lock a fresh challenge exists → 429, no close/create', async () => {
      repo.findActiveByUserId.mockResolvedValue(null);
      repo.lockActiveByUserId.mockResolvedValue({
        id: 'concurrent-attempt',
        issuedAt: secondsAgo(1),
      });

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(LoginCooldownException);
      expect((err as LoginCooldownException).getResponse()).toMatchObject({
        retryAfterSeconds: 59,
      });
      expect(repo.close).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('stale active challenge → closed as replaced before create', async () => {
      repo.findActiveByUserId.mockResolvedValue(
        activeChallenge(secondsAgo(120)),
      );
      repo.lockActiveByUserId.mockResolvedValue({
        id: 'prev-attempt',
        issuedAt: secondsAgo(120),
      });

      await service.start(userId, now);

      expect(repo.close).toHaveBeenCalledWith({
        attemptId: 'prev-attempt',
        closeReason: 'replaced',
        now,
      });
      expect(repo.close.mock.invocationCallOrder[0]).toBeLessThan(
        repo.create.mock.invocationCallOrder[0],
      );
    });

    it('no active challenge → no close', async () => {
      await service.start(userId, now);

      expect(repo.close).not.toHaveBeenCalled();
      expect(repo.create).toHaveBeenCalledTimes(1);
    });

    it('locks user before challenge (lock order user → challenge)', async () => {
      await service.start(userId, now);

      expect(repo.lockUserForUpdate.mock.invocationCallOrder[0]).toBeLessThan(
        repo.lockActiveByUserId.mock.invocationCallOrder[0],
      );
    });

    it('close returns false under lock → 503, no create', async () => {
      repo.lockActiveByUserId.mockResolvedValue({
        id: 'prev-attempt',
        issuedAt: secondsAgo(120),
      });
      repo.close.mockResolvedValue(false);

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(repo.create).not.toHaveBeenCalled();
    });
  });

  describe('DB failure', () => {
    it('Prisma error in create → 503, not the raw error', async () => {
      repo.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(ServiceUnavailableException);
    });

    it('error from withTransaction itself (e.g. connection lost) → 503', async () => {
      transactionHost.withTransaction.mockRejectedValue(
        new Error('ECONNRESET'),
      );

      const err = await catchError(service.start(userId, now));

      expect(err).toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('created challenge', () => {
    it('create gets issuedAt = now, userId, id = returned attemptId', async () => {
      const result = await service.start(userId, now);

      const data = repo.create.mock.calls[0][0];
      expect(data.issuedAt).toBe(now);
      expect(data.userId).toBe(userId);
      expect(data.id).toBe(result.attemptId);
      expect(result.attemptId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it('method is read from config on every call', async () => {
      method = 'otp';
      const first = await service.start(userId, now);
      method = 'magic_link';
      const second = await service.start(userId, now);

      expect(first.method).toBe('otp');
      expect(second.method).toBe('magic_link');
      expect(repo.create.mock.calls[1][0].method).toBe('magic_link');
    });

    it('stores hash, never the secret', async () => {
      const result = await service.start(userId, now);

      const data = repo.create.mock.calls[0][0];
      expect(data.secretHash).toMatch(/^[0-9a-f]{64}$/);
      expect(data.secretHash).not.toBe(result.secret);
      expect(JSON.stringify(data)).not.toContain(result.secret);
    });

    it('otp: secret is 6 digits, hash = hashOtp(attemptId, code)', async () => {
      method = 'otp';
      const result = await service.start(userId, now);

      expect(result.secret).toMatch(/^\d{6}$/);
      expect(repo.create.mock.calls[0][0].secretHash).toBe(
        secrets.hashOtp(result.attemptId, result.secret),
      );
    });

    it('magic_link: secret is a long random token, hash verifiable with LOGIN key', async () => {
      method = 'magic_link';
      const result = await service.start(userId, now);

      expect(result.secret.length).toBeGreaterThanOrEqual(43);
      expect(repo.create.mock.calls[0][0].secretHash).toBe(
        secrets.hashToken(result.secret),
      );
    });
  });

  describe('sendEmail', () => {
    const email = 'user@login.test';
    const attemptId = 'attempt-uuid';
    const cases: { method: ConfirmationMethod; secret: string }[] = [
      { method: 'otp', secret: '482913' },
      { method: 'magic_link', secret: 'magic-link-token' },
    ];
    // SMTP servers quote the recipient address in the rejection.
    const smtpError = Object.assign(
      new Error(`550 5.1.1 <${email}>: Recipient address rejected`),
      { code: 'EENVELOPE', responseCode: 550 },
    );

    let logSpy: MockInstance<Logger['log']>;
    let errorSpy: MockInstance<Logger['error']>;

    beforeEach(() => {
      logSpy = vi.spyOn(Logger.prototype, 'log').mockReturnValue(undefined);
      errorSpy = vi.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
    });

    it('otp: sends the code to the user', async () => {
      await service.sendEmail({ email, attemptId, ...cases[0] });

      expect(mailer.send).toHaveBeenCalledTimes(1);
      const message = mailer.send.mock.calls[0][0];
      expect(message.to).toBe(email);
      expect(message.text).toContain('482913');
    });

    it('magic_link: sends a link to the login confirm url', async () => {
      await service.sendEmail({ email, attemptId, ...cases[1] });

      expect(mailer.send).toHaveBeenCalledTimes(1);
      const message = mailer.send.mock.calls[0][0];
      expect(message.to).toBe(email);
      expect(message.text).toContain(
        `${confirmUrl}#token=${attemptId}.magic-link-token`,
      );
    });

    it.each(cases)(
      '$method: SMTP failure → 503 with attempt data, without the secret',
      async ({ method, secret }) => {
        mailer.send.mockRejectedValue(smtpError);

        const err = await catchError(
          service.sendEmail({ email, attemptId, method, secret }),
        );

        expect(err).toBeInstanceOf(LoginChallengeMailFailedException);
        const exception = err as LoginChallengeMailFailedException;
        expect(exception.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
        expect(exception.getResponse()).toEqual({
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: LOGIN_MAIL_FAILED_CODE,
          confirmationRequired: true,
          method,
          attemptId,
          retryAfterSeconds: 60,
          message: 'Sign-in email could not be sent',
        });
      },
    );

    it('logs the sent event only after a successful send', async () => {
      await service.sendEmail({ email, attemptId, ...cases[0] });

      expect(logSpy).toHaveBeenCalledWith({
        event: 'login.email_sent',
        attemptId,
        method: 'otp',
      });
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('logs the failed event with SMTP codes', async () => {
      mailer.send.mockRejectedValue(smtpError);

      await catchError(service.sendEmail({ email, attemptId, ...cases[0] }));

      expect(errorSpy).toHaveBeenCalledWith({
        event: 'login.email_failed',
        attemptId,
        method: 'otp',
        errorName: 'Error',
        errorCode: 'EENVELOPE',
        responseCode: 550,
      });
      expect(logSpy).not.toHaveBeenCalled();
    });

    it.each(cases)(
      '$method: never logs the secret or the email',
      async ({ method, secret }) => {
        const params = { email, attemptId, method, secret };
        await service.sendEmail(params);
        mailer.send.mockRejectedValue(smtpError);
        await catchError(service.sendEmail(params));

        const logged = JSON.stringify([
          ...logSpy.mock.calls,
          ...errorSpy.mock.calls,
        ]);
        expect(logged).toContain('login.email_failed');
        expect(logged).not.toContain(secret);
        expect(logged).not.toContain(email);
      },
    );
  });
});
