import { IncidentSeverity } from '../../../generated/prisma';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateIncidentDto {
  @IsString()
  @Length(5, 200)
  title!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(10000)
  description!: string;

  @IsEnum(IncidentSeverity)
  severity!: IncidentSeverity;

  @IsString()
  @MinLength(6)
  @MaxLength(64)
  serviceId!: string;

  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  @IsOptional()
  responderIds?: string[];
}