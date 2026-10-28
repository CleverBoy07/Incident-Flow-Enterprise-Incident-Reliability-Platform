import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './stratergies/jwt.strategy';
import { AccountController, PlatformController } from './account.controller';
import { AccountLifecycleService } from './account-lifecycle.service';
import { MailerService } from './mailer.service';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_ACCESS_SECRET');
        if (!secret) throw new Error('JWT_ACCESS_SECRET is required');
        return { secret };
      },
    }),
  ],
  controllers: [AuthController, AccountController, PlatformController],
  providers: [AuthService, JwtStrategy, AccountLifecycleService, MailerService],
  exports: [AuthService],
})
export class AuthModule {}
