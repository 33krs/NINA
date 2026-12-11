/**
 * Non-secret TLS trust settings a child process reads at startup. Without
 * them, a broker or database behind a private CA fails the TLS handshake.
 */
const FORWARDED_TLS_VARIABLES = [
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
] as const;

/** Builds a minimal child environment: required values plus TLS trust settings. */
export function childEnvironment(
  source: Readonly<Record<string, string | undefined>>,
  required: Readonly<Record<string, string>>,
): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const name of FORWARDED_TLS_VARIABLES) {
    const value = source[name];
    if (value) environment[name] = value;
  }
  return { ...environment, ...required };
}
