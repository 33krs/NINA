import { ConflictException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';

/** What pharmacy answers when asked to act on a prescription bought outside. */
export const prescriptionExternal = () =>
  new ConflictException(
    apiError(
      ApiErrorCode.PRESCRIPTION_EXTERNAL,
      'An external prescription is not for pharmacy',
    ),
  );
