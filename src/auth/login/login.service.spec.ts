import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { Mock, MockInstance } from 'vitest';
import { UsersRepository } from '#users/index.js';
import { User, UserStatus } from '../../generated/prisma/client.js';
import { LoginDto } from '../dto/login.dto.js';
import {
  INVALID_CREDENTIALS_CODE,
  InvalidCredentialsException,
} from './login.errors.js';
import { LoginService } from './login.service.js';
import { TokenService } from '../tokens/token.service.js';
import {
  LoginChallengesService,
  StartedLoginChallenge,
} from './login-challenges.service.js';

const loginChallenge: StartedLoginChallenge = {
  attemptId: 'attempt-uuid',
  method: 'magic_link',
  secret: 'x'.repeat(32),
};

describe('LoginService', () => {
  const ROUNDS = 4;
  const dto: LoginDto = { email: 'user@example.com', password: 'Passw0rd!' };
  const userId = 'user-uuid';
  const tokens = { accessToken: 'access.jwt', refreshToken: 'refresh.jwt' };
  const withPassword = (password: string): LoginDto => ({
    email: dto.email,
    password,
  });

  let service: LoginService;
  let tokenService: {
    signPair: Mock<TokenService['signPair']>;
  };
  let usersRepository: {
    getUserByEmail: Mock<UsersRepository['getUserByEmail']>;
  };
  let loginChallengesService: {
    sendEmail: Mock<LoginChallengesService['sendEmail']>;
    start: Mock<LoginChallengesService['start']>;
  };
  let hashSpy: MockInstance;
  let compareSpy: MockInstance;
  let warnSpy: MockInstance<Logger['warn']>;
  let dummyHash: string;

  let config: Record<string, unknown>;

  const makeUser = async (
    status: UserStatus,
    password = dto.password,
  ): Promise<User> => ({
    id: userId,
    email: dto.email,
    passwordHash: await bcrypt.hash(password, ROUNDS),
    status,
    createdAt: new Date(),
    updatedAt: new Date(),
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
    config = { BCRYPT_ROUNDS: ROUNDS, LOGIN_EMAIL_CONFIRMATION_ENABLED: false };
    usersRepository = { getUserByEmail: vi.fn() };
    hashSpy = vi.spyOn(bcrypt, 'hash');
    compareSpy = vi.spyOn(bcrypt, 'compare');
    loginChallengesService = {
      sendEmail: vi.fn(),
      start: vi.fn().mockResolvedValue(loginChallenge),
    };
    warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    tokenService = { signPair: vi.fn().mockResolvedValue(tokens) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        LoginService,
        { provide: UsersRepository, useValue: usersRepository },
        {
          provide: ConfigService,
          useValue: { get: (key: string) => config[key] },
        },
        {
          provide: TokenService,
          useValue: tokenService,
        },
        { provide: LoginChallengesService, useValue: loginChallengesService },
      ],
    }).compile();

    await moduleRef.init();
    service = moduleRef.get(LoginService);

    dummyHash = (await hashSpy.mock.results[0]?.value) as string;
    hashSpy.mockClear();
    compareSpy.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onModuleInit', () => {
    it('prepares dummy hash once with rounds from config', () => {
      expect(bcrypt.getRounds(dummyHash)).toBe(ROUNDS);
    });

    it('does not hash on each login request', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(null);

      await catchError(service.login(dto));
      await catchError(service.login(dto));

      expect(hashSpy).not.toHaveBeenCalled();
    });
  });

  describe('user not found', () => {
    beforeEach(() => {
      usersRepository.getUserByEmail.mockResolvedValue(null);
    });

    it('compares password against dummy hash exactly once', async () => {
      await catchError(service.login(dto));

      expect(compareSpy).toHaveBeenCalledTimes(1);
      expect(compareSpy).toHaveBeenCalledWith(dto.password, dummyHash);
    });

    it('throws InvalidCredentialsException', async () => {
      await expect(service.login(dto)).rejects.toBeInstanceOf(
        InvalidCredentialsException,
      );
    });
  });

  describe('existing user', () => {
    it('compares password against user hash, not dummy hash', async () => {
      const user = await makeUser('active', 'other-password');
      usersRepository.getUserByEmail.mockResolvedValue(user);

      await catchError(service.login(dto));

      expect(compareSpy).toHaveBeenCalledTimes(1);
      expect(compareSpy).toHaveBeenCalledWith(dto.password, user.passwordHash);
    });

    it('rejects wrong password', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active', 'other-password'),
      );

      await expect(service.login(dto)).rejects.toBeInstanceOf(
        InvalidCredentialsException,
      );
    });

    it('rejects correct password of a pending user', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('pending'),
      );

      await expect(service.login(dto)).rejects.toBeInstanceOf(
        InvalidCredentialsException,
      );
    });
  });

  describe('password longer than 72 bytes', () => {
    const password72 = 'a'.repeat(72);

    it('bcrypt itself would accept 72 bytes + any tail (why the check exists)', async () => {
      const hash = await bcrypt.hash(password72, ROUNDS);
      expect(await bcrypt.compare(password72 + 'tail', hash)).toBe(true);
    });

    it('rejects 72-byte password + tail for the owner of the 72-byte password', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active', password72),
      );

      await expect(
        service.login(withPassword(password72 + 'tail')),
      ).rejects.toBeInstanceOf(InvalidCredentialsException);
    });

    it('accepts exactly 72 bytes (boundary)', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active', password72),
      );

      await expect(service.login(withPassword(password72))).resolves.toEqual({
        confirmationRequired: false,
        ...tokens,
      });
    });

    it('counts bytes, not characters', async () => {
      const cyrillic72 = 'я'.repeat(36);
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active', cyrillic72),
      );

      await expect(service.login(withPassword(cyrillic72))).resolves.toEqual({
        confirmationRequired: false,
        ...tokens,
      });
      await expect(
        service.login(withPassword(cyrillic72 + 'я')),
      ).rejects.toBeInstanceOf(InvalidCredentialsException);
    });

    it('compares against dummy hash once and logs password_too_long', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active', password72),
      );

      await catchError(service.login(withPassword(password72 + 'x')));

      expect(compareSpy).toHaveBeenCalledTimes(1);
      expect(compareSpy).toHaveBeenCalledWith(password72 + 'x', dummyHash);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'password_too_long', userId }),
      );
    });
  });

  describe('neutral failure', () => {
    it.each([
      ['user_not_found', async () => null],
      ['invalid_password', () => makeUser('active', 'other-password')],
      ['not_active', () => makeUser('pending')],
      ['password_too_long', () => makeUser('active')],
    ] as [string, () => Promise<User | null>][])(
      'does not sign tokens for %s',
      async (reason, arrange) => {
        usersRepository.getUserByEmail.mockResolvedValue(await arrange());
        const input =
          reason === 'password_too_long' ? withPassword('a'.repeat(73)) : dto;

        await catchError(service.login(input));

        expect(tokenService.signPair).not.toHaveBeenCalled();
      },
    );

    const scenarios: [string, () => Promise<User | null>][] = [
      ['user_not_found', async () => null],
      ['invalid_password', () => makeUser('active', 'other-password')],
      ['not_active', () => makeUser('pending')],
    ];

    it('returns identical response body for every reason', async () => {
      const bodies: unknown[] = [];
      for (const [, arrange] of scenarios) {
        usersRepository.getUserByEmail.mockResolvedValue(await arrange());
        const err = (await catchError(
          service.login(dto),
        )) as InvalidCredentialsException;
        bodies.push(err.getResponse());
      }

      expect(bodies[0]).toEqual({
        statusCode: 401,
        code: INVALID_CREDENTIALS_CODE,
        message: 'Invalid email or password',
      });
      expect(bodies[1]).toEqual(bodies[0]);
      expect(bodies[2]).toEqual(bodies[0]);
    });

    it.each(scenarios)(
      'runs exactly one bcrypt.compare for %s (equal timing)',
      async (_reason, arrange) => {
        usersRepository.getUserByEmail.mockResolvedValue(await arrange());

        await catchError(service.login(dto));

        expect(compareSpy).toHaveBeenCalledTimes(1);
      },
    );

    it.each(scenarios)(
      'logs reason %s without email or password',
      async (reason, arrange) => {
        usersRepository.getUserByEmail.mockResolvedValue(await arrange());

        await catchError(service.login(dto));

        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          expect.objectContaining({ event: 'login.failed', reason }),
        );
        const logged = JSON.stringify(warnSpy.mock.calls);
        expect(logged).not.toContain(dto.email);
        expect(logged).not.toContain(dto.password);
      },
    );

    it('logs userId only when user is known', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(null);
      await catchError(service.login(dto));
      expect(warnSpy.mock.calls[0]?.[0]).toMatchObject({ userId: undefined });

      warnSpy.mockClear();
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('pending'),
      );
      await catchError(service.login(dto));
      expect(warnSpy.mock.calls[0]?.[0]).toMatchObject({ userId });
    });
  });

  describe('confirmation disabled', () => {
    beforeEach(() => {
      config.LOGIN_EMAIL_CONFIRMATION_ENABLED = false;
    });

    it('accepts correct password of an active user', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active'),
      );

      await expect(service.login(dto)).resolves.toEqual({
        confirmationRequired: false,
        ...tokens,
      });
      expect(tokenService.signPair).toHaveBeenCalledTimes(1);
      expect(tokenService.signPair).toHaveBeenCalledWith(userId);
      expect(loginChallengesService.start).not.toHaveBeenCalled();
    });

    it('propagates token signing failure', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active'),
      );
      const failure = new Error('sign failed');
      tokenService.signPair.mockRejectedValue(failure);

      await expect(service.login(dto)).rejects.toBe(failure);
    });
  });

  describe('confirmation enabled', () => {
    beforeEach(() => {
      config.LOGIN_EMAIL_CONFIRMATION_ENABLED = true;
    });

    it('starts a challenge, emails the secret and signs no tokens', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active'),
      );

      await expect(service.login(dto)).resolves.toEqual({
        confirmationRequired: true,
        method: loginChallenge.method,
        attemptId: loginChallenge.attemptId,
      });
      expect(loginChallengesService.start).toHaveBeenCalledExactlyOnceWith(
        userId,
        expect.any(Date),
      );
      expect(loginChallengesService.sendEmail).toHaveBeenCalledExactlyOnceWith({
        email: dto.email,
        ...loginChallenge,
      });
      expect(tokenService.signPair).not.toHaveBeenCalled();
    });

    it('sends no email when start fails', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active'),
      );
      const failure = new Error('start failed');
      loginChallengesService.start.mockRejectedValue(failure);

      await expect(service.login(dto)).rejects.toBe(failure);
      expect(loginChallengesService.sendEmail).not.toHaveBeenCalled();
    });

    it('propagates email failure', async () => {
      usersRepository.getUserByEmail.mockResolvedValue(
        await makeUser('active'),
      );
      const failure = new Error('mail failed');
      loginChallengesService.sendEmail.mockRejectedValue(failure);

      await expect(service.login(dto)).rejects.toBe(failure);
    });

    it.each([
      ['invalid_password', () => makeUser('active', 'other-password')],
      ['not_active', () => makeUser('pending')],
    ] as [string, () => Promise<User>][])(
      'does not start a challenge for %s',
      async (_reason, arrange) => {
        usersRepository.getUserByEmail.mockResolvedValue(await arrange());

        await expect(service.login(dto)).rejects.toBeInstanceOf(
          InvalidCredentialsException,
        );
        expect(loginChallengesService.start).not.toHaveBeenCalled();
      },
    );
  });
});
