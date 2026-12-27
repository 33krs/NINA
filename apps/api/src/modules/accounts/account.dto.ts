import { Transform } from 'class-transformer';
import { ValidateBy } from 'class-validator';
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
const Username = () => (target: object, property: string) => {
  Transform(({ value }) => canonicalOrNull(value) ?? value)(target, property);
  ValidateBy({
    name: 'isUsername',
    validator: {
      validate: (value) => value !== null && canonicalOrNull(value) === value,
      defaultMessage: () =>
        "$property takes 3 to 32 letters, digits, '.', '_' or '-', starting with a letter or digit",
    },
  })(target, property);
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
