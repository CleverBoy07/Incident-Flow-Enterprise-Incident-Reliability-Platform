import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  fullName!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message: 'password must contain uppercase, lowercase, and number',
  })
  password!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  organizationName!: string;

  // Registration always creates a new organization; the slug must be unused.
  @IsString()
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, {
    message: 'organizationSlug must be 3-48 lowercase letters, digits, or hyphens',
  })
  organizationSlug!: string;
}
