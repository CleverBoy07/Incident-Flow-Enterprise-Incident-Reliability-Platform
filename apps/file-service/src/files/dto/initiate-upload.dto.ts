import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class InitiateUploadDto {
  @IsString()
  @MinLength(3)
  organizationId!: string;

  @IsString()
  @MinLength(3)
  uploadedByUserId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @IsString()
  @MinLength(3)
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(1024 * 1024 * 50)
  @IsOptional()
  expectedSizeBytes?: number;

  @IsString()
  @IsOptional()
  incidentId?: string;
}