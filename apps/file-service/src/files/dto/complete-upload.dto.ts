import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CompleteUploadDto {
  @IsString()
  fileId!: string;

  /** Advisory only; the stored value comes from the object store. */
  @IsString()
  @IsOptional()
  etag?: string;

  /** Advisory only; the stored value comes from the object store. */
  @IsInt()
  @Min(1)
  @Max(1024 * 1024 * 50)
  @IsOptional()
  sizeBytes?: number;

  @IsString()
  @IsOptional()
  checksum?: string;
}