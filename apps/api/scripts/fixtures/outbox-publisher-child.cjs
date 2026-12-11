'use strict';

process.stdin.resume();
process.stdin.on('end', () => {
  if (process.env.RABBITMQ_URL === 'confirmed-hang') {
    process.send?.('confirmed');
    setInterval(() => {}, 1000);
  } else if (process.env.RABBITMQ_URL === 'hang') setInterval(() => {}, 1000);
  else if (process.env.RABBITMQ_URL === 'tls-environment') {
    const forwarded =
      process.env.SSL_CERT_DIR === '/trusted/certs' &&
      !('UNRELATED_SECRET' in process.env);
    if (forwarded) process.send?.('confirmed');
    process.exitCode = forwarded ? 0 : 1;
  } else {
    if (process.env.RABBITMQ_URL === 'success') process.send?.('confirmed');
    process.exitCode = ['success', 'no-confirm'].includes(
      process.env.RABBITMQ_URL,
    )
      ? 0
      : 1;
  }
});
