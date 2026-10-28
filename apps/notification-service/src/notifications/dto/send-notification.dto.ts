import { IsEnum, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Channel } from '../../common/enums/channel.enum';

export class SendNotificationDto {
  /** Ignored: the organization always comes from the caller's JWT. */
  @IsString()
  @IsOptional()
  organizationId?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(64)
  recipientUserId!: string;

  @IsEnum(Channel)
  channel!: Channel;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subject!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  message!: string;

  @IsObject()
  @IsOptional()
  metadata?: Record<string, unknown>;
}