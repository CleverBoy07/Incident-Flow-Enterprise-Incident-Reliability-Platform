import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class InitiateUploadDto {
  /** Ignored: tenant and uploader always come from the caller's JWT. */
  @IsString()
  @IsOptional()
  organizationId?: string;

  /** Ignored: tenant and uploader always come from the caller's JWT. */
  @IsString()
  @IsOptional()
  uploadedByUserId?: string;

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