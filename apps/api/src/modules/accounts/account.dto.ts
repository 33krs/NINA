import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  MaxLength,
  MinLength,
  ValidateBy,
  type ValidationOptions,
} from 'class-validator';
import { isPasswordInput } from '../auth/password-hash';
import { canonicalizeUsername } from '../auth/username';

function canonicalOrNull(value: unknown): string | null {
  try {
    return canonicalizeUsername(value);
  } catch {
    return null;
  }
}

/** Stored in lower case; a value that cannot be one is left for the check. */
const Username =
  (options?: ValidationOptions) => (target: object, property: string) => {
    const stored = (value: unknown) => canonicalOrNull(value) ?? value;
    Transform(({ value }) =>
      Array.isArray(value) ? value.map(stored) : stored(value),
    )(target, property);
    ValidateBy(
      {
        name: 'isUsername',
        validator: {
          validate: (value) =>
            value !== null && canonicalOrNull(value) === value,
          defaultMessage: () =>
            "$property takes 3 to 32 letters, digits, '.', '_' or '-', starting with a letter or digit",
        },
      },
      options,
    )(target, property);
  };

/** The message never repeats what was typed. */
const Password = () =>
  ValidateBy({
    name: 'isPassword',
    validator: {
      validate: isPasswordInput,
      defaultMessage: () => '$property needs 6 to 128 characters',
    },
  });

export class CreateAccountDto {
  @Username()
  username!: string;

  @Password()
  password!: string;
}

export class SetPasswordDto {
  @Password()
  password!: string;
}

/** The most accounts one course creates at a time. */
const COURSE_SIZE = 60;

export class ProposeCourseDto {
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value.map((name: unknown) =>
          typeof name === 'string' ? name.trim() : name,
        )
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURSE_SIZE)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(100, { each: true })
  names!: string[];
}

export class CreateCourseDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURSE_SIZE)
  @Username({ each: true })
  usernames!: string[];

  @Password()
  password!: string;
}
