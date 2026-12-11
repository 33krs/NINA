import { describe, expect, it } from '@jest/globals';
import { childEnvironment } from './child-environment';

describe('childEnvironment', () => {
  it('forwards TLS trust settings and drops every other parent variable', () => {
    expect(
      childEnvironment(
        {
          NODE_EXTRA_CA_CERTS: '/trusted/ca.pem',
          SSL_CERT_FILE: '/trusted/bundle.pem',
          SSL_CERT_DIR: '/trusted/certs',
          NODE_OPTIONS: '--require /tmp/inject.js',
          UNRELATED_SECRET: 'secret',
        },
        { RABBITMQ_URL: 'amqps://user:pass@broker' },
      ),
    ).toEqual({
      NODE_EXTRA_CA_CERTS: '/trusted/ca.pem',
      SSL_CERT_FILE: '/trusted/bundle.pem',
      SSL_CERT_DIR: '/trusted/certs',
      RABBITMQ_URL: 'amqps://user:pass@broker',
    });
  });

  it('omits absent or empty TLS settings and keeps required values', () => {
    expect(
      childEnvironment(
        { NODE_EXTRA_CA_CERTS: '', SSL_CERT_DIR: undefined },
        {
          DATABASE_URL: 'postgresql://db',
          RABBITMQ_URL: 'amqp://u:p@localhost',
        },
      ),
    ).toEqual({
      DATABASE_URL: 'postgresql://db',
      RABBITMQ_URL: 'amqp://u:p@localhost',
    });
  });

  it('never lets a forwarded variable replace a required value', () => {
    expect(
      childEnvironment(
        { SSL_CERT_FILE: '/parent/bundle.pem' },
        { SSL_CERT_FILE: '/required/bundle.pem' },
      ),
    ).toEqual({ SSL_CERT_FILE: '/required/bundle.pem' });
  });
});
