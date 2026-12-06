import { HttpException, HttpStatus } from '@nestjs/common';

export const INVALID_CREDENTIALS_CODE = 'invalid_credentials';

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
