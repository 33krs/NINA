import { Matches } from 'class-validator';

/**
 * The shape of an id, whatever its version: an account written by hand in the
 * database is as much an account as one the app created.
 */
export const IsAccountId = () =>
  Matches(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i, {
    message: '$property must be a UUID',
  });
