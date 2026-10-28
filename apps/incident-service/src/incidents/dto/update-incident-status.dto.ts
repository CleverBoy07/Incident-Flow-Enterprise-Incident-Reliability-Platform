import { IncidentStatus } from '../../../generated/prisma';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateIncidentStatusDto {
  @IsEnum(IncidentStatus)
  status!: IncidentStatus;

  @IsString()
  @MaxLength(1000)
  @IsOptional()
  note?: string;
}