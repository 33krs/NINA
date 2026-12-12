import { URL } from 'node:url';

const SECURITY_FIELDS = new Set([
  'origin',
  'content-type',
  'x-nina-csrf-protection',
  'sec-fetch-site',
]);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const JSON_TYPE =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*utf-8)?$/i;
const AUTHENTICATION_METHODS: ReadonlySet<string> = new Set(['POST']);
const STATE_CHANGE_METHODS: ReadonlySet<string> = new Set([
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

function isJson(contentType: string | undefined): boolean {
  return (
    contentType !== undefined &&
    // No outer whitespace, including final newlines accepted by regexp `$`.
    contentType.trim() === contentType &&
    JSON_TYPE.test(contentType)
  );
}

/** Unregistered admission policy; it establishes neither identity nor TLS. */
export class BrowserRequestPolicy {
  private readonly origin: string;

  constructor(origin: unknown) {
    try {
      if (typeof origin !== 'string' || origin.includes('*')) throw new Error();
      const parsed = new URL(origin);
      if (parsed.protocol !== 'https:' || parsed.origin !== origin) {
        throw new Error();
      }
      this.origin = origin;
    } catch {
      throw new Error('Invalid browser request policy configuration');
    }
  }

  allowsAuthenticationPost(request: unknown): boolean {
    const admitted = this.admit(request, AUTHENTICATION_METHODS);
    return admitted !== null && isJson(admitted.headers.get('content-type'));
  }

  /** Same-origin admission for state-changing clinical requests. */
  allowsStateChange(request: unknown): boolean {
    const admitted = this.admit(request, STATE_CHANGE_METHODS);
    if (admitted === null) return false;
    const contentType = admitted.headers.get('content-type');
    // A DELETE may omit the content type: body parsers ignore a body that does
    // not declare JSON. Any declared type must still be JSON.
    if (contentType === undefined) return admitted.method === 'DELETE';
    return isJson(contentType);
  }

  /** Method and security headers of an admitted same-origin request, or null. */
  private admit(
    request: unknown,
    methods: ReadonlySet<string>,
  ): { method: string; headers: Map<string, string> } | null {
    try {
      if (typeof request !== 'object' || request === null) return null;
      // Read once: accessors may change or throw between reads.
      const method: unknown = 'method' in request ? request.method : undefined;
      if (
        typeof method !== 'string' ||
        !methods.has(method) ||
        !('rawHeaders' in request)
      ) {
        return null;
      }
      const rawHeaders: unknown = request.rawHeaders;
      if (!Array.isArray(rawHeaders) || rawHeaders.length % 2 !== 0)
        return null;

      const headers = new Map<string, string>();
      for (let index = 0; index < rawHeaders.length; index += 2) {
        const name: unknown = rawHeaders[index];
        const value: unknown = rawHeaders[index + 1];
        if (
          typeof name !== 'string' ||
          !HEADER_NAME.test(name) ||
          name.trim() !== name ||
          typeof value !== 'string'
        ) {
          return null;
        }
        const field = name.toLowerCase();
        if (!SECURITY_FIELDS.has(field)) continue;
        if (headers.has(field)) return null;
        headers.set(field, value);
      }

      const site = headers.get('sec-fetch-site');
      return headers.get('origin') === this.origin &&
        // Public nonsecret marker: never a token or authentication credential.
        headers.get('x-nina-csrf-protection') === '1' &&
        (site === undefined || site === 'same-origin')
        ? { method, headers }
        : null;
    } catch {
      // Unknown inputs can include throwing accessors/proxies; fail closed.
      return null;
    }
  }
}
