import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ConfirmationSecretService } from './confirmation-secret.service.js';
import {
  CONFIRMATION_HMAC,
  LOGIN_HMAC,
  confirmationSecretProviders,
} from './confirmation-secret.providers.js';

describe('confirmationSecretProviders', () => {
  const config: Record<string, string> = {
    CONFIRMATION_HMAC_SECRET: 'r'.repeat(32),
    LOGIN_CHALLENGE_HMAC_KEY: 'l'.repeat(32),
  };

  const attemptId = '019a0000-0000-7000-8000-0000000000a1';
  const code = '123456';
  const token = 'magic-link-token';

  let registration: ConfirmationSecretService;
  let login: ConfirmationSecretService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ...confirmationSecretProviders,
        {
          provide: ConfigService,
          useValue: { get: (key: string) => config[key] },
        },
      ],
    }).compile();

    registration = moduleRef.get(CONFIRMATION_HMAC);
    login = moduleRef.get(LOGIN_HMAC);
  });

  it('registers two separate instances', () => {
    expect(registration).toBeInstanceOf(ConfirmationSecretService);
    expect(login).toBeInstanceOf(ConfirmationSecretService);
    expect(registration).not.toBe(login);
  });

  it('gives the same (attemptId, code) different hashes in registration and login', () => {
    expect(login.hashOtp(attemptId, code)).not.toBe(
      registration.hashOtp(attemptId, code),
    );
    expect(login.hashToken(token)).not.toBe(registration.hashToken(token));
  });

  it('registration instance uses CONFIRMATION_HMAC_SECRET', () => {
    const expected = new ConfirmationSecretService(
      config.CONFIRMATION_HMAC_SECRET,
    );

    expect(registration.hashOtp(attemptId, code)).toBe(
      expected.hashOtp(attemptId, code),
    );
  });

  it('login instance uses LOGIN_CHALLENGE_HMAC_KEY', () => {
    const expected = new ConfirmationSecretService(
      config.LOGIN_CHALLENGE_HMAC_KEY,
    );

    expect(login.hashOtp(attemptId, code)).toBe(
      expected.hashOtp(attemptId, code),
    );
  });
});
