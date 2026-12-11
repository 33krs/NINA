'use strict';

if (process.env.DATABASE_URL === 'ready' && process.send) process.send('ready');
setInterval(() => {}, 1000);
