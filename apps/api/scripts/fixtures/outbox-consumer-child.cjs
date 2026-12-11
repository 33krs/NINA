'use strict';

if (['ready', 'rejected'].includes(process.env.DATABASE_URL) && process.send)
  process.send('ready');
if (process.env.DATABASE_URL === 'rejected' && process.send)
  process.send('rejected');
setInterval(() => {}, 1000);
if (process.env.DATABASE_URL === 'stopped' && process.send)
  process.send('ready', () => process.exit(1));
