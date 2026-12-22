import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/;
export const PASSWORD_MESSAGE = 'Password must be 12-128 characters and include upper case, lower case, a digit and a symbol';

export class LoginDto {
  @IsEmail() @MaxLength(254)
  email: string;

  @IsString() @MinLength(1) @MaxLength(128)
  password: string;
}

export class TwoFactorVerifyDto {
  @IsString() @MaxLength(2000)
  challengeToken: string;

  /** 6-digit TOTP code or a recovery code. */
  @IsString() @Length(6, 32)
  code: string;
}

export class ExtensionTokenDto {
  @IsString() @MinLength(20) @MaxLength(200)
  refreshToken: string;
}

export class TotpCodeDto {
  @IsString() @Length(6, 6)
  code: string;
}

export class DisableTwoFactorDto {
  @IsString() @MaxLength(128)
  password: string;

  @IsString() @Length(6, 32)
  code: string;
}

export class ChangePasswordDto {
  @IsOptional() @IsString() @MaxLength(128)
  currentPassword?: string;

  @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  newPassword: string;
}
