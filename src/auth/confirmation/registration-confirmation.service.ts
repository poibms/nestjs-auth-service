import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env.schema.js';
import { MailerService } from '../../mailer/mailer.service.js';
import { ConfirmationMethod } from '../../generated/prisma/enums.js';
import { EmailConfirmationAttempt } from '../../generated/prisma/client.js';
import { randomUUID } from 'node:crypto';
import { EmailConfirmationAttemptsRepository } from './email-confirmation-attempts.repository.js';
import {
  CONFIRMATION_TTL_SECONDS,
  MAX_OTP_ATTEMPTS_COUNT,
  RESEND_COOLDOWN_SECONDS,
} from './confirmation.constants.js';
import {
  ConfirmationFailureReason,
  ConfirmationRequiredResponse,
  RegisteredUserResponse,
  SendConfirmationEmailParams,
} from './confirmation.types.js';
import { ConfirmationSecretService } from './confirmation-secret.service.js';
import {
  generateMagicLinkMail,
  generateOtpMail,
} from './confirmation-mail.builder.js';
import {
  MagicLinkConfirm,
  OtpConfirm,
} from '../dto/confirm-registration.dto.js';
import { UsersRepository } from '#users/users.repository.js';
import { TransactionHost } from '@nestjs-cls/transactional';
import { CONFIRMATION_HMAC } from './confirmation-secret.providers.js';
import { getMailErrorDetails } from '../../mailer/mail-error.js';
import { MailContent } from '../../mailer/mail-message.js';

interface SecretStrategy {
  generate(): string;
  hash(attemptId: string, secret: string): string;
  buildMail(secret: string): MailContent;
}

@Injectable()
export class RegistrationConfirmationService {
  private readonly logger = new Logger(RegistrationConfirmationService.name);

  constructor(
    private readonly mailerService: MailerService,
    private readonly emailConfirmationAttemptsRepository: EmailConfirmationAttemptsRepository,
    @Inject(CONFIRMATION_HMAC)
    private readonly confirmationSecretService: ConfirmationSecretService,
    private readonly configService: ConfigService<Env, true>,
    private readonly usersRepository: UsersRepository,
    private readonly transactionHost: TransactionHost,
  ) {}

  async createAttempt(
    userId: string,
    method: ConfirmationMethod,
  ): Promise<{ attemptId: string; secret: string }> {
    const strategy = this.strategies[method];
    const attemptId = randomUUID();
    const secret = strategy.generate();
    const now = Date.now();

    await this.emailConfirmationAttemptsRepository.create({
      id: attemptId,
      secretHash: strategy.hash(attemptId, secret),
      method,
      userId,
      expiresAt: new Date(now + CONFIRMATION_TTL_SECONDS * 1000),
      sentAt: new Date(now),
    });

    return { attemptId, secret };
  }

  async confirmOtp({ attemptId, code }: OtpConfirm, now: Date) {
    const attempt =
      await this.emailConfirmationAttemptsRepository.findOneById(attemptId);
    if (attempt && this.isExhausted(attempt))
      this.throwTooManyRequestsError('exhausted', attemptId);
    this.assertPending(attempt, 'otp', now);

    await this.reserveOtpAttempt({
      attemptId: attempt.id,
      now,
      secretHash: attempt.secretHash,
    });

    if (
      !this.confirmationSecretService.verifyOtp(
        attempt.id,
        code,
        attempt.secretHash,
      )
    ) {
      this.throwBadRequest('wrong_code', attempt.id);
    }

    return this.activate({
      attemptId: attempt.id,
      userId: attempt.userId,
      now,
      secretHash: attempt.secretHash,
    });
  }

  async confirmMagicLink({ token }: MagicLinkConfirm, now: Date) {
    const hashedToken = this.confirmationSecretService.hashToken(token);
    const attempt =
      await this.emailConfirmationAttemptsRepository.findOneBySecretHash(
        hashedToken,
      );

    this.assertPending(attempt, 'magic_link', now);

    return this.activate({
      attemptId: attempt.id,
      userId: attempt.userId,
      now,
      secretHash: attempt.secretHash,
    });
  }

  async reissueAttempt(userId: string): Promise<{
    attemptId: string;
    method: ConfirmationMethod;
    secret: string;
  }> {
    const attempt =
      await this.emailConfirmationAttemptsRepository.findOneByUserId(userId);

    if (!attempt) {
      this.throwBadRequest('not_found');
    }
    if (attempt.consumedAt) {
      this.throwBadRequest('consumed', attempt.id);
    }

    const now = Date.now();

    const strategy = this.strategies[attempt.method];
    const secret = strategy.generate();

    const isAttemptUpdated =
      await this.emailConfirmationAttemptsRepository.replaceSecret({
        expiresAt: new Date(now + CONFIRMATION_TTL_SECONDS * 1000),
        id: attempt.id,
        secretHash: strategy.hash(attempt.id, secret),
        now: new Date(now),
        sentBefore: new Date(now - RESEND_COOLDOWN_SECONDS * 1000),
      });

    if (!isAttemptUpdated)
      this.throwTooManyRequestsError('resend_cooldown', attempt.id);

    return { attemptId: attempt.id, method: attempt.method, secret };
  }

  async sendEmail({
    attemptId,
    email,
    method,
    secret,
  }: SendConfirmationEmailParams): Promise<void> {
    const mail = this.strategies[method].buildMail(secret);

    try {
      await this.mailerService.send({
        to: email,
        ...mail,
      });
      this.logger.log({ event: 'confirmation.email_sent', attemptId, method });
    } catch (err) {
      this.logger.error({
        event: 'confirmation.email_failed',
        attemptId,
        method,
        ...getMailErrorDetails(err),
      });

      throw new ServiceUnavailableException(
        'Confirmation email could not be sent',
        { cause: err },
      );
    }
  }

  toResponse(
    method: ConfirmationMethod,
    attemptId: string,
  ): ConfirmationRequiredResponse {
    return {
      confirmationRequired: true,
      method,
      attemptId,
      expiresInSeconds: CONFIRMATION_TTL_SECONDS,
      resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
    };
  }

  private readonly strategies: Record<ConfirmationMethod, SecretStrategy> = {
    otp: {
      generate: () => this.confirmationSecretService.generateOtp(),
      hash: (attemptId, otp) =>
        this.confirmationSecretService.hashOtp(attemptId, otp),
      buildMail: (secret) => generateOtpMail(secret),
    },
    magic_link: {
      generate: () => this.confirmationSecretService.generateToken(),
      hash: (_attemptId, token) =>
        this.confirmationSecretService.hashToken(token),
      buildMail: (token) => generateMagicLinkMail(token, this.confirmUrl()),
    },
  };

  private confirmUrl(): string {
    return this.configService.get('REGISTRATION_CONFIRM_URL', {
      infer: true,
    });
  }

  private assertPending(
    attempt: EmailConfirmationAttempt | null,
    method: ConfirmationMethod,
    now: Date,
  ): asserts attempt is EmailConfirmationAttempt {
    if (!attempt) {
      this.throwBadRequest('not_found');
    }

    if (attempt.method !== method) {
      this.throwBadRequest('method_mismatch', attempt.id);
    }

    if (attempt.consumedAt) {
      this.throwBadRequest('consumed', attempt.id);
    }

    if (attempt.expiresAt <= now) {
      this.throwBadRequest('expired', attempt.id);
    }
  }

  private isExhausted(attempt: EmailConfirmationAttempt): boolean {
    return !attempt.consumedAt && attempt.attempts >= MAX_OTP_ATTEMPTS_COUNT;
  }

  private async reserveOtpAttempt({
    attemptId,
    now,
    secretHash,
  }: {
    attemptId: string;
    now: Date;
    secretHash: string;
  }): Promise<void> {
    const reserved =
      await this.emailConfirmationAttemptsRepository.reserveOtpAttempt({
        attemptId,
        maxAttemptsCount: MAX_OTP_ATTEMPTS_COUNT,
        now,
        secretHash,
      });
    if (reserved) return;

    const current =
      await this.emailConfirmationAttemptsRepository.findOneById(attemptId);
    if (current && this.isExhausted(current))
      this.throwTooManyRequestsError('exhausted', attemptId);
    this.assertPending(current, 'otp', now);
    this.throwBadRequest('secret_replaced', attemptId);
  }

  private async activate({
    attemptId,
    now,
    userId,
    secretHash,
  }: {
    attemptId: string;
    userId: string;
    now: Date;
    secretHash: string;
  }): Promise<RegisteredUserResponse> {
    const result = await this.transactionHost.withTransaction(async () => {
      const isConsumed =
        await this.emailConfirmationAttemptsRepository.markConsumed({
          id: attemptId,
          consumedAt: now,
          secretHash,
        });
      if (!isConsumed) {
        const current =
          await this.emailConfirmationAttemptsRepository.findOneById(attemptId);
        this.throwBadRequest(
          current?.secretHash === secretHash ? 'consumed' : 'secret_replaced',
          attemptId,
        );
      }

      const user = await this.usersRepository.markEmailVerified(userId);
      if (!user) this.throwBadRequest('not_found', attemptId);

      return { id: user.id, email: user.email, status: user.status };
    });

    this.logger.log({ event: 'confirmation.succeeded', attemptId, userId });
    return result;
  }

  private throwBadRequest(
    reason: ConfirmationFailureReason,
    attemptId?: string,
  ): never {
    this.logger.warn({ event: 'confirmation.failed', reason, attemptId });
    throw new BadRequestException('Invalid or expired confirmation code');
  }

  private throwTooManyRequestsError(
    reason: ConfirmationFailureReason,
    attemptId?: string,
  ): never {
    this.logger.warn({
      event: 'confirmation.failed',
      reason,
      attemptId,
    });
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Too many requests',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
