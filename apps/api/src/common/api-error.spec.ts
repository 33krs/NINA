import { STATUS_CODES } from 'node:http';
import { describe, expect, it } from '@jest/globals';
import { API_ERROR_CODE_FORMAT, ApiErrorCode, apiError } from './api-error';

describe('ApiErrorCode', () => {
  it('maps every key to the identical string', () => {
    for (const [key, value] of Object.entries(ApiErrorCode))
      expect(value).toBe(key);
  });

  it('uses only codes the error filter accepts', () => {
    for (const code of Object.values(ApiErrorCode))
      expect(code).toMatch(API_ERROR_CODE_FORMAT);
  });

  it('never reuses a status-derived default or VALIDATION_FAILED', () => {
    const reserved = new Set(
      [...Object.values(STATUS_CODES), 'Validation Failed'].map((text) =>
        String(text)
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, ''),
      ),
    );
    for (const code of Object.values(ApiErrorCode))
      expect(reserved.has(code)).toBe(false);
  });

  it('builds the exception body', () => {
    expect(apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Gone')).toEqual({
      code: 'PATIENT_NOT_FOUND',
      message: 'Gone',
    });
  });
});
