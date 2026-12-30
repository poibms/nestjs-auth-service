import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TransactionHost } from '@nestjs-cls/transactional';
import { randomUUID } from 'node:crypto';
import { getSafeErrorDetails } from '#common/errors/safe-error-details.js';
import { Env } from '../../config/env.schema.js';
import { ConfirmationMethod } from '../../generated/prisma/enums.js';
import { ConfirmationSecretService } from '../confirmation/confirmation-secret.service.js';
import { LOGIN_HMAC } from '../confirmation/confirmation-secret.providers.js';
import { LoginChallengesRepository } from './login-challenges.repository.js';
import {
  InvalidCredentialsException,
  LoginChallengeMailFailedException,
  LoginCooldownException,
} from './login.errors.js';
import { LOGIN_RESEND_COOLDOWN_SECONDS } from './login.constants.js';
import {
  generateLoginMagicLinkMail,
  generateLoginOtpMail,
} from './login-mail.builder.js';
import { getMailErrorDetails } from '../../mailer/mail-error.js';
import { MailContent } from '../../mailer/mail-message.js';
import { MailerService } from '../../mailer/mailer.service.js';

interface LoginSecretStrategy {
  generate(): string;
  hash(attemptId: string, secret: string): string;
  verify(attemptId: string, secret: string, storedHash: string): boolean;
  buildMail(secret: string, attemptId: string): MailContent;
}

export interface StartedLoginChallenge {
  attemptId: string;
  method: ConfirmationMethod;
  secret: string;
}

export type SendLoginEmailParams = StartedLoginChallenge & { email: string };

@Injectable()
export class LoginChallengesService {
  private readonly logger = new Logger(LoginChallengesService.name);

  constructor(
    private readonly loginChallengesRepository: LoginChallengesRepository,
    private readonly transactionHost: TransactionHost,
    @Inject(LOGIN_HMAC)
    private readonly confirmationSecretService: ConfirmationSecretService,
    private readonly configService: ConfigService<Env, true>,
    private readonly mailerService: MailerService,
  ) {}

  async start(userId: string, now: Date): Promise<StartedLoginChallenge> {
    const existing =
      await this.loginChallengesRepository.findActiveByUserId(userId);
    if (existing) this.assertCooldownPassed(existing.issuedAt, now);

    try {
      return await this.transactionHost.withTransaction(async () => {
        await this.lockAndReplacePrevious(userId, now);

        const method = this.configService.get(
          'LOGIN_EMAIL_CONFIRMATION_METHOD',
          { infer: true },
        );
        const strategy = this.strategies[method];
        const attemptId = randomUUID();
        const secret = strategy.generate();

        await this.loginChallengesRepository.create({
          id: attemptId,
          userId,
          method,
          secretHash: strategy.hash(attemptId, secret),
          issuedAt: now,
        });

        return { attemptId, method, secret };
      });
    } catch (err) {
      if (err instanceof HttpException) throw err;

      this.logger.error({
        event: 'login.challenge_failed',
        userId,
        ...getSafeErrorDetails(err),
      });
      throw new ServiceUnavailableException();
    }
  }

  async sendEmail({
    email,
    attemptId,
    method,
    secret,
  }: SendLoginEmailParams): Promise<void> {
    try {
      const mail = this.strategies[method].buildMail(secret, attemptId);
      await this.mailerService.send({ to: email, ...mail });
    } catch (err) {
      this.logger.error({
        event: 'login.email_failed',
        attemptId,
        method,
        ...getMailErrorDetails(err),
      });
      throw new LoginChallengeMailFailedException(method, attemptId);
    }

    this.logger.log({ event: 'login.email_sent', attemptId, method });
  }

  private readonly strategies: Record<ConfirmationMethod, LoginSecretStrategy> =
    {
      otp: {
        generate: () => this.confirmationSecretService.generateOtp(),
        hash: (attemptId, code) =>
          this.confirmationSecretService.hashOtp(attemptId, code),
        verify: (attemptId, code, storedHash) =>
          this.confirmationSecretService.verifyOtp(attemptId, code, storedHash),
        buildMail: (code) => generateLoginOtpMail(code),
      },
      magic_link: {
        generate: () => this.confirmationSecretService.generateToken(),
        hash: (_attemptId, secret) =>
          this.confirmationSecretService.hashToken(secret),
        verify: (_attemptId, secret, storedHash) =>
          this.confirmationSecretService.verifyToken(secret, storedHash),
        buildMail: (secret, attemptId) =>
          generateLoginMagicLinkMail(
            secret,
            attemptId,
            this.configService.get('LOGIN_CONFIRM_URL', { infer: true }),
          ),
      },
    };

  private async lockAndReplacePrevious(
    userId: string,
    now: Date,
  ): Promise<void> {
    const user = await this.loginChallengesRepository.lockUserForUpdate(userId);
    if (!user || user.status !== 'active') {
      throw new InvalidCredentialsException();
    }

    const previous =
      await this.loginChallengesRepository.lockActiveByUserId(userId);
    if (!previous) return;

    this.assertCooldownPassed(previous.issuedAt, now);

    const closed = await this.loginChallengesRepository.close({
      attemptId: previous.id,
      closeReason: 'replaced',
      now,
    });
    if (!closed) {
      throw new Error('Locked login challenge could not be closed');
    }
  }

  private assertCooldownPassed(issuedAt: Date, now: Date): void {
    const cooldownMs = LOGIN_RESEND_COOLDOWN_SECONDS * 1000;
    const elapsedMs = Math.max(now.getTime() - issuedAt.getTime(), 0);
    if (elapsedMs < cooldownMs) {
      throw new LoginCooldownException(
        Math.ceil((cooldownMs - elapsedMs) / 1000),
      );
    }
  }
}
