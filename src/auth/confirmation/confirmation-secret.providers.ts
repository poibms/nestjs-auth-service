import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env.schema.js';
import { ConfirmationSecretService } from './confirmation-secret.service.js';

export const CONFIRMATION_HMAC = Symbol('CONFIRMATION_HMAC');
export const LOGIN_HMAC = Symbol('LOGIN_HMAC');

export const confirmationSecretProviders: Provider[] = [
  {
    provide: CONFIRMATION_HMAC,
    inject: [ConfigService],
    useFactory: (c: ConfigService<Env, true>) =>
      new ConfirmationSecretService(
        c.get('CONFIRMATION_HMAC_SECRET', { infer: true }),
      ),
  },
  {
    provide: LOGIN_HMAC,
    inject: [ConfigService],
    useFactory: (c: ConfigService<Env, true>) =>
      new ConfirmationSecretService(
        c.get('LOGIN_CHALLENGE_HMAC_KEY', { infer: true }),
      ),
  },
];
