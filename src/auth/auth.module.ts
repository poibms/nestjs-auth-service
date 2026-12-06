import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UsersModule } from '../users/users.module.js';
import { ConfirmationSecretService } from './confirmation/confirmation-secret.service.js';
import { EmailConfirmationAttemptsRepository } from './confirmation/email-confirmation-attempts.repository.js';
import { MailerModule } from '../mailer/mailer.module.js';
import { RegistrationConfirmationService } from './confirmation/registration-confirmation.service.js';
import { LoginService } from './login/login.service.js';

@Module({
  controllers: [AuthController],
  imports: [UsersModule, MailerModule],
  providers: [
    AuthService,
    ConfirmationSecretService,
    EmailConfirmationAttemptsRepository,
    RegistrationConfirmationService,
    LoginService,
  ],
})
export class AuthModule {}
