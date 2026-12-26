import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { Env } from '../../config/env.schema.js';
import { ConfigService } from '@nestjs/config';
import { UsersRepository } from '#users/index.js';
import { LoginDto } from '../dto/login.dto.js';
import { InvalidCredentialsException } from './login.errors.js';
import { TokenService } from '../tokens/token.service.js';
import { LoginChallengesService } from './login-challenges.service.js';
import { ConfirmationMethod } from '../../generated/prisma/enums.js';

export const BCRYPT_MAX_PASSWORD_BYTES = 72;

type LoginResult =
  | { confirmationRequired: false; accessToken: string; refreshToken: string }
  | {
      confirmationRequired: true;
      attemptId: string;
      method: ConfirmationMethod;
    };

@Injectable()
export class LoginService implements OnModuleInit {
  private readonly logger = new Logger(LoginService.name);
  private dummyHash: string;

  constructor(
    private readonly configService: ConfigService<Env, true>,
    private readonly usersRepository: UsersRepository,
    private readonly tokenService: TokenService,
    private readonly loginChallengesService: LoginChallengesService,
  ) {}

  async onModuleInit() {
    const rounds = this.configService.get('BCRYPT_ROUNDS', { infer: true });

    this.dummyHash = await bcrypt.hash(randomBytes(32).toString('hex'), rounds);
  }

  async login(loginDto: LoginDto): Promise<LoginResult> {
    const user = await this.usersRepository.getUserByEmail(loginDto.email);
    if (!user) {
      await bcrypt.compare(loginDto.password, this.dummyHash);
      this.throwUnauthorized('user_not_found');
    }

    if (
      Buffer.byteLength(loginDto.password, 'utf8') > BCRYPT_MAX_PASSWORD_BYTES
    ) {
      await bcrypt.compare(loginDto.password, this.dummyHash);
      this.throwUnauthorized('password_too_long', user.id);
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      this.throwUnauthorized('invalid_password', user.id);
    }
    if (user.status !== 'active') {
      this.throwUnauthorized('not_active', user.id);
    }

    if (
      this.configService.get('LOGIN_EMAIL_CONFIRMATION_ENABLED', {
        infer: true,
      })
    ) {
      const { method, secret, attemptId } =
        await this.loginChallengesService.start(user.id, new Date());
      await this.loginChallengesService.sendEmail({
        email: user.email,
        attemptId,
        method,
        secret,
      });
      return { confirmationRequired: true, method, attemptId };
    }
    const tokens = await this.tokenService.signPair(user.id);
    return { confirmationRequired: false, ...tokens };
  }

  private throwUnauthorized(reason: string, userId?: string): never {
    this.logger.warn({
      event: 'login.failed',
      reason,
      userId,
    });
    throw new InvalidCredentialsException();
  }
}
