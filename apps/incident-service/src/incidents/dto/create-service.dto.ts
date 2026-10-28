import { IsString, Length, Matches, MaxLength, IsOptional } from 'class-validator';

export class CreateServiceDto {
  @IsString()
  @Length(2, 100)
  name!: string;

  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug must contain lowercase letters, numbers, and hyphens only',
  })
  @MaxLength(100)
  slug!: string;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  description?: string;
}
