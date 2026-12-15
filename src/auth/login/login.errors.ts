import { HttpException, HttpStatus } from '@nestjs/common';

export const INVALID_CREDENTIALS_CODE = 'invalid_credentials';
export const LOGIN_COOLDOWN_CODE = 'login_cooldown';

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
