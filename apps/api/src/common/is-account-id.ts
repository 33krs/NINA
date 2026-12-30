import { Matches } from 'class-validator';

/**
 * The shape of the id of an account or a professional, whatever its version: one
 * written by hand in the database is as good as one the app created.
 */
export const IsAccountId = () =>
  Matches(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i, {
    message: '$property must be a UUID',
  });
