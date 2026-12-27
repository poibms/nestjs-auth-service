import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UsersModule } from '../users/users.module.js';
import { confirmationSecretProviders } from './confirmation/confirmation-secret.providers.js';
import { EmailConfirmationAttemptsRepository } from './confirmation/email-confirmation-attempts.repository.js';
import { MailerModule } from '../mailer/mailer.module.js';
import { RegistrationConfirmationService } from './confirmation/registration-confirmation.service.js';
import { LoginService } from './login/login.service.js';
import { LoginChallengesRepository } from './login/login-challenges.repository.js';
import { LoginChallengesService } from './login/login-challenges.service.js';
import { TokenService } from './tokens/token.service.js';
import { JwtModule } from '@nestjs/jwt';

@Module({
  controllers: [AuthController],
  imports: [UsersModule, MailerModule, JwtModule.register({})],
  providers: [
    AuthService,
    EmailConfirmationAttemptsRepository,
    RegistrationConfirmationService,
    LoginService,
    LoginChallengesRepository,
    LoginChallengesService,
    TokenService,
    ...confirmationSecretProviders,
  ],
})
export class AuthModule {}
