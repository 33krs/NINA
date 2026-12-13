import { URL } from 'node:url';

// Restrict this isolated proof to an explicitly selected local HTTPS endpoint.
export function validateRealTestOrigin(value) {
  if (typeof value !== 'string' || !/^https:\/\/localhost:[0-9]{1,5}$/.test(value)) {
    throw new Error('Expected an HTTPS localhost origin with an explicit port');
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  if (port < 1 || port > 65535 || new URL(value).origin !== value) {
    throw new Error('Invalid local HTTPS port');
  }
  return value;
}
