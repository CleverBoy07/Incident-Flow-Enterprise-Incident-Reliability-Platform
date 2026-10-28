import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

export class AssignRespondersDto {
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  userIds!: string[];
}
