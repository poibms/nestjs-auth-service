import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Env } from '../../config/env.schema.js';
import { ConfigService } from '@nestjs/config';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from './token.constants.js';

type TokenType = 'access' | 'refresh';
export interface TokenPayload {
  sub: string;
  token_use: TokenType;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<Env, true>,
  ) {}

  async signPair(
    userId: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    try {
      const [accessToken, refreshToken] = await Promise.all([
        this.sign(userId, 'access'),
        this.sign(userId, 'refresh'),
      ]);

      return { accessToken, refreshToken };
    } catch (error) {
      this.logger.error({ event: 'token.sign_failed', userId, err: error });
      throw new ServiceUnavailableException();
    }
  }

  private async sign(userId: string, type: TokenType): Promise<string> {
    const payload = { sub: userId, token_use: type };

    const secretKey = this.configService.get(
      type === 'access' ? 'JWT_ACCESS_SECRET' : 'JWT_REFRESH_SECRET',
      { infer: true },
    );
    const expiresIn =
      type === 'access' ? ACCESS_TOKEN_TTL_SECONDS : REFRESH_TOKEN_TTL_SECONDS;

    return this.jwtService.signAsync(payload, {
      secret: secretKey,
      expiresIn: expiresIn,
      issuer: this.configService.get('JWT_ISSUER', { infer: true }),
      audience: this.configService.get('JWT_AUDIENCE', { infer: true }),
      algorithm: 'HS256',
    });
  }

  async verifyAccessToken(token: string): Promise<TokenPayload> {
    return this.verify(token, 'access');
  }

  async verifyRefreshToken(token: string): Promise<TokenPayload> {
    return this.verify(token, 'refresh');
  }

  private async verify(token: string, type: TokenType): Promise<TokenPayload> {
    const secretKey = this.configService.get(
      type === 'access' ? 'JWT_ACCESS_SECRET' : 'JWT_REFRESH_SECRET',
      { infer: true },
    );

    try {
      const payload = await this.jwtService.verifyAsync<TokenPayload>(token, {
        secret: secretKey,
        algorithms: ['HS256'],
        issuer: this.configService.get('JWT_ISSUER', { infer: true }),
        audience: this.configService.get('JWT_AUDIENCE', { infer: true }),
      });

      if (payload.token_use !== type) {
        throw new Error('unexpected token type');
      }

      return payload;
    } catch (error) {
      this.logger.warn({
        event: 'token.verify_failed',
        type,
        err: error,
      });
      throw new UnauthorizedException();
    }
  }
}
