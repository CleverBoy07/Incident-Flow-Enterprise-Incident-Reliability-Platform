import { IncidentSeverity } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  MinLength,
} from 'class-validator';

export class CreateIncidentDto {
  @IsString()
  @Length(5, 200)
  title!: string;

  @IsString()
  @MinLength(10)
  description!: string;

  @IsEnum(IncidentSeverity)
  severity!: IncidentSeverity;

  @IsString()
  @MinLength(6)
  serviceId!: string;

  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @IsOptional()
  responderIds?: string[];
}