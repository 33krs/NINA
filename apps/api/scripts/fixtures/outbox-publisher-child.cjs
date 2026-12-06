'use strict';

process.stdin.resume();
process.stdin.on('end', () => {
  if (process.env.RABBITMQ_URL === 'hang') setInterval(() => {}, 1000);
  else process.exitCode = process.env.RABBITMQ_URL === 'success' ? 0 : 1;
});
