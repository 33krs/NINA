'use strict';

process.stdin.resume();
process.stdin.on('end', () => {
  if (process.env.RABBITMQ_URL === 'confirmed-hang') {
    process.send?.('confirmed');
    setInterval(() => {}, 1000);
  } else if (process.env.RABBITMQ_URL === 'hang') setInterval(() => {}, 1000);
  else {
    if (process.env.RABBITMQ_URL === 'success') process.send?.('confirmed');
    process.exitCode = ['success', 'no-confirm'].includes(
      process.env.RABBITMQ_URL,
    )
      ? 0
      : 1;
  }
});
