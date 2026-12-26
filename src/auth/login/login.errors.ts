import { HttpException, HttpStatus } from '@nestjs/common';
import { LOGIN_RESEND_COOLDOWN_SECONDS } from './login.constants.js';
import { ConfirmationMethod } from '../../generated/prisma/enums.js';

export const INVALID_CREDENTIALS_CODE = 'invalid_credentials';
export const LOGIN_COOLDOWN_CODE = 'login_cooldown';
export const LOGIN_MAIL_FAILED_CODE = 'login_mail_failed';

export class InvalidCredentialsException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.UNAUTHORIZED,
        code: INVALID_CREDENTIALS_CODE,
        message: 'Invalid email or password',
      },
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export class LoginCooldownException extends HttpException {
  constructor(retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: LOGIN_COOLDOWN_CODE,
        retryAfterSeconds,
        message: `Please wait ${retryAfterSeconds} seconds before trying again`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export class LoginChallengeMailFailedException extends HttpException {
  constructor(method: ConfirmationMethod, attemptId: string) {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: LOGIN_MAIL_FAILED_CODE,
        confirmationRequired: true,
        method,
        attemptId,
        retryAfterSeconds: LOGIN_RESEND_COOLDOWN_SECONDS,
        message: 'Sign-in email could not be sent',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
