import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { JwtPayload } from '../auth.types';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    const secret = configService.get<string>('JWT_ACCESS_SECRET');
    if (!secret) throw new Error('JWT_ACCESS_SECRET is required');
    const refreshSecret = configService.get<string>('JWT_REFRESH_SECRET');
    if (refreshSecret && refreshSecret === secret) {
      throw new Error('JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET');
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  validate(payload: JwtPayload & { typ?: string }) {
    // Refresh tokens must never authenticate API requests.
    if (payload.typ === 'refresh') throw new UnauthorizedException('invalid token type');
    return payload;
  }
}