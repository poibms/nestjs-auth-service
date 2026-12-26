import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { RegisterDto, registerSchema } from './dto/register.dto.js';
import { AuthService } from './auth.service.js';
import type { Response } from 'express';
import {
  confirmEmailSchema,
  type ConfirmDto,
} from './dto/confirm-registration.dto.js';
import { resendSchema, type ResendType } from './dto/resend.dto.js';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  ConfirmationRequiredResponse,
  confirmationRequiredSchema,
  registeredUserSchema,
} from './confirmation/confirmation.types.js';
import { LoginDto, loginSchema } from './dto/login.dto.js';
import { HttpAdapterHost } from '@nestjs/core';
import {
  ACCESS_TOKEN_COOKIE,
  ACCESS_TOKEN_COOKIE_OPTIONS,
  REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE_OPTIONS,
} from './tokens/auth-cookies.js';
import {
  LOGIN_CHALLENGE_TTL_SECONDS,
  LOGIN_RESEND_COOLDOWN_SECONDS,
} from './login/login.constants.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  @ApiCreatedResponse({
    standardSchema: registeredUserSchema,
    description: 'User registered',
  })
  @ApiAcceptedResponse({
    standardSchema: confirmationRequiredSchema,
    description: 'Confirmation email sent',
  })
  @ApiBadRequestResponse({ description: 'Invalid email or password' })
  @ApiConflictResponse({ description: 'Email is already registered' })
  @ApiTooManyRequestsResponse({ description: 'Too many registration requests' })
  @ApiServiceUnavailableResponse({
    description: 'Confirmation email could not be sent',
  })
  @UseGuards(ThrottlerGuard)
  @Post('register')
  async register(
    @Body({ schema: registerSchema }) userRegisterDto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(userRegisterDto);
    if ('confirmationRequired' in result) {
      res.status(HttpStatus.ACCEPTED);
    }

    return result;
  }

  @ApiOkResponse({
    standardSchema: registeredUserSchema,
    description: 'Email confirmed, user activated',
  })
  @ApiBadRequestResponse({
    description:
      'Invalid body, wrong code or token, attempt not found, consumed or expired',
  })
  @ApiTooManyRequestsResponse({ description: 'Code attempts exhausted' })
  @Post('register/confirm')
  @HttpCode(200)
  async confirm(@Body({ schema: confirmEmailSchema }) dto: ConfirmDto) {
    return this.authService.confirm(dto);
  }

  @ApiAcceptedResponse({
    standardSchema: confirmationRequiredSchema,
    description: 'New confirmation email sent',
  })
  @ApiBadRequestResponse({
    description: 'Invalid email or account already confirmed',
  })
  @ApiTooManyRequestsResponse({
    description: 'Resend cooldown is active or too many requests',
  })
  @ApiServiceUnavailableResponse({
    description: 'Confirmation email could not be sent',
  })
  @UseGuards(ThrottlerGuard)
  @Post('register/resend')
  @HttpCode(202)
  async resend(@Body({ schema: resendSchema }) resendDto: ResendType) {
    return this.authService.resend(resendDto);
  }

  @ApiNoContentResponse({
    description:
      'Signed in, access and refresh tokens are set as HttpOnly cookies',
  })
  @ApiAcceptedResponse({
    standardSchema: confirmationRequiredSchema,
    description: 'Sign-in confirmation required, email sent',
  })
  @ApiBadRequestResponse({ description: 'Invalid request body' })
  @ApiUnauthorizedResponse({
    description:
      'Invalid email or password, or account is not active (code: invalid_credentials)',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Sign-in cooldown is active (code: login_cooldown, retryAfterSeconds) or too many requests',
  })
  @ApiServiceUnavailableResponse({
    description:
      'Sign-in email could not be sent (code: login_mail_failed, attemptId, retryAfterSeconds), or sign-in is temporarily unavailable',
  })
  @UseGuards(ThrottlerGuard)
  @Post('login')
  async login(
    @Body({ schema: loginSchema }) loginDto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ConfirmationRequiredResponse | void> {
    const result = await this.authService.login(loginDto);
    if (!result.confirmationRequired) {
      const { httpAdapter } = this.adapterHost;
      httpAdapter.setCookie(
        res,
        ACCESS_TOKEN_COOKIE,
        result.accessToken,
        ACCESS_TOKEN_COOKIE_OPTIONS,
      );
      httpAdapter.setCookie(
        res,
        REFRESH_TOKEN_COOKIE,
        result.refreshToken,
        REFRESH_TOKEN_COOKIE_OPTIONS,
      );

      res.status(HttpStatus.NO_CONTENT);
      return;
    }

    res.status(HttpStatus.ACCEPTED);
    return {
      expiresInSeconds: LOGIN_CHALLENGE_TTL_SECONDS,
      resendAfterSeconds: LOGIN_RESEND_COOLDOWN_SECONDS,
      confirmationRequired: true,
      method: result.method,
      attemptId: result.attemptId,
    };
  }
}
