import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CompleteUploadDto {
  @IsString()
  fileId!: string;

  @IsString()
  etag!: string;

  @IsInt()
  @Min(1)
  @Max(1024 * 1024 * 50)
  sizeBytes!: number;

  @IsString()
  @IsOptional()
  checksum?: string;
}